import { plainText } from "./sources/common.ts";
import { normalize } from "./lib/text.ts";

const hours = /\b(?:[01]?\d|2[0-3])(?:h(?:s|\d\d)?|:\d\d(?:hs?)?)?\s*(?:às|as|até|a|-)\s*(?:[01]?\d|2[0-3])(?:h(?:s|\d\d)?|:\d\d(?:hs?)?)(?!\d)/gi;
const sections = /(responsabilidades e atribuições|principais atividades|atividades do cargo|requisitos e qualificações|requisitos necessários|informações adicionais|requisitos obrigatórios|benefícios|diferenciais|o que você vai fazer|como será (?:o )?seu dia a dia|o que buscamos)/gi;

export function cleanDescription(raw: string): string {
  return plainText(raw)
    .replace(/[\u200B-\u200D\uFEFF]/gu, " ")
    .replace(sections, "\n$1\n")
    .replace(/(\p{Ll})(?=\p{Lu}\p{Ll}{2})/gu, "$1\n")
    .replace(/([.;])(?=[A-ZÁÉÍÓÚ][a-záéíóú])/g, "$1\n")
    .replace(/(\p{Ll})(?=R\$)/gu, "$1 ")
    .replace(/([.!])(?=\p{Extended_Pictographic})/gu, "$1\n")
    .replace(/[ \t]+/g, " ").replace(/ *\n+ */g, "\n").trim();
}

export function timeRanges(text: string): string[] {
  return [...new Set(text.match(hours) ?? [])];
}

export function nightOnly(text: string): boolean {
  const ranges = timeRanges(text);
  if (!ranges.length) {
    return /\b(?:escala|turno|periodo|trabalho) (?:exclusivamente )?(?:noturno|da noite)\b/.test(normalize(text)) &&
      !/\b(?:diurno|manha|tarde)\b/.test(normalize(text));
  }
  return ranges.every(range => {
    const [start, end] = range.split(/\s*(?:às|as|até|a|-)\s*/i).map(n => parseInt(n, 10));
    return start >= 19 || end >= 19 || end < start;
  });
}

export function clip(text: string, limit: number): string {
  const value = text.replace(/\s+/g, " ").trim();
  if (value.length <= limit) return value;
  const fragment = value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "");
  const stop = fragment.lastIndexOf(" ");
  return (stop > limit * 0.6 ? fragment.slice(0, stop) : fragment).trimEnd() + "…";
}

export function describe(raw: string) {
  const text = cleanDescription(raw);
  const parts = { duties: [] as string[], requirements: [] as string[], benefits: [] as string[] };
  let section: keyof typeof parts | undefined;
  const intro: string[] = [];
  let salary = "";
  let optional = false;
  for (const line of text.split(/\n|;|•/)) {
    const value = line.replace(/^de um [^:]{1,30}:\s*/i, "").replace(/^[\s:?✅✔⭐📌🎯🚀-]+/u, "").trim();
    if (!value) continue;
    const key = normalize(value);
    if (!key) continue;
    if (key === "serao") continue;
    if (/^(?:recado importante|processo seletivo|etapas do processo|sobre a empresa|sobre nos)\b/.test(key)) {
      section = undefined;
      continue;
    }
    if (/^(?:sera um diferencial|diferencial|desejavel|serao diferenciais|diferenciais)$/.test(key)) {
      optional = true;
      section = undefined;
      continue;
    }
    if (/^(responsabilidades e atribuicoes|principais atividades|atividades do cargo|o que voce vai fazer|como sera (?:o )?seu dia a dia|atividades|responsabilidades)$/.test(key)) {
      section = "duties";
      continue;
    }
    if (/^(requisitos( e qualificacoes| necessarios| obrigatorios)?|o que buscamos|qualificacoes)$/.test(key)) {
      optional = false;
      section = "requirements";
      continue;
    }
    if (key === "informacoes adicionais") {
      section = undefined;
      continue;
    }
    if (key === "beneficios") {
      section = "benefits";
      continue;
    }
    if (key === "diferenciais" || key.startsWith("horario de ")) {
      section = undefined;
      continue;
    }
    const amount = value.match(/(?:salário(?: base)?|remuneração|bolsa(?:[ -]auxílio)?)\s*[:–-]?\s*(R\$\s*[\d.]+(?:,\d{2})?(?:\s*(?:a|até|-)\s*(?:R\$\s*)?[\d.]+(?:,\d{2})?)?)/i);
    if (amount) {
      salary = amount[1];
      if (value.length < 70) continue;
    }
    if (section) parts[section].push(value);
    else if (optional) continue;
    else if (/^(ensino |conhecimento|cursando|formacao |dominio |ter entre |escolaridade)/.test(key)) parts.requirements.push(value);
    else if (/^(auxiliar|apoiar|atender|organizar|realizar|manter|atuar|desenvolver|prestar|acompanhar|executar|registrar)\b/.test(key)) parts.duties.push(value);
    else if (/^(vale transporte|vale refeicao|vale alimentacao|plano de saude|assistencia medica)/.test(key)) parts.benefits.push(value);
    else if (value.length > 15) intro.push(value);
  }
  const join = (items: string[]) => [...new Set(items)].join(" · ").replace(/\.\s*· /g, ". ");
  return {
    duties: clip(join(parts.duties.length ? parts.duties : intro), 360),
    requirements: clip(join(parts.requirements), 350),
    benefits: clip(join(parts.benefits), 190),
    schedule: clip(timeRanges(text).join(" ou ") || text.match(/horário (?:de trabalho|de atuação)\s*:?\s*(manhã|tarde|comercial)/i)?.[1] || "", 95),
    salary
  };
}
