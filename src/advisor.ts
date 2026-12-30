import { createHash } from "node:crypto";
import { cleanDescription, timeRanges } from "./description.ts";
import { normalize } from "./lib/text.ts";
import type { Match } from "./types.ts";

export type Votes = Map<string, { features: string; value: number }>;
const trained = new Set(["java", "spring boot", "sql", "git", "hardware", "manutencao", "windows", "linux", "aws"]);
const code = (s: string, length: number) =>
  createHash("sha256").update(s).digest("hex").slice(0, length);

// A mensagem leva somente identificadores opacos, inclusive nos alertas do Actions.
export function signalFor({ job, profileId, matchedSkills }: Match) {
  const id = code(job.source + ":" + job.id, 14);
  const tags = [profileId, job.workMode, job.city, job.company, ...matchedSkills.slice(0, 4)];
  const features = tags.map((tag, i) => tag ? code((i < 4 ? i : 4) + ":" + normalize(tag), 4) : "0000");
  return id + ":" + features.join("");
}

export function recordVote(votes: Votes, data: string): boolean {
  const input = /^vote:([ud]):([a-f0-9]{14}):((?:[a-f0-9]{4}){4,8})$/.exec(data);
  if (!input) return false;
  const [, choice, id, features] = input;
  votes.delete(id);
  votes.set(id, { features, value: choice === "u" ? 1 : -1 });
  if (votes.size > 200) votes.delete(votes.keys().next().value!);
  return true;
}

// Vizinhos mais próximos por perfil, cidade, modalidade, empresa e habilidades.
export function preference(signal: string, votes: Votes) {
  const [id, features] = signal.split(":");
  const tokens = new Set(features.match(/.{4}/g));
  tokens.delete("0000");
  const scores = [];
  for (const [key, vote] of votes) {
    if (key === id) return vote.value * 20;
    const other = new Set(vote.features.match(/.{4}/g));
    other.delete("0000");
    const similarity = tokens.intersection(other).size / tokens.union(other).size;
    if (similarity >= 0.25) scores.push({ similarity, value: vote.value });
  }
  const best = scores.sort((a, b) => b.similarity - a.similarity).slice(0, 5);
  return Math.round(12 * best.reduce((s, v) => s + v.value * v.similarity, 0) / (best.length || 1));
}

export function assess(match: Match, votes: Votes = new Map()): Match {
  const { job } = match;
  const text = cleanDescription(job.description);
  const s = normalize(text);
  const reasons: string[] = [];
  const cautions: string[] = [];
  const baseScore = match.baseScore ?? match.score;
  let score = baseScore;
  const city = normalize(job.city ?? "");
  if (job.workMode === "remote") {
    reasons.push("Trabalho remoto");
    score += 4;
  } else if (["osasco", "barueri"].includes(city)) {
    reasons.push("Local de preferência");
    score += city === "osasco" ? 8 : 6;
  }
  if (/\b(sem experiencia|nao (?:e )?(?:exige|exigimos|requer|precisa ter|necessaria) experiencia|primeiro emprego)\b/.test(s)) {
    reasons.push("O anúncio menciona primeiro emprego ou dispensa experiência");
    score += 6;
  } else if (/\b(sem experiencia|nao exige experiencia)\b/.test(normalize(job.title))) {
    reasons.push("O título indica que aceita candidatos sem experiência");
    score += 6;
  }
  if (/\b(?:fornecemos|fornece|disponibilizamos|oferecemos|envio de) (?:um |o )?(?:notebook|computador|equipamento)\b/.test(s) &&
      !/\bnao (?:fornecemos|fornece|disponibilizamos|oferecemos)\b/.test(s)) {
    reasons.push("A empresa menciona fornecer equipamento");
    score += 4;
  }
  const names: Record<string, string> = {
    hardware: "hardware", manutencao: "manutenção", windows: "Windows", linux: "Linux",
    java: "Java", "spring boot": "Spring Boot", git: "Git"
  };
  const known = match.matchedSkills.filter(skill => trained.has(skill));
  if (known.length) reasons.push("Seu perfil inclui " + known.slice(0, 3).map(x => names[x] ?? x.toUpperCase()).join(", "));
  if (timeRanges(text).length) score += 2;
  else if (!/\b(manha|tarde|horario comercial)\b/.test(s)) cautions.push("Horário a confirmar");
  const enrollment = text.split(/[.;\n]/).map(normalize).some(line =>
    /\b(cursando|matricula ativa|estar matriculad[oa]|superior em andamento)\b/.test(line) &&
    !/\b(?:ou (?:ter |possuir )?(?:concluido|completo|formacao tecnica|cursando)|completo ou|tecnico ou|diferencial|desejavel)\b/.test(line));
  if (/\b(?:formacao tecnica|curso tecnico) em (?:tecnologia da informacao|desenvolvimento de sistemas|informatica)\b/.test(s)) {
    reasons.push("Formação técnica na sua área");
  }
  if (enrollment || /\bestagio\b/.test(normalize(job.title))) {
    cautions.push("Possível exigência de matrícula");
    score -= 4;
  }
  for (const [pattern, label] of [
    [/\bcnh\b|carteira de habilitacao/, "CNH"],
    [/\b6\s*x\s*1\b/, "Escala 6×1"],
    [/\bingles (?:avancado|fluente)\b/, "Inglês avançado ou fluente"],
    [/\bactive directory\b/, "Active Directory"],
    [/\bpower bi\b/, "Power BI"]
  ] as const) {
    if (pattern.test(s)) {
      cautions.push("Verifique " + label);
      score -= 2;
    }
  }
  if (!reasons.length) {
    reasons.push(match.profileId === "aprendiz" ? "Aprendizagem em área compatível com seu perfil" :
      match.profileId === "suporte" ? "Função de entrada em suporte de TI" : "Desenvolvimento em nível de entrada");
  }
  const learned = preference(signalFor(match), votes);
  score += learned;
  if (learned > 0) reasons.push("Semelhante às suas curtidas");
  if (learned < 0) cautions.push("Menor prioridade pelos seus votos");
  return { ...match, baseScore, score: Math.max(0, Math.min(100, score)), reasons, cautions };
}

export function rank(matches: Match[], votes: Votes = new Map()): Match[] {
  return matches.map(item => assess(item, votes)).sort((a, b) =>
    b.score - a.score || Date.parse(b.job.publishedAt) - Date.parse(a.job.publishedAt));
}
