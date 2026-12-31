import { createHash } from "node:crypto";
import { normalize } from "./lib/text.ts";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { sources, type Job, type SeenState } from "./types.ts";

const defaultPath = "data/seen.json";

export function jobKey(job: Job): string {
  return job.source + ":" + job.id;
}

export function uniqueJobs(jobs: Job[]): Job[] {
  const unique = new Map<string, Job>();
  for (const job of jobs) {
    const key = jobKey(job);
    if (!unique.has(key)) unique.set(key, job);
  }
  return Array.from(unique.values());
}

// IDs diferentes podem apontar para a mesma página ou reproduzir o mesmo anúncio.
export function identities(job: Job): string[] {
  const keys = [jobKey(job)];
  const fingerprint = (text: string) =>
    "duplicate:" + createHash("sha256").update(text).digest("hex");
  if (URL.canParse(job.url)) {
    const url = new URL(job.url);
    for (const param of [...url.searchParams.keys()]) {
      if (/^(?:utm_.*|fbclid|gclid|jobBoardSource)$/i.test(param)) url.searchParams.delete(param);
    }
    url.searchParams.sort();
    if (!url.hash.startsWith("#/")) url.hash = "";
    if (url.pathname !== "/" || url.search || url.hash) keys.push(fingerprint(url.href));
  }
  const text = normalize(job.description);
  if (job.company && text.length >= 100 && (job.city || job.workMode === "remote")) {
    const fields = [job.company, job.title, job.city ?? "", job.workMode].map(normalize);
    keys.push(fingerprint([...fields, text].join("|")));
  }
  return keys;
}

export function alreadySent(state: SeenState, job: Job): boolean {
  return identities(job).some(key => Object.hasOwn(state.jobs, key));
}

export function markSent(state: SeenState, job: Job, now: Date): void {
  for (const key of identities(job)) state.jobs[key] = dayOf(now);
}

function isDay(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function isState(value: unknown): value is SeenState {
  if (!value || typeof value !== "object") return false;
  if (!("version" in value) || value.version !== 1 || !("jobs" in value)) return false;
  if ("lastDelivery" in value && (typeof value.lastDelivery !== "string" ||
      !isDay(value.lastDelivery.slice(0, 10)) || !/^.{10}T(?:00|03|06|09|12|15|18|21)$/.test(value.lastDelivery))) return false;
  const jobs = value.jobs;
  if (!jobs || typeof jobs !== "object" || Array.isArray(jobs)) return false;
  return Object.entries(jobs).every(([key, day]) =>
    (sources.some(source => key.startsWith(source + ":") && key.length > source.length + 1) ||
      /^duplicate:[a-f0-9]{64}$/.test(key)) && isDay(day)
  );
}

export async function loadSeen(path = defaultPath): Promise<SeenState> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, jobs: {} };
    throw error;
  }

  try {
    const state: unknown = JSON.parse(raw);
    if (isState(state)) return state;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new Error("Histórico inválido em " + path + ". O arquivo foi preservado.");
}

export function dayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function refreshSeen(state: SeenState, jobs: Job[], now: Date): boolean {
  const today = dayOf(now);
  const cutoff = dayOf(new Date(now.getTime() - 90 * 86_400_000));
  let changed = false;

  for (const job of jobs) {
    const keys = identities(job);
    if (!keys.some(key => Object.hasOwn(state.jobs, key))) continue;
    for (const key of keys) {
      if (state.jobs[key] === today) continue;
      state.jobs[key] = today;
      changed = true;
    }
  }
  for (const [key, lastSeen] of Object.entries(state.jobs)) {
    if (lastSeen <= cutoff) {
      delete state.jobs[key];
      changed = true;
    }
  }
  return changed;
}

export async function saveSeen(state: SeenState, path = defaultPath): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = path + "." + process.pid + ".tmp";
  await writeFile(temp, JSON.stringify(state) + "\n", { flag: "wx" });
  await rename(temp, path);
}
