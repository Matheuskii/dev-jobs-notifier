import { requiresExperience } from "./experience.ts";
import { MAX_AGE_DAYS } from "./config.ts";
import { hasSkill, hasTerm, normalize } from "./lib/text.ts";
import { acceptedCities, profiles } from "./profiles.ts";
import type { Job, Match } from "./types.ts";
import { cleanDescription, nightOnly } from "./description.ts";
import { entryTerms } from "./sources/common.ts";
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
  if (!Number.isFinite(published) || published < cutoff || published > now.getTime()) return null;
  if (job.deadline && !(Date.parse(job.deadline) >= now.getTime())) return null;
  const address = URL.parse(job.url);
  if (!address || address.protocol !== "https:" || address.username || address.password || job.url.length > 2048) return null;
  const title = normalize(job.title);
  if (/\b(?:banco de talentos|talent pool|cadastro reserva|freelance|freelancer|freela)\b/.test(title)) return null;
  if (/\b(?:senior|sr|especialista|gerente|coordenador|lider)\b/.test(title)) return null;
  if (hasTerm(title, "pleno") && !containsAny(title, ["jr", "junior"])) return null;

  const entryTitle = containsAny(job.title, entryTerms);
  if (!entryTitle && containsAny(job.title, advancedTerms)) return null;
  if (!entryTitle && !job.labels.some(label => containsAny(label, entryTerms))) return null;

  const description = cleanDescription(job.description);
  const fieldsToCheck = [job.title, ...job.labels, description];
  if (fieldsToCheck.some(isPcdOnly) || fieldsToCheck.some(requiresExperience)) return null;
  if (/\b(?:pessoa com deficiencia|pessoas com deficiencia)$/.test(title) &&
      !/\b(?:tambem|nao exclusiva|aberta|inclui)\b/.test(title)) return null;
  if (nightOnly(job.title + "\n" + description)) return null;
  if (/\b(?:residir|morar) (?:obrigatoriamente )?em sao paulo\b/.test(normalize(description)) &&
      !/\b(?:grande sao paulo|osasco|regiao metropolitana)\b/.test(normalize(description))) return null;
  for (const line of description.split("\n")) {
    const key = normalize(line);
    if (/\b(?:ensino superior|graduacao|curso superior|nivel superior) complet[oa]\b/.test(key) &&
        !/\b(?:desejavel|diferencial|cursando|em andamento|ou tecnico|tecnico ou|preferencialmente)\b/.test(key)) return null;
  }

  const local = acceptedCities.some(city => normalize(city) === normalize(job.city ?? ""));
  if (job.workMode === "onsite" || job.workMode === "hybrid") {
    if (!local && (job.city || job.source === "github")) return null;
  }

  const fields = job.source === "github" ? [job.title, ...job.labels] : [job.title];
  const locationPoints = local || job.workMode === "remote" ? 10 : 0;
  let best: Match | null = null;

  const context = normalize(description);
  const techIntern = hasTerm(title, "estagio") && /\b(?:suporte tecnico|suporte de ti|service desk|help desk)\b/.test(context);
  const development = /\b(?:desenvolvimento de sistemas|desenvolvimento de software|desenvolvedor|programador)\b/.test(title) &&
    /\b(?:java|spring boot|backend|back end|asp net)\b/.test(context);
  for (const profile of profiles) {
    if (!fields.some(field => containsAny(field, profile.terms)) &&
        !(profile.id === "backend" && development) && !(profile.id === "suporte" && techIntern)) continue;
    if (profile.id === "aprendiz") {
      const related = /\b(?:administrativ[oa]s?|administracao|escritorio|ti|tecnologia|informatica|suporte|java|backoffice|rh|recursos humanos|financeiro|compras|dados)\b/;
      if (!related.test(title) && (!related.test(context) ||
          /\b(?:eventos|comercial|marketing|reposicao|frios|operacional|loja|logistica|producao|cozinha|estoque|atendente|vendas)\b/.test(title))) continue;
    }
    if (profile.id === "suporte" && /\b(?:field service|operacional|comercial|faturamento)\b/.test(title) &&
        !/\b(?:hardware|windows|linux|servidores|service desk|help desk|infraestrutura de ti)\b/.test(context)) continue;
    if (profile.id === "suporte" && /field service/.test(title) && /\b(?:rotas|logistica)\b/.test(context)) continue;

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
