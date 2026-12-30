import type { Job, Match } from "./types.ts";
import { target, readCareerJob } from "./sources/discovery.ts";
import { matchJob } from "./matcher.ts";

const domains: Record<Job["source"], string[]> = {
  gupy: ["gupy.io"], github: ["github.com"], vagas: ["vagas.com.br"],
  infojobs: ["pandape.infojobs.com.br"], catho: ["pandape.catho.com.br"],
  lever: ["jobs.lever.co"], ashby: ["jobs.ashbyhq.com"],
  greenhouse: ["greenhouse.io", "greenhouse.com"], smartrecruiters: ["smartrecruiters.com"]
};

// Nunca consulte um endereço arbitrário extraído do conteúdo de uma notícia.
export async function available(match: Match, now: Date): Promise<Match | null> {
  const { job } = match;
  if (job.deadline && !(Date.parse(job.deadline) >= now.getTime())) return null;
  const url = URL.parse(job.url);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!domains[job.source].some(host => url.hostname === host || url.hostname.endsWith("." + host))) return null;
  if (job.verified) return match;
  const item = job.source === "gupy" ? target(url.origin + "/jobs/" + job.id) : null;
  if (job.source === "gupy" && !item) return null;
  const address = item ? url.origin + "/jobs/" + item.id : job.url;
  try {
    const r = await fetch(address, { redirect: "manual", signal: AbortSignal.timeout(4000) });
    if (r.status === 404 || r.status === 410) return null;
    if (!r.ok) throw new Error();
    const html = await r.text();
    if (item) {
      const fresh = readCareerJob(html, item);
      if (!fresh || !matchJob(fresh, now)) return null;
      return { ...match, job: { ...job, url: address, deadline: fresh.deadline, verified: true } };
    }
    if (/vaga (?:foi )?encerrada|inscrições encerradas|job is no longer available|position has been filled/i.test(html)) return null;
    return match;
  } catch {
    // A falha de rede não prova encerramento. Só preservar ofertas da própria fonte.
    if (job.news) return null;
    return { ...match, cautions: [...(match.cautions ?? []), "Não foi possível confirmar a abertura"] };
  }
}

export async function selectOpen(items: Match[], start: number, limit: number, now: Date) {
  const selected: Match[] = [];
  let cursor = start;
  const stop = Date.now() + 5000;
  while (cursor < items.length && selected.length < limit && Date.now() <= stop) {
    const chunk = items.slice(cursor, cursor + Math.min(5, limit - selected.length));
    cursor += chunk.length;
    const checked = await Promise.all(chunk.map(match => available(match, now)));
    for (const match of checked) if (match) selected.push(match);
  }
  return { selected, cursor };
}
