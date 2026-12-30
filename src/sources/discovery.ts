import { normalize, hasTerm } from "../lib/text.ts";
import { acceptedCities } from "../profiles.ts";
import type { Job } from "../types.ts";
import { decode, plainText, modeOf, candidate } from "./common.ts";

const boards: Record<string, string> = {
  motiva: "Motiva", vivo: "Vivo", gruposinal: "Grupo Sinal", queroservertem: "Vertem",
  stefanini: "Stefanini", qualitydigital: "Quality Digital", viadeacesso: "Via de Acesso",
  telium: "Telium", vivovita: "Vivo Vita", vagaslogicalisbrasil: "Logicalis", porto: "Porto Seguro"
};
interface Lead { headline: string; url: string; date: string }
interface Target { board: string; id: string; news?: Lead }
interface Card {
  id: number;
  title: string;
  workplace?: { workplaceType?: string; address?: { city?: string } };
}

// Exemplos de manchetes, sem dados do candidato. O classificador só ordena pistas.
const samples = [
  ["empresa abre vagas para jovem aprendiz", "processo seletivo recebe inscrições de estágio",
    "contrata técnico de suporte junior", "programa trainee oportunidades de emprego",
    "inscrições abertas para aprendiz administrativo", "estágio em tecnologia oferece bolsa",
    "seleção para desenvolvedor java junior", "feirão de empregos abre inscrições"],
  ["lei pode reduzir vagas de jovem aprendiz", "desemprego sobe no estado",
    "concurso público para auditor", "curso de formação com inscrições encerradas",
    "empresas devem perder vagas de estágio", "previsão de queda nos empregos",
    "guia de carreira e dicas para entrevista", "balanço anual de contratações e demissões"]
];
const tokens = (text: string) => normalize(text).split(" ").filter(t => t.length > 2);
const classes = samples.map(group => {
  const counts = new Map<string, number>();
  const all = group.flatMap(tokens);
  for (const token of all) counts.set(token, (counts.get(token) ?? 0) + 1);
  return { counts, total: all.length };
});
const vocabulary = new Set(classes.flatMap(group => [...group.counts.keys()]));

export function relevance(title: string) {
  const terms = tokens(title).filter(word => vocabulary.has(word));
  const scores = classes.map(({ counts, total }) => terms.reduce((sum, word) =>
    sum + Math.log(((counts.get(word) ?? 0) + 1) / (total + vocabulary.size)), 0));
  return scores[0] - scores[1];
}

export function headlines(xml: string, now: Date): Lead[] {
  const results: Lead[] = [];
  for (const [item] of xml.matchAll(/<item>[\s\S]*?<\/item>/g)) {
    const title = decode(item.match(/<title>(.*?)<\/title>/s)?.[1] ?? "");
    const link = decode(item.match(/<link>(.*?)<\/link>/s)?.[1] ?? "");
    const date = Date.parse(item.match(/<pubDate>(.*?)<\/pubDate>/)?.[1] ?? "");
    const age = now.getTime() - date;
    if (!Number.isFinite(age) || age < 0 || age > 10 * 86400000) continue;
    if (!/^https:\/\/news\.google\.com\/rss\/articles\/[\w-]+(?:\?oc=\d+)?$/.test(link)) continue;
    if (!/\b(?:aprendiz|estagio|trainee|suporte|java)\b/.test(normalize(title)) || relevance(title) <= 0) continue;
    results.push({ headline: title, url: link, date: new Date(date).toISOString() });
  }
  return [...new Map(results.map(item => [normalize(item.headline), item])).values()].sort((a, b) => relevance(b.headline) - relevance(a.headline));
}

async function download(url: string, options: RequestInit = {}) {
  const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(5500) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const text = await response.text();
  if (text.length > 4000000) throw new Error("Página grande demais.");
  return text;
}

export function target(url: string): Target | null {
  const parsed = URL.parse(url);
  if (!parsed || parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password) return null;
  const board = parsed.hostname.match(/^([a-z0-9-]+)\.gupy\.io$/)?.[1];
  const id = parsed.pathname.match(/^\/jobs\/(\d{1,12})\/?$/)?.[1];
  return board && id ? { board, id } : null;
}

let nextSearch = 0;
let previous: Target[] = [];
async function web(now: Date, leads: Lead[]) {
  if (now.getTime() < nextSearch) return previous;
  nextSearch = now.getTime() + 3 * 3600000;
  previous = [];
  const terms = ["suporte técnico júnior ou auxiliar de TI", "jovem aprendiz administrativo",
    "estágio desenvolvimento de sistemas Java", "service desk nível 1"];
  const stories = leads.filter(item => /\b(?:abre|abrem|oferece|contrata|inscricoes)\b/.test(normalize(item.headline)));
  const slot = Math.floor(now.getTime() / 10800000);
  const lead = stories.length && slot % 2 === 0 ? stories[Math.floor(slot / 2) % Math.min(6, stories.length)] : undefined;
  const topic = lead?.headline.split(" - ")[0].slice(0, 115) ?? terms[Math.floor(slot / 2) % terms.length];
  try {
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5200),
      headers: { "Content-Type": "application/json", "X-Tavily-Access-Mode": "keyless" },
      body: JSON.stringify({ query: topic + " vagas Osasco Barueri São Paulo site:gupy.io/jobs",
        search_depth: "basic", time_range: "month", max_results: 8, include_domains: ["gupy.io"] })
    });
    if (!response.ok) {
      const retry = response.headers.get("retry-after");
      if (retry) nextSearch = Math.max(nextSearch, Number(retry) > 0
        ? now.getTime() + Number(retry) * 1000 : Date.parse(retry) || 0);
      console.warn("Busca web opcional indisponível. HTTP " + response.status);
      return [];
    }
    const data = await response.json() as { results: { url: string }[] };
    previous = data.results.slice(0, 8).map(x => target(x.url)).filter(x => x !== null);
  } catch {
    console.warn("Busca web opcional indisponível.");
  }
  return previous;
}

