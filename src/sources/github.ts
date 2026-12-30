import type { Job } from "../types.ts";
import { acceptedCities } from "../profiles.ts";
import { getJson } from "../lib/http.ts";
import { hasTerm } from "../lib/text.ts";

const endpoint = "https://api.github.com/repos/backend-br/vagas/issues?state=open&sort=created&direction=desc&per_page=100";

interface Issue {
  id: number;
  title: string;
  html_url: string;
  labels: { name: string }[];
  body: string | null;
  created_at: string;
  pull_request?: unknown;
}

function cleanDescription(body: string | null): string {
  return (body ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/_No response_/gi, "")
    .replace(/^###[ \t]+(?:Confirmações|Confirmations)[\s\S]*/im, "")
    .replace(/^##[ \t]+Labels[ \t]*\r?$(?:\n(?!#{1,2}[ \t])[^\n]*)*/gim, "")
    .trim();
}

function workMode(fields: string[]): Job["workMode"] {
  const has = (term: string) => fields.some(field => hasTerm(field, term));
  if (has("remoto") || has("remote")) return "remote";
  if (has("híbrido")) return "hybrid";
  if (has("presencial")) return "onsite";
  return "unknown";
}

function toJob(issue: Issue): Job {
  const labels = issue.labels.map(label => label.name);
  return {
    id: String(issue.id),
    source: "github",
    title: issue.title,
    company: null,
    url: issue.html_url,
    city: acceptedCities.find(city => hasTerm(issue.title, city)) ?? null,
    workMode: workMode([issue.title, ...labels]),
    labels,
    description: cleanDescription(issue.body),
    publishedAt: issue.created_at,
    deadline: null
  };
}

export async function fetchGithubJobs(token?: string): Promise<Job[]> {
  const data = await getJson(endpoint, token ? { Authorization: "Bearer " + token } : {});
  if (!Array.isArray(data)) throw new Error("GitHub: esperava uma lista de issues.");

  return (data as Issue[])
    .filter(issue => !("pull_request" in issue) && !/NomeDaEmpresa/i.test(issue.title))
    .map(toJob);
}
