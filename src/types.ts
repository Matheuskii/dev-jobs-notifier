export const sources = [
  "github", "gupy", "vagas", "infojobs", "catho", "smartrecruiters", "greenhouse", "lever", "ashby"
] as const;

export type Source = typeof sources[number];

export interface Job {
  id: string;
  source: Source;
  title: string;
  company: string | null;
  url: string;
  city: string | null;
  workMode: "remote" | "hybrid" | "onsite" | "unknown";
  labels: string[];
  description: string;
  publishedAt: string;
  deadline: string | null;
  verified?: boolean;
  news?: { headline: string; url: string; date: string };
}

export interface Profile {
  id: "backend" | "suporte" | "aprendiz";
  resume: string;
  queries: string[];
  terms: string[];
  skills: string[];
}

export interface Match {
  job: Job;
  profileId: Profile["id"];
  resume: string;
  score: number;
  matchedSkills: string[];
  baseScore?: number;
  reasons?: string[];
  cautions?: string[];
}

export interface SeenState {
  version: 1;
  lastDelivery?: string;
  jobs: Record<string, string>;
}
