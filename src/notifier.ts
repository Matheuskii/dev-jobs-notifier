import { setTimeout as sleep } from "node:timers/promises";
import { MAX_ALERTS_PER_RUN, type loadConfig } from "./config.ts";
import { matchJob } from "./matcher.ts";
import { fetchGithubJobs } from "./sources/github.ts";
import { fetchDiscovery } from "./sources/discovery.ts";
import { rank, signalFor } from "./advisor.ts";
import { fetchGupyBatch } from "./sources/gupy.ts";
import { alreadySent, identities, markSent, loadSeen, refreshSeen, saveSeen, uniqueJobs } from "./storage.ts";
import { selectOpen } from "./availability.ts";
import { digest, formatMessage, sendMessage } from "./telegram.ts";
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
  const queries = [...sources.map(source => feeds[source]), fetchDiscovery(now)];
  const results = await Promise.allSettled(queries.map(query =>
    timeoutMs ? Promise.race([query, timeout]) : query
  ));
  const discovery = results.pop()!;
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

  if (discovery.status === "fulfilled" && !Array.isArray(discovery.value)) {
    counts.gupy.fetched += discovery.value.jobs.length;
    listings.unshift(...discovery.value.jobs);
    if (discovery.value.failures) console.warn("Algumas páginas de carreira não responderam.");
  } else console.warn("Descoberta complementar indisponível.");
  const jobs = uniqueJobs(listings);
  const matches: Match[] = [];
  for (const job of jobs) {
    const match = matchJob(job, now);
    if (!match) continue;
    matches.push(match);
  }
  const seen = new Set<string>();
  const distinct = rank(matches).filter(({ job }) => {
    const keys = identities(job);
    const repeated = keys.some(key => seen.has(key));
    for (const key of keys) seen.add(key);
    if (!repeated) counts[job.source].approved++;
    return !repeated;
  });
  return { jobs, matches: distinct, counts, failed };
}

// As duas tentativas pertencem à mesma rodada de três horas, iniciada no minuto 17.
export function notificationRound(now: Date) {
  const period = 3 * 3600000;
  const start = new Date(Math.floor((now.getTime() - 17 * 60000) / period) * period);
  return { id: start.toISOString().slice(0, 13), summary: start.getUTCHours() === 12 };
}

export async function runNotifier(config: ReturnType<typeof loadConfig>, now = new Date()) {
  const state = await loadSeen();
  const round = process.env.NOTIFY_SCHEDULED === "true" ? notificationRound(now) : undefined;
  if (round && state.lastDelivery === round.id) {
    console.log("Esta rodada já foi entregue.");
    return 0;
  }
  const { jobs, matches, counts, failed } = await searchJobs(config.githubToken, now);
  try {
    if (refreshSeen(state, jobs, now) && !config.dryRun) await saveSeen(state);

    const summary = round?.summary ?? (process.env.DAILY_DIGEST === "true");
    const fresh = matches.filter(match => !alreadySent(state, match.job));
    const { selected: pending } = await selectOpen(fresh, 0, summary ? 3 : MAX_ALERTS_PER_RUN, now);
    if (summary) {
      const message = digest(pending, failed);
      if (config.dryRun) console.log(message);
      else {
        await sendMessage(config.botToken, config.chatId, message);
        for (const match of pending) {
          counts[match.job.source].sent++;
          markSent(state, match.job, now);
        }
        if (round) state.lastDelivery = round.id;
        if (round || pending.length) await saveSeen(state);
        console.log("Resumo confirmado pelo Telegram.");
      }
      return failed ? 1 : 0;
    }

    for (const [index, match] of pending.entries()) {
      const message = formatMessage(match);
      if (config.dryRun) {
        console.log(message + "\n" + match.job.url + "\n");
        continue;
      }

      if (index > 0) await sleep(1100);
      await sendMessage(config.botToken, config.chatId, message, { url: match.job.url, signal: signalFor(match) });
      counts[match.job.source].sent++;
      markSent(state, match.job, now);
      if (round && index === pending.length - 1) state.lastDelivery = round.id;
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
