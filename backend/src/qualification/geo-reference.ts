/**
 * Référentiel géographique utilisé pour distinguer « hors périmètre » d'« aucune
 * mention » (T-5.12).
 *
 * La liste n'est plus figée dans le matcher : chaque projet peut fournir la
 * sienne via `Project.qualification_config.geo_reference_terms`. La liste
 * ci-dessous n'est qu'un **défaut générique** (aucune logique spécifique à un
 * pays), utilisé quand le projet n'en configure pas.
 *
 * Les termes sont conservés tels que saisis ; le folding (accents, casse) est
 * appliqué au moment de la comparaison, comme pour les périmètres.
 */
import { foldDiacritics, normalizeForMatch } from '../common/text-normalize';

export const MAX_GEO_REFERENCE_TERMS = 200;

/** Formes pleines et non ambiguës, volontairement sans codes ISO ambigus. */
export const DEFAULT_GEO_REFERENCE_TERMS: readonly string[] = [
  'algerie',
  'arabie saoudite',
  'belgique',
  'canada',
  'cote d ivoire',
  'egypte',
  'emirats arabes unis',
  'espagne',
  'etats unis',
  'france',
  'grece',
  'italie',
  'libye',
  'luxembourg',
  'maroc',
  'mauritanie',
  'pays bas',
  'portugal',
  'qatar',
  'royaume uni',
  'senegal',
  'suisse',
  'tunisie',
  'turquie',
];

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Valide la configuration projet.
 *
 * - champ absent ou type inattendu → défaut générique ;
 * - tableau vide ou sans entrée exploitable → défaut générique (on ne désactive
 *   pas silencieusement la détection « hors périmètre ») ;
 * - sinon : trim, dédoublonnage insensible à la casse/accents, tri stable,
 *   plafonné à `MAX_GEO_REFERENCE_TERMS`.
 */
export function parseGeoReferenceTerms(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [...DEFAULT_GEO_REFERENCE_TERMS];
  }

  const seen = new Set<string>();
  const terms: string[] = [];
  for (const entry of input) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (trimmed.length === 0) continue;
    const key = normalizeForMatch(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(trimmed);
    if (terms.length >= MAX_GEO_REFERENCE_TERMS) break;
  }

  return terms.length > 0
    ? terms.sort(compare)
    : [...DEFAULT_GEO_REFERENCE_TERMS];
}

/** Forme canonique utilisée dans `config_hash` (aucun accent, casse repliée). */
export function canonicalGeoReferenceTerms(terms: string[]): string[] {
  return Array.from(
    new Set(terms.map((term) => foldDiacritics(normalizeForMatch(term)))),
  ).sort(compare);
}