function props(html: string) {
  const raw = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s)?.[1];
  if (!raw) throw new Error("Dados da página ausentes.");
  return JSON.parse(raw).props.pageProps;
}

export function readCareerJob(html: string, item: Target): Job | null {
  const j = props(html).job;
  if (!j || j.status !== "published" || j.isInternalMobility || j.publicationType !== "external" ||
      String(j.id) !== item.id || !j.name || !j.publishedAt || !j.prerequisites) return null;
  const sections = [j.description, "Responsabilidades e atribuições", j.responsibilities,
    "Requisitos e qualificações", j.prerequisites, "Informações adicionais", j.relevantExperiences];
  return {
    source: "gupy", id: item.id, company: j.careerPage?.name ?? boards[item.board] ?? null,
    title: j.name, description: sections.map(value => plainText(value ?? "")).join("\n"),
    url: "https://" + item.board + ".gupy.io/jobs/" + item.id,
    city: j.addressCity || null, workMode: modeOf(j.workplaceType), labels: [],
    publishedAt: j.publishedAt,
    deadline: j.registerEndDate ? j.registerEndDate.slice(0, 10) + "T23:59:59-03:00" : null,
    news: item.news && related(item.news, j.name, j.addressCity) ? item.news : undefined, verified: true
  };
}

function related(item: Lead, title: string, city?: string) {
  if (/\b(?:perder|reducao|reduzir|encerrad[ao]s?|cortes|demissoes)\b/.test(normalize(item.headline))) return false;
  const type = ["aprendiz", "trainee", "estagio", "suporte", "java"]
    .some(word => hasTerm(item.headline, word) && hasTerm(title, word));
  const location = acceptedCities.find(c => hasTerm(item.headline, c));
  return type && (!location || normalize(location) === normalize(city ?? ""));
}

async function careers(board: string, news: Lead[]): Promise<Target[]> {
  const data = props(await download("https://" + board + ".gupy.io/"));
  return (data.jobs as Card[]).flatMap(card => {
    const city = card.workplace?.address?.city;
    if (!Number.isSafeInteger(card.id) || !card.title ||
        (city && !acceptedCities.includes(city) && card.workplace?.workplaceType !== "remote")) return [];
    const title = normalize(card.title);
    if (/\b(?:pcd|pleno|senior|banco de talentos|lider|sr)\b/.test(title)) return [];
    const lead = news.find(n => related(n, title, city));
    if (!candidate(title) && !lead && !/\bsuporte (?:sistemas )?i\b/.test(title)) return [];
    return [{ board, id: String(card.id), news: lead }];
  }).sort((a, b) => Number(!!b.news) - Number(!!a.news) || Number(b.id) - Number(a.id)).slice(0, 3);
}

export async function fetchDiscovery(now: Date) {
  const q = '("jovem aprendiz" OR "estágio" OR "trainee" OR "suporte técnico") vagas ("Osasco" OR "Barueri" OR "São Paulo") when:10d';
  const query = new URLSearchParams({ q, hl: "pt-BR", gl: "BR", ceid: "BR:pt-419" });
  let leads: Lead[] = [];
  try {
    const xml = await download("https://news.google.com/rss/search?" + query);
    if (!xml.includes("<channel>")) throw new Error("RSS");
    leads = headlines(xml, now);
  } catch (error) {
    console.warn("Notícias indisponíveis. Consultando as empresas diretamente.", error instanceof Error ? error.name : "");
  }
  const employers = Object.entries(boards).map(([board, name]) =>
    ({ board, news: leads.filter(item => hasTerm(item.headline, name)) }));
  employers.sort((a, b) => b.news.length - a.news.length);
  const [results, online] = await Promise.all([
    Promise.allSettled(employers.map(e => careers(e.board, e.news))), web(now, leads)
  ]);
  const targets = new Map<string, Target>();
  for (const result of results) if (result.status === "fulfilled") {
    for (const item of result.value) targets.set(item.id, item);
  }
  for (const item of online) if (!targets.has(item.id)) targets.set(item.id, item);
  const pending = [...targets.values()].sort((a, b) => Number(!!b.news) - Number(!!a.news));
  const jobs: Job[] = [];
  let errors = results.filter(r => r.status === "rejected").length;
  async function worker() {
    while (pending.length) {
      const item = pending.shift()!;
      try {
        const html = await download("https://" + item.board + ".gupy.io/jobs/" + item.id);
        const job = readCareerJob(html, item);
        if (job) {
          const employer = job.company;
          if (!job.news && employer && employer.length > 3) {
            job.news = leads.find(n => hasTerm(n.headline, employer) && related(n, job.title, job.city ?? undefined));
          }
          jobs.push(job);
        }
      } catch { errors++; }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  console.log("Descoberta", { noticias: leads.length, empresas: employers.length, web: online.length,
    publicadas: jobs.length, falhas: errors });
  return { jobs, failures: errors };
}
