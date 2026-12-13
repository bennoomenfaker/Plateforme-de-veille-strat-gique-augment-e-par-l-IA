/**
 * T-4.5 — détection de quasi-doublons (logique pure, sans I/O).
 *
 * Le hash exact `(project_id, hash)` bloque déjà les doublons stricts produits
 * par un même flux. Deux articles syndiqués avec des URL différentes, ou un
 * contenu republié avec un titre légèrement modifié, passent en revanche le
 * filtre. Ce module produit une **suspicion** explicable (score + méthode) qui
 * est stockée dans `ProcessedItem.metadata.duplicate`. Aucun document n'est
 * supprimé ni requalifié : la décision éditoriale reste humaine.
 *
 * Les seuils sont mesurés et conservateurs. Les tests couvrent les faux
 * positifs (même thème, contenus différents ; titres éditoriaux récurrents).
 */

export const NEAR_DUPLICATE_VERSION = 't4.5-v1';

export const NEAR_DUPLICATE_THRESHOLDS = {
  /** Longueur minimale du contenu normalisé pour comparer par empreinte. */
  minContentChars: 80,
  /** Nombre minimal de tokens de contenu pour comparer par shingles. */
  minContentTokens: 50,
  /** Similarité Jaccard de shingles de contenu pour suspecter un doublon. */
  contentShingleSimilarity: 0.8,
  /** Longueur minimale du titre normalisé pour une comparaison de titre. */
  minTitleChars: 20,
  /** Nombre minimal de tokens de titre. */
  minTitleTokens: 5,
  /** Similarité Jaccard de titres pour une suspicion « titre + contenu ». */
  titleSimilarity: 0.85,
  /** Similarité de contenu minimale exigée avec un titre quasi identique. */
  titleContentSimilarity: 0.5,
  /** Similarité combinée minimale (0.6 titre + 0.4 contenu). */
  combinedSimilarity: 0.8,
  /** Taille des shingles de contenu (en tokens). */
  shingleSize: 3,
} as const;

export type DuplicateStatus = 'NONE' | 'SUSPECTED';
export type DuplicateMethod =
  | 'EXACT_CONTENT'
  | 'TITLE_EXACT'
  | 'CONTENT_SHINGLE'
  | 'TITLE_CONTENT';

export interface DuplicateSource {
  id: string;
  title?: string | null;
  contentClean?: string | null;
  contentExcerpt?: string | null;
}

export interface DuplicateAssessment {
  status: DuplicateStatus;
  of_processed_item_id: string | null;
  score: number;
  method: DuplicateMethod | null;
  version: typeof NEAR_DUPLICATE_VERSION;
}

const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;

