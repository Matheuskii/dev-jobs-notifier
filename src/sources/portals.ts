import { getText } from "../lib/http.ts";
import type { Job } from "../types.ts";
import { candidate, cityOf, collect, decode, modeOf, plainText } from "./common.ts";

const employers = {
  infojobs: [
    "novita", "nurap", "positivosmais", "penso", "conectus", "cuprh", "servtec",
    "randstad-brasil", "grupoeasy", "3amitservicesltda", "barbosasupermercados", "refrio"
  ],
  catho: ["mondial", "loungerie", "silcarpneus", "detsoft", "assigna", "infojobs"]
};

const searches = [
  "jovem-aprendiz-em-osasco", "jovem-aprendiz-em-barueri", "jovem-aprendiz-em-carapicuiba",
  "suporte-tecnico-junior-em-sao-paulo", "java-junior-em-sao-paulo",
  "estagio-java", "estagio-suporte-em-sao-paulo", "jovem-aprendiz-em-sao-paulo"
];

type Portal = "infojobs" | "catho" | "vagas";
interface Listing {
  id: string;
  url: string;
  mode: Job["workMode"];
}

interface Posting {
  "@type": string;
  title: string;
  description: string;
  datePosted: string;
  validThrough?: string;
  hiringOrganization?: { name: string };
  jobLocation?: { address?: { addressLocality?: string } };
  jobLocationType?: string;
}

export function readPosting(html: string, source: Portal, listing: Listing): Job | null {
  // Pandapé codifica o sinal de mais do tipo MIME como entidade HTML.
  for (const script of html.matchAll(/<script[^>]*application\/ld(?:\+|&#x2b;)json[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (!script[1].includes("JobPosting")) continue;
    const data = JSON.parse(script[1]) as Posting;
    if (data["@type"] !== "JobPosting") continue;
    if (!data.datePosted) return null;
    const description = plainText(data.description);
    const city = cityOf(data.jobLocation?.address?.addressLocality ?? "");
    let workMode = listing.mode;
    if (data.jobLocationType === "TELECOMMUTE") workMode = "remote";
    if (workMode === "unknown") workMode = modeOf(data.title);
    const end = data.validThrough;
    return {
      source, id: listing.id, title: decode(data.title), company: data.hiringOrganization?.name ?? null,
      url: listing.url, description, city, workMode, labels: [], publishedAt: data.datePosted,
      deadline: end && /^\d{4}-\d{2}-\d{2}$/.test(end) ? end + "T23:59:59-03:00" : end || null
    };
  }
  // Algumas páginas reais do Pandapé não informam a data do anúncio.
  if (!html.includes("JobPosting") && /<h1\b/i.test(html) &&
      html.includes('href="' + listing.url + '"')) return null;
  throw new Error("Anúncio sem dados estruturados de vaga.");
}

export function findListings(html: string, source: Portal, origin: string): Listing[] {
  const results: Listing[] = [];
  const links = source === "vagas"
    ? /<a\b[^>]*href="(\/vagas\/v(\d+)\/[\w-]+)"[^>]*>[\s\S]*?<\/a>/gi
    : /<a\b[^>]*href="(\/Detail\/(\d+))"[^>]*>[\s\S]*?<\/a>/gi;
  let found = false;
  for (const [card, path, id] of html.matchAll(links)) {
    found = true;
    const title = decode(card.match(/title="([^"]+)"/i)?.[1] ?? plainText(card));
    if (!candidate(title)) continue;
    const mode = modeOf(plainText(card));
    results.push({ id, url: origin + path, mode });
  }
  if (!found && !/tit-busca-sem-resultado|nenhuma vaga|vagas encontradas com o filtro/i.test(html)) {
    throw new Error("Formato desconhecido na página de vagas.");
  }
  return results;
}

export async function fetchPortal(source: Portal) {
  const urls = source === "vagas"
    ? searches.map(term => "https://www.vagas.com.br/vagas-de-" + term)
    : employers[source].map(company => "https://" + company + ".pandape." + source + ".com.br");
  const listings = new Set<string>();
  // As empresas têm domínios próprios. Cada domínio recebe uma consulta de cada vez.
  const workers = source === "vagas" ? 1 : 3;
  const groups = Array.from({ length: workers }, () => new Map<string, Listing>());
  const pages = await Promise.all(groups.map((group, index) => collect(
    urls.filter((_, i) => i % workers === index), async url => {
      const html = await getText(url);
      const links = findListings(html, source, new URL(url).origin);
      for (const link of links.slice(0, 4)) {
        if (listings.has(link.id)) continue;
        listings.add(link.id);
        group.set(link.id, link);
      }
      return [];
    }
  )));
  let undated = 0;
  async function read(listing: Listing) {
    const job = readPosting(await getText(listing.url), source, listing);
    if (!job) {
      undated++;
      return [];
    }
    return [job];
  }
  const results = await Promise.all(groups.map(group => collect([...group.values()], read)));
  if (undated) console.log(source + ": " + undated + " anúncio(s) ignorado(s) sem data verificável.");
  return {
    jobs: results.flatMap(result => result.jobs),
    failures: [...pages, ...results].reduce((sum, result) => sum + result.failures, 0)
  };
}
