export function normalize(text: string): string {
  return text.toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function hasTerm(text: string, term: string): boolean {
  const key = normalize(term);
  return key !== "" && (" " + normalize(text) + " ").includes(" " + key + " ");
}

export function hasSkill(text: string, skill: string): boolean {
  const terms = skill === "api rest" ? ["api rest", "apis rest", "rest api"] : [skill];
  return terms.some(term => hasTerm(text, term));
}
