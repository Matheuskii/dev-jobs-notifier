import { getJson } from "../lib/http.ts";
import { normalize } from "../lib/text.ts";
import type { Job } from "../types.ts";
import { cityOf, collect, modeOf, plainText } from "./common.ts";

const greenhouse = ["gympass", "blip-global", "vmlenterprisesolutions", "ilia", "elo", "xpinc"];
const lever = [
  ["payjoy", "PayJoy"], ["despegar", "Decolar"], ["ciandt", "CI&T"], ["flashapp", "Flash"]
];
const ashby = [
  ["doctoralia-brasil", "Doctoralia"], ["enter-ai", "Enter"],
  ["tako", "Tako"], ["Skydropx", "Skydropx"]
];

interface Greenhouse {
  id: number;
  title: string;
  absolute_url: string;
  company_name: string;
  location: { name: string };
  content: string;
  first_published: string;
  application_deadline?: string | null;
}

function brazil(location: string | null): boolean {
  return /\b(br|brasil|brazil|sao paulo|osasco|barueri|carapicuiba)\b/.test(normalize(location ?? ""));
}

export function fetchGreenhouse() {
  return collect(greenhouse, async board => {
    const url = "https://boards-api.greenhouse.io/v1/boards/" + board + "/jobs?content=true";
    const data = await getJson(url) as { jobs: Greenhouse[] };
    return data.jobs.filter(j => brazil(j.location.name) && j.first_published).map((j): Job => {
      const place = j.location.name.replace(/^Bra[sz]il\s*[\(,\-]\s*/i, "").replace(/\)$/, "");
      return {
        source: "greenhouse", id: board + ":" + j.id, title: j.title,
        url: j.absolute_url, company: j.company_name, labels: [],
        city: cityOf(place), workMode: modeOf(j.location.name + " " + j.title),
        description: plainText(j.content ?? ""), publishedAt: j.first_published,
        deadline: j.application_deadline || null
      };
    });
  });
}

interface Lever {
  id: string;
  text: string;
  hostedUrl: string;
  country: string;
  workplaceType: string | null;
  categories: { location: string };
  descriptionPlain: string;
  additionalPlain?: string;
  lists: { text: string; content: string }[];
  createdAt: number;
}

export function fetchLever() {
  return collect(lever, async ([board, company]) => {
    const url = "https://api.lever.co/v0/postings/" + board + "?mode=json";
    const data = await getJson(url) as Lever[];
    return data.filter(j => j.country === "BR").map((j): Job => ({
      source: "lever", id: j.id, title: j.text, url: j.hostedUrl, company, labels: [],
      city: cityOf(j.categories.location), workMode: modeOf(j.workplaceType),
      description: [j.descriptionPlain, ...(j.lists ?? []).map(l => l.text + "\n" + plainText(l.content)),
        j.additionalPlain].join("\n"),
      publishedAt: new Date(j.createdAt).toISOString(), deadline: null
    }));
  });
}

interface Ashby {
  id: string;
  title: string;
  jobUrl: string;
  location: string;
  address?: { postalAddress?: { addressCountry?: string; addressLocality?: string } };
  isListed: boolean;
  workplaceType: string | null;
  descriptionPlain: string;
  publishedAt: string;
}

export function fetchAshby() {
  return collect(ashby, async ([board, company]) => {
    const url = "https://api.ashbyhq.com/posting-api/job-board/" + board;
    const data = await getJson(url) as { jobs: Ashby[] };
    return data.jobs.filter(j => j.isListed &&
      brazil(j.address?.postalAddress?.addressCountry || j.location)).map((j): Job => ({
      source: "ashby", id: j.id, title: j.title, url: j.jobUrl, company, labels: [],
      city: cityOf(j.address?.postalAddress?.addressLocality || j.location),
      workMode: modeOf(j.workplaceType), description: j.descriptionPlain ?? "",
      publishedAt: j.publishedAt, deadline: null
    }));
  });
}
