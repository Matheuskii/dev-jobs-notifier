import { setTimeout as sleep } from "node:timers/promises";
import { MAX_ALERTS_PER_RUN, type loadConfig } from "./config.ts";
import { matchJob } from "./matcher.ts";
import { fetchGithubJobs } from "./sources/github.ts";
import { fetchGupyBatch } from "./sources/gupy.ts";
import { alreadySent, identities, markSent, loadSeen, refreshSeen, saveSeen, uniqueJobs } from "./storage.ts";
import { formatMessage, sendMessage } from "./telegram.ts";
import { sources, type Job, type Match, type Source } from "./types.ts";
import { fetchAshby, fetchGreenhouse, fetchLever } from "./sources/companies.ts";
import { fetchSmartRecruiters } from "./sources/smartrecruiters.ts";
import { fetchPortal } from "./sources/portals.ts";
import type { Batch } from "./sources/common.ts";

interface Counts {
  fetched: number;
  approved: number;
  sent: number;
}

export async function searchJobs(githubToken?: string, now = new Date(), timeoutMs?: number) {
  const feeds: Record<Source, Promise<Batch | Job[]>> = {
    github: fetchGithubJobs(githubToken),
    gupy: fetchGupyBatch(),
    vagas: fetchPortal("vagas"),
    infojobs: fetchPortal("infojobs"),
    catho: fetchPortal("catho"),
    smartrecruiters: fetchSmartRecruiters(now),
    greenhouse: fetchGreenhouse(),
    lever: fetchLever(),
    ashby: fetchAshby()
  };
  // A busca interativa pode aproveitar as fontes prontas sem esperar por um portal lento.
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    if (timeoutMs) timer = setTimeout(() => reject(new Error("Tempo de busca esgotado.")), timeoutMs);
  });
  const results = await Promise.allSettled(sources.map(source =>
    timeoutMs ? Promise.race([feeds[source], timeout]) : feeds[source]
  ));
  clearTimeout(timer);
  const counts = {} as Record<Source, Counts>;
  const listings: Job[] = [];
  let failed = false;

  for (const [index, result] of results.entries()) {
    const source = sources[index];
    counts[source] = { fetched: 0, approved: 0, sent: 0 };
    if (result.status === "rejected") {
      failed = true;
      console.error("Falha na consulta de vagas em " + source + ".");
      continue;
    }
    const batch = Array.isArray(result.value) ? { jobs: result.value, failures: 0 } : result.value;
    if (batch.failures > 0) {
      failed = true;
      console.error(`${source}: ${batch.failures} falha(s) na leitura de páginas ou anúncios.`);
    }
    counts[source].fetched = batch.jobs.length;
    for (const job of batch.jobs) {
      if (!job || typeof job.id !== "string" || !job.id || typeof job.title !== "string" ||
          typeof job.description !== "string" || typeof job.url !== "string" ||
          typeof job.publishedAt !== "string" || !Array.isArray(job.labels) ||
          job.labels.some(label => typeof label !== "string") ||
          (job.company != null && typeof job.company !== "string") ||
          (job.city != null && typeof job.city !== "string") ||
          (job.deadline != null && typeof job.deadline !== "string")) {
        failed = true;
        console.error("Anúncio inválido em " + source + ".");
        continue;
      }
      listings.push(job);
    }
  }

  const jobs = uniqueJobs(listings);
  const matches: Match[] = [];
  for (const job of jobs) {
    const match = matchJob(job, now);
    if (!match) continue;
    matches.push(match);
  }
  matches.sort((a, b) => b.score - a.score ||
    Date.parse(b.job.publishedAt) - Date.parse(a.job.publishedAt));
  const seen = new Set<string>();
  const distinct = matches.filter(({ job }) => {
    const keys = identities(job);
    const repeated = keys.some(key => seen.has(key));
    for (const key of keys) seen.add(key);
    if (!repeated) counts[job.source].approved++;
    return !repeated;
  });
  return { jobs, matches: distinct, counts, failed };
}

export async function runNotifier(config: ReturnType<typeof loadConfig>, now = new Date()) {
  const state = await loadSeen();
  const { jobs, matches, counts, failed } = await searchJobs(config.githubToken, now);
  try {
    if (refreshSeen(state, jobs, now) && !config.dryRun) await saveSeen(state);

    const pending = matches
      .filter(match => !alreadySent(state, match.job))
      .slice(0, MAX_ALERTS_PER_RUN);

    for (const [index, match] of pending.entries()) {
      const message = formatMessage(match);
      if (config.dryRun) {
        console.log(message + "\n" + match.job.url + "\n");
        continue;
      }

      if (index > 0) await sleep(1100);
      await sendMessage(config.botToken, config.chatId, message, { url: match.job.url });
      counts[match.job.source].sent++;
      markSent(state, match.job, now);
      await saveSeen(state);
    }
  } finally {
    for (const source of sources) {
      const { fetched, approved, sent } = counts[source];
      console.log(`${source}: ${fetched} buscadas, ${approved} aprovadas, ${sent} enviadas`);
    }
  }
  return failed ? 1 : 0;
}
