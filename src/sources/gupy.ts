import { setTimeout as sleep } from "node:timers/promises";
import type { Job } from "../types.ts";
import { profiles } from "../profiles.ts";
import { getJson } from "../lib/http.ts";

const endpoint = "https://portal.gupy.io/api/job-search/jobs";

interface Listing {
  id: number;
  name: string;
  jobUrl: string;
  careerPageName: string | null;
  description: string;
  publishedDate: string;
  applicationDeadline: string | null;
  city: string | null;
  workplaceType?: string | null;
}

interface Page {
  data: Listing[];
  pagination: { total: number; limit: number; offset: number };
}

function workMode(value?: string | null): Job["workMode"] {
  if (!value?.trim()) return "unknown";
  if (value === "remote" || value === "hybrid") return value;
  return "onsite";
}

function toJob(item: Listing): Job {
  return {
    id: String(item.id),
    source: "gupy",
    title: item.name,
    company: item.careerPageName,
    url: item.jobUrl,
    city: item.city?.trim() || null,
    workMode: workMode(item.workplaceType),
    labels: [],
    description: item.description,
    publishedAt: item.publishedDate,
    deadline: item.applicationDeadline || null
  };
}

export async function fetchGupyJobs(queries = profiles.flatMap(profile => profile.queries)): Promise<Job[]> {
  const jobs: Job[] = [];
  let firstRequest = true;

  for (const query of queries) {
    let offset = 0;
    for (let page = 0; page < 2; page++) {
      if (!firstRequest) await sleep(500);
      firstRequest = false;

      const params = new URLSearchParams({ jobName: query, limit: "100", offset: String(offset) });
      const result = await getJson(endpoint + "?" + params) as Page;
      if (!Array.isArray(result?.data)) throw new Error("Gupy: data deve ser uma lista.");

      jobs.push(...result.data.map(toJob));
      const { total, limit, offset: current } = result.pagination;
      offset = current + limit;
      if (offset >= total) break;
    }
  }
  return jobs;
}
