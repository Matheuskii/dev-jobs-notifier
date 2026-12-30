import { setTimeout as sleep } from "node:timers/promises";
import { MAX_ALERTS_PER_RUN, type loadConfig } from "./config.ts";
import { matchJob } from "./matcher.ts";
import { fetchGithubJobs } from "./sources/github.ts";
import { fetchGupyJobs } from "./sources/gupy.ts";
import { dayOf, jobKey, loadSeen, refreshSeen, saveSeen, uniqueJobs } from "./storage.ts";
import { formatMessage, sendMessage } from "./telegram.ts";
import type { Job, Match } from "./types.ts";

const sources = ["github", "gupy"] as const;

export async function searchJobs(githubToken?: string, now = new Date()) {
  const results = await Promise.allSettled([fetchGithubJobs(githubToken), fetchGupyJobs()]);
  const counts = {
    github: { fetched: 0, approved: 0, sent: 0 },
    gupy: { fetched: 0, approved: 0, sent: 0 }
  };
  const listings: Job[] = [];
  let failed = false;

  for (const [index, result] of results.entries()) {
    const source = sources[index];
    if (result.status === "rejected") {
      failed = true;
      console.error("Falha na consulta de vagas em " + source + ".");
      continue;
    }
    counts[source].fetched = result.value.length;
    listings.push(...result.value);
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
