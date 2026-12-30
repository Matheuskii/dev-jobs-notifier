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

function isDay(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function isState(value: unknown): value is SeenState {
  if (!value || typeof value !== "object") return false;
  if (!("version" in value) || value.version !== 1 || !("jobs" in value)) return false;
  const jobs = value.jobs;
  if (!jobs || typeof jobs !== "object" || Array.isArray(jobs)) return false;
  return Object.entries(jobs).every(([key, day]) =>
    sources.some(source => key.startsWith(source + ":") && key.length > source.length + 1) && isDay(day)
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
    const key = jobKey(job);
    if (Object.hasOwn(state.jobs, key) && state.jobs[key] !== today) {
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