/** Normalisation de comparaison : minuscules, sans accents ni ponctuation. */
export function normalizeDuplicateText(value: string | null | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function duplicateTokens(value: string | null | undefined): string[] {
  return normalizeDuplicateText(value).match(TOKEN_PATTERN) || [];
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const value of a) {
    if (b.has(value)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function shingles(tokens: string[], size: number): Set<string> {
  if (tokens.length === 0) return new Set();
  if (tokens.length < size) return new Set([tokens.join(' ')]);
  const result = new Set<string>();
  for (let index = 0; index + size <= tokens.length; index++) {
    result.add(tokens.slice(index, index + size).join(' '));
  }
  return result;
}

function contentOf(source: DuplicateSource): string {
  return source.contentClean || source.contentExcerpt || '';
}

const NO_DUPLICATE: DuplicateAssessment = {
  status: 'NONE',
  of_processed_item_id: null,
  score: 0,
  method: null,
  version: NEAR_DUPLICATE_VERSION,
};

/**
 * Compare un document candidat à une liste de documents déjà persistés du même
 * projet. Retourne le meilleur candidat si les seuils sont franchis.
 */
export function findNearDuplicate(
  candidate: DuplicateSource,
  existing: DuplicateSource[],
): DuplicateAssessment {
  const candidateContent = normalizeDuplicateText(contentOf(candidate));
  const candidateTitle = normalizeDuplicateText(candidate.title);
  const candidateContentTokens = duplicateTokens(contentOf(candidate));
  const candidateTitleTokens = duplicateTokens(candidate.title);

  const contentUsable =
    candidateContent.length >= NEAR_DUPLICATE_THRESHOLDS.minContentChars;
  const contentShingleUsable =
    candidateContentTokens.length >= NEAR_DUPLICATE_THRESHOLDS.minContentTokens;
  const titleUsable =
    candidateTitle.length >= NEAR_DUPLICATE_THRESHOLDS.minTitleChars &&
    candidateTitleTokens.length >= NEAR_DUPLICATE_THRESHOLDS.minTitleTokens;

  if (!contentUsable && !titleUsable) return { ...NO_DUPLICATE };

  const candidateShingles = contentShingleUsable
    ? shingles(candidateContentTokens, NEAR_DUPLICATE_THRESHOLDS.shingleSize)
    : new Set<string>();
  const candidateTokenSet = new Set(candidateContentTokens);
  const candidateTitleSet = new Set(candidateTitleTokens);

  let best: DuplicateAssessment = { ...NO_DUPLICATE };

  for (const other of existing) {
    if (!other || other.id === candidate.id) continue;

    const otherContent = normalizeDuplicateText(contentOf(other));
    const otherTitle = normalizeDuplicateText(other.title);

    // 1. Contenu strictement identique après normalisation.
    if (contentUsable && otherContent.length >= NEAR_DUPLICATE_THRESHOLDS.minContentChars) {
      if (candidateContent === otherContent) {
        return {
          status: 'SUSPECTED',
          of_processed_item_id: other.id,
          score: 1,
          method: 'EXACT_CONTENT',
          version: NEAR_DUPLICATE_VERSION,
        };
      }
    }

    // 2. Titre strictement identique et contenu suffisamment proche.
    if (titleUsable && otherTitle.length >= NEAR_DUPLICATE_THRESHOLDS.minTitleChars) {
      if (candidateTitle === otherTitle) {
        const otherTokens = new Set(duplicateTokens(contentOf(other)));
        const contentScore = jaccardSimilarity(candidateTokenSet, otherTokens);
        if (
          !contentUsable ||
          contentScore >= NEAR_DUPLICATE_THRESHOLDS.titleContentSimilarity
        ) {
          return {
            status: 'SUSPECTED',
            of_processed_item_id: other.id,
            score: Math.max(1, contentScore),
            method: 'TITLE_EXACT',
            version: NEAR_DUPLICATE_VERSION,
          };
        }
      }
    }

    // 3. Shingles de contenu (republication, syndication, léger remaniement).
    if (contentShingleUsable) {
      const otherTokens = duplicateTokens(contentOf(other));
      if (otherTokens.length >= NEAR_DUPLICATE_THRESHOLDS.minContentTokens) {
        const otherShingles = shingles(
          otherTokens,
          NEAR_DUPLICATE_THRESHOLDS.shingleSize,
        );
        const score = jaccardSimilarity(candidateShingles, otherShingles);
        if (score >= NEAR_DUPLICATE_THRESHOLDS.contentShingleSimilarity) {
          if (score > best.score) {
            best = {
              status: 'SUSPECTED',
              of_processed_item_id: other.id,
              score: round(score),
              method: 'CONTENT_SHINGLE',
              version: NEAR_DUPLICATE_VERSION,
            };
          }
        }
      }
    }

    // 4. Titre quasi identique + contenu proche (titre reformulé à la marge).
    if (titleUsable) {
      const otherTitleTokens = duplicateTokens(other.title);
      if (otherTitleTokens.length >= NEAR_DUPLICATE_THRESHOLDS.minTitleTokens) {
        const titleScore = jaccardSimilarity(
          candidateTitleSet,
          new Set(otherTitleTokens),
        );
        if (titleScore >= NEAR_DUPLICATE_THRESHOLDS.titleSimilarity) {
          const otherTokens = new Set(duplicateTokens(contentOf(other)));
          const contentScore = jaccardSimilarity(candidateTokenSet, otherTokens);
          if (contentScore >= NEAR_DUPLICATE_THRESHOLDS.titleContentSimilarity) {
            const combined =
              0.6 * titleScore + 0.4 * contentScore;
            if (combined >= NEAR_DUPLICATE_THRESHOLDS.combinedSimilarity) {
              if (combined > best.score) {
                best = {
                  status: 'SUSPECTED',
                  of_processed_item_id: other.id,
                  score: round(combined),
                  method: 'TITLE_CONTENT',
                  version: NEAR_DUPLICATE_VERSION,
                };
              }
            }
          }
        }
      }
    }
  }

  return best;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
