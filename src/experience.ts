import { normalize } from "./lib/text.ts";

const optional = /\b(desejave(?:l|is)|diferencia(?:l|is)|preferencia\w*|opcional|opcionais|nao (?:e |sera )?(?:obrigatori[oa]|um requisito)|sera um plus|preferred|nice to have|optional)\b/;
const exempt = /\b(sem (?:necessidade de |exigencia de |precisar de |precisar ter )?(?:experiencia|vivencia)|nao (?:e |sera |ha )?(?:precisa|precisamos|necessidade|exigencia|exig\w*|requer\w*|necessari\w*|preciso)|dispensa\w* experiencia|no experience|not required)\b/;
const duration = /\b(?:\d+|um|uma|dois|duas|tres|seis|one|two|three) (?:anos?|mes(?:es)?|years?|months?)\b/;
const required = /\b(obrigatori[oa]|necessari[oa]|exig\w*|requer\w*|imprescindivel|indispensavel|comprovad[ao]|minim[oa]|required|must have)\b/;

export function requiresExperience(text: string): boolean {
  // A Gupy às vezes concatena itens de uma lista sem espaços entre eles.
  const lines = text.replace(/&nbsp;|<[^>]*>/gi, " ")
    .replace(/([\p{Ll}\d])(?=Experi[eê]ncia|Viv[eê]ncia|Desej[aá]vel|Requisitos|Diferenciais)/gu, "$1\n")
    .split(/[\n;•.!?]+|,\s*(?=(?:mas |por[eé]m )?(?:experi[eê]ncia|viv[eê]ncia) (?:obrigat[oó]ria|exigida|necess[aá]ria))/i);
  let optionalSection = false;
  for (const line of lines) {
    const s = normalize(line);
    if (!s) continue;
    if (/^(?:diferenciais|desejave(?:l|is)|requisitos desejaveis|nice to have|o que seria legal)$/.test(s)) {
      optionalSection = true;
      continue;
    }
    if (/^(?:requisitos|qualificacoes|obrigatorio|requirements|responsabilidades)/.test(s)) {
      optionalSection = false;
    }

    if (/\b(?:sera um diferencial|serao diferenciais|desejavel|diferencial)$/.test(s) && !s.includes("experiencia")) {
      optionalSection = true;
      continue;
    }
    if (duration.test(s) && /\b(?:atuando|de atuacao|trabalhando|na funcao|na area|working with)\b/.test(s) &&
        !optionalSection && !optional.test(s) && !exempt.test(s)) return true;
    if (!/\b(experiencia|vivencia|experience)\b/.test(s)) continue;
    if (exempt.test(s) || optional.test(s)) continue;
    if (/\b(?:transformar|converter).{0,95}\bem experiencia profissional\b/.test(s)) continue;
    if (/\b(?:experiencia|vivencia) ou conhecimento\b/.test(s)) continue;
    if (optionalSection && !required.test(s)) continue;
    if (/\b(?:periodo|contrato) de experiencia\b|\bexperiencia (?:do|dos|da|das) (?:cliente|usuario|aluno|pessoa|consumidor)/.test(s)) continue;
    if (/\b(?:ganhar|adquirir|desenvolver|conquistar|primeira) experiencia\b/.test(s)) continue;

    if (/\b(?:experiencia|vivencia) (?:na|no) (?:administracao|suporte|atendimento|manutencao|desenvolvimento)\b/.test(s)) return true;
    if (required.test(s) || duration.test(s)) return true;
    if (/\b(?:com|ter|possuir) (?:experiencia|vivencia)\b/.test(s)) return true;
    if (/\b(?:experiencia|vivencia) (?:profissional|anterior|previa|pratica|na area|na funcao|no cargo|na operacao|com |em |como )/.test(s)) return true;
    if (/\b(?:previous|professional|prior|work) experience\b|\bexperience (with|in)\b/.test(s)) return true;
  }
  return false;
}
