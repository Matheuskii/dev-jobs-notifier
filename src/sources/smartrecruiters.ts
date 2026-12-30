import { getJson } from "../lib/http.ts";
import { MAX_AGE_DAYS } from "../config.ts";
import type { Job } from "../types.ts";
import { candidate, cityOf, collect, plainText } from "./common.ts";

const companies = ["SGS", "SyngentaGroup", "TurnerTownsend", "AccorHotel", "Netbr1"];
const root = "https://api.smartrecruiters.com/v1/companies/";

interface Posting {
  id: string;
  name: string;
  releasedDate: string;
  location: { city: string; country: string; remote?: boolean; hybrid?: boolean };
}

interface Details extends Posting {
  active: boolean;
  postingUrl: string;
  company: { name: string };
  unpublishOn?: string;
  jobAd: { sections: Record<string, { text: string }> };
}

export async function fetchSmartRecruiters(now: Date) {
  const cutoff = now.getTime() - MAX_AGE_DAYS * 86_400_000;
  const targets: string[] = [];
  let failures = 0;
  for (const company of companies) {
    const url = root + company + "/postings";
    try {
      const page = await getJson(url + "?country=br&limit=100") as { content: Posting[] };
      for (const item of page.content) {
        if (item.location.country !== "br" || Date.parse(item.releasedDate) < cutoff) continue;
        if (candidate(item.name)) targets.push(url + "/" + encodeURIComponent(item.id));
      }
    } catch {
      failures++;
    }
  }
  const batch = await collect(targets, async url => {
    const item = await getJson(url) as Details;
    if (!item.active) return [];
    const place = item.location;
    const description = Object.values(item.jobAd.sections)
      .map(section => plainText(section.text ?? "")).join("\n");
    const commute = /fácil acesso ao endereço|trabalho presencial|atuação presencial/i.test(description);
    const job: Job = {
      source: "smartrecruiters", id: item.id, title: item.name, company: item.company.name,
      city: cityOf(place.city), url: item.postingUrl, labels: [], description,
      workMode: place.hybrid ? "hybrid" : place.remote ? (commute ? "unknown" : "remote") : "onsite",
      publishedAt: item.releasedDate, deadline: item.unpublishOn || null
    };
    return [job];
  });
  batch.failures += failures;
  return batch;
}
