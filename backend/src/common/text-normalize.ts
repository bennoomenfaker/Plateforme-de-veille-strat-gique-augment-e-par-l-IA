/**
 * Normalisation de texte partagée (P3.3).
 *
 * La règle de base reprend à l'identique `normalizeForMatch` de
 * `ai-enrichment.service.ts` : apostrophes/guillemets courbes normalisés,
 * espaces compactés, trim, minuscules. Aucun retrait de diacritiques ici :
 * `normalized_phrase` stocké en base reste inchangé (`hôtellerie`, `algérie`).
 *
 * Le folding des accents est une opération **de comparaison uniquement**,
 * appliquée en mémoire quand `accent_insensitive = true`.
 */

export type MatchMode = 'CONTAINS' | 'WORD' | 'EXACT';

/** Règle de base, identique à la référence existante. */
export function normalizeForMatch(value: string | null | undefined): string {
  return (value || '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Suppression des marques combinantes (NFD), sans toucher à la valeur stockée. */
export function foldDiacritics(value: string): string {
  return value.normalize('NFD').replace(/\p{M}+/gu, '');
}

/** Normalisation de comparaison : base + folding optionnel. */
export function normalizeForComparison(
  value: string | null | undefined,
  accentInsensitive: boolean,
): string {
  const base = normalizeForMatch(value);
  return accentInsensitive ? foldDiacritics(base) : base;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Recherche d'une phrase préparée dans un texte préparé.
 * Retourne les offsets (dans le texte préparé), au plus `max`.
 */
export function findPhraseOffsets(
  haystack: string,
  needle: string,
  mode: MatchMode,
  max = 5,
): number[] {
  if (!haystack || !needle || max <= 0) return [];

  if (mode === 'EXACT') {
    return haystack === needle ? [0] : [];
  }

  if (mode === 'CONTAINS') {
    const offsets: number[] = [];
    let from = 0;
    while (offsets.length < max) {
      const index = haystack.indexOf(needle, from);
      if (index < 0) break;
      offsets.push(index);
      from = index + Math.max(1, needle.length);
    }
    return offsets;
  }

  // WORD : séquence de tokens contiguë, frontières Unicode.
  const pattern = needle
    .split(' ')
    .filter(Boolean)
    .map(escapeRegExp)
    .join('\\s+');
  if (!pattern) return [];

  const regex = new RegExp(
    `(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`,
    'gu',
  );
  const offsets: number[] = [];
  let match: RegExpExecArray | null;
  while (offsets.length < max && (match = regex.exec(haystack)) !== null) {
    offsets.push(match.index);
    if (match.index === regex.lastIndex) regex.lastIndex += 1;
  }
  return offsets;
}

/** Extrait un fragment déterministe autour d'une correspondance. */
export function snippetAt(
  text: string,
  offset: number,
  length: number,
  padding = 40,
): string {
  const start = Math.max(0, offset - padding);
  const end = Math.min(text.length, offset + length + padding);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

/** Comparateur déterministe indépendant de la locale. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalisation d'une URL pour l'empreinte documentaire (query/fragment retirés). */
export function canonicalizeUrl(value: string | null | undefined): string | null {
  const raw = (value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    url.hash = '';
    url.search = '';
    const host = url.host.toLowerCase();
    const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
    return `${url.protocol.toLowerCase()}//${host}${path}`;
  } catch {
    return raw.toLowerCase();
  }
}
