/** Minúsculas, sin acentos y con espacios colapsados, para comparar frases (RF-43). */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Devuelve las frases prohibidas que contiene el texto (sin repetir). */
export function findForbiddenPhrases(text: string, phrases: readonly string[]): string[] {
  const haystack = normalizeText(text);
  const hits: string[] = [];
  for (const phrase of phrases) {
    const needle = normalizeText(phrase);
    if (needle !== '' && haystack.includes(needle) && !hits.includes(phrase)) hits.push(phrase);
  }
  return hits;
}
