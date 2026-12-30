import { requiresExperience } from "./experience.ts";
import { MAX_AGE_DAYS } from "./config.ts";
import { hasSkill, hasTerm, normalize } from "./lib/text.ts";
import { acceptedCities, profiles } from "./profiles.ts";
import type { Job, Match } from "./types.ts";

const entryTerms = ["junior", "jr", "estagio", "estagiario", "trainee", "aprendiz"];
const advancedTerms = [
  "senior", "sr", "pleno", "especialista", "lead", "lider", "staff",
  "arquiteto", "gerente", "coordenador"
];

function containsAny(text: string, terms: string[]): boolean {
  return terms.some(term => hasTerm(text, term));
}

const restriction = "(?:exclusiv[oa]s?|exclusivamente|afirmativ[oa]s?|somente|apenas|restrit[oa]s?|reservad[oa]s?)";
const audience = "(?:pessoas?|profissiona(?:l|is)|candidat[oa]s?)";
const disability = "(?:pcds?|com deficiencia)";
const exclusive = new RegExp(
  "\\b" + restriction + " (?:para |a |as |aos |p )?(?:" + audience + " )?" + disability + "\\b"
);
const negated = new RegExp(
  "\\bnao (?:e |sao )?(?:uma |um )?(?:vagas? |oportunidades? )?" + restriction + "\\b", "g"
);
const reversed = /\bpcds? (?:exclusiv[oa]s?|somente|only)\b/;

function isPcdOnly(text: string): boolean {
  // Uma vaga aberta a PcD pode dizer explicitamente que não é exclusiva.
  const normalized = normalize(text.replace(/<[^>]*>|&nbsp;/gi, " "))
    .replace(/\bp c d(s?)\b/g, "pcd$1")
    .replace(negated, "");
  return exclusive.test(normalized) || reversed.test(normalized);
}

export function matchJob(job: Job, now: Date): Match | null {
  const published = Date.parse(job.publishedAt);
  const cutoff = now.getTime() - MAX_AGE_DAYS * 86_400_000;
  if (!Number.isFinite(published) || published < cutoff) return null;
  if (job.deadline && Date.parse(job.deadline) < now.getTime()) return null;

  const entryTitle = containsAny(job.title, entryTerms);
  if (!entryTitle && containsAny(job.title, advancedTerms)) return null;
  if (!entryTitle && !job.labels.some(label => containsAny(label, entryTerms))) return null;

  if ([job.title, ...job.labels, job.description].some(isPcdOnly)) return null;

  if ([job.title, ...job.labels, job.description].some(requiresExperience)) return null;

  const local = acceptedCities.some(city => normalize(city) === normalize(job.city ?? ""));
  if (job.workMode === "onsite" || job.workMode === "hybrid") {
    if (!local && (job.city || job.source === "github")) return null;
  }

  const fields = job.source === "github" ? [job.title, ...job.labels] : [job.title];
  const locationPoints = local || job.workMode === "remote" ? 10 : 0;
  let best: Match | null = null;

  for (const profile of profiles) {
    if (!fields.some(field => containsAny(field, profile.terms))) continue;

    const matchedSkills = profile.skills.filter(skill =>
      hasSkill(job.title, skill) || hasSkill(job.description, skill)
    );
    const score = 30 + 30 + Math.min(matchedSkills.length * 5, 30) + locationPoints;

    // Em empate, o primeiro perfil da lista mantém a preferência.
    if (!best || score > best.score) {
      best = { job, profileId: profile.id, resume: profile.resume, score, matchedSkills };
    }
  }
  return best;
}
