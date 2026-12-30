import { setTimeout as sleep } from "node:timers/promises";
import { hasTerm, normalize } from "../lib/text.ts";
import { acceptedCities, profiles } from "../profiles.ts";
import type { Job } from "../types.ts";

export interface Batch {
  jobs: Job[];
  failures: number;
}

// Uma página indisponível não deve descartar as vagas de outras empresas.
export async function collect<T>(
  items: T[],
  read: (item: T) => Promise<Job[]>,
  delay = 350
): Promise<Batch> {
  const result: Batch = { jobs: [], failures: 0 };
  for (const [index, item] of items.entries()) {
    if (index > 0) await sleep(delay);
    try {
      const listings = await read(item);
      for (const job of listings) {
        if (!job.id || !job.title || !/^https:\/\//i.test(job.url) ||
            !Number.isFinite(Date.parse(job.publishedAt))) {
          result.failures++;
          continue;
        }
        result.jobs.push(job);
      }
    } catch {
      result.failures++;
    }
  }
  return result;
}

export const entryTerms = [
  "jr", "junior", "trainee", "estagio", "estagiario", "estagiaria", "aprendiz",
  "assistente", "auxiliar", "n1", "nivel 1", "suporte i", "suporte sistemas i"
];

export function candidate(title: string): boolean {
  return profiles.some(profile => profile.terms.some(term => hasTerm(title, term))) &&
    entryTerms.some(term => hasTerm(title, term));
}

export function decode(text: string): string {
  return text.replace(/&(?:amp|nbsp|quot|lt|gt|apos);|&#(?:x[\da-f]+|\d+);/gi, entity => {
    const names: Record<string, string> = {
      "&amp;": "&", "&nbsp;": " ", "&quot;": '"', "&lt;": "<", "&gt;": ">", "&apos;": "'"
    };
    if (!entity.startsWith("&#")) return names[entity.toLowerCase()];
    const n = Number(entity.slice(2, -1).replace(/^x/i, "0x"));
    return n <= 0x10ffff ? String.fromCodePoint(n) : " ";
  });
}

export function plainText(html: string): string {
  return decode(decode(html).replace(/<\/?(?:p|br|li|div|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")).replace(/[ \t]+/g, " ").trim();
}

export function cityOf(location: string | null | undefined): string | null {
  const city = (location ?? "").split(/\s+[-–|/]\s*|[,/]/)[0].trim();
  if (normalize(city) === "localizacao nao informada") return null;
  return acceptedCities.find(c => normalize(c) === normalize(city)) ?? (city || null);
}

export function modeOf(text: string | null | undefined): Job["workMode"] {
  const value = normalize(text ?? "");
  if (/\b(hybrid|hibrid[oa])\b/.test(value)) return "hybrid";
  if (/\b(remote|remot[oa]|home office|telecommute)\b/.test(value)) return "remote";
  if (/\b(onsite|on site|presencial)\b/.test(value)) return "onsite";
  return "unknown";
}
