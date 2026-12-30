import { setTimeout as sleep } from "node:timers/promises";
import { MAX_ALERTS_PER_RUN, type loadConfig } from "./config.ts";
import { matchJob } from "./matcher.ts";
import { fetchGithubJobs } from "./sources/github.ts";
import { fetchGupyJobs } from "./sources/gupy.ts";
import { dayOf, jobKey, loadSeen, refreshSeen, saveSeen, uniqueJobs } from "./storage.ts";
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

export async function searchJobs(githubToken?: string, now = new Date()) {
  const feeds: Record<Source, Promise<Batch | Job[]>> = {
    github: fetchGithubJobs(githubToken),
    gupy: fetchGupyJobs(),
    vagas: fetchPortal("vagas"),
    infojobs: fetchPortal("infojobs"),
    catho: fetchPortal("catho"),
    smartrecruiters: fetchSmartRecruiters(now),
    greenhouse: fetchGreenhouse(),
    lever: fetchLever(),
    ashby: fetchAshby()
  };
  const results = await Promise.allSettled(sources.map(source => feeds[source]));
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
    listings.push(...batch.jobs);
  }

  const jobs = uniqueJobs(listings);
  const matches: Match[] = [];
  for (const job of jobs) {
    const match = matchJob(job, now);
    if (!match) continue;
    matches.push(match);
    counts[job.source].approved++;
  }
  matches.sort((a, b) => b.score - a.score);
  return { jobs, matches, counts, failed };
}

export async function runNotifier(config: ReturnType<typeof loadConfig>, now = new Date()) {
  const state = await loadSeen();
  const { jobs, matches, counts, failed } = await searchJobs(config.githubToken, now);
  try {
    if (!config.dryRun && refreshSeen(state, jobs, now)) await saveSeen(state);

    const pending = matches
      .filter(match => !Object.hasOwn(state.jobs, jobKey(match.job)))
      .slice(0, MAX_ALERTS_PER_RUN);

    for (const [index, match] of pending.entries()) {
      const message = formatMessage(match);
      if (config.dryRun) {
        console.log(message + "\n");
        continue;
      }

      if (index > 0) await sleep(1100);
      await sendMessage(config.botToken, config.chatId, message);
      counts[match.job.source].sent++;
      state.jobs[jobKey(match.job)] = dayOf(now);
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
