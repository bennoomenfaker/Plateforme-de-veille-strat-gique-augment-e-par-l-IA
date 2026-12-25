/**
 * Classification multi-niveaux des doublons et occurrences (logique pure).
 *
 * Réutilise intégralement `near-duplicate.ts` et `canonicalizeCollectionUrl`.
 * Ne supprime JAMAIS une occurrence : chaque source et chaque URL restent
 * traçables pour évaluer l'indépendance réelle des sources.
 */
import {
  canonicalizeCollectionUrl,
  sha256Hex,
} from '../collection-engine/filters/advanced-query';
import {
  NEAR_DUPLICATE_THRESHOLDS,
  duplicateTokens,
  jaccardSimilarity,
  normalizeDuplicateText,
} from './near-duplicate';

export type OccurrenceRelationKind =
  | 'UNIQUE'
  | 'EXACT_SHA256'
  | 'CANONICAL_URL'
  | 'EXACT_CONTENT'
  | 'SYNDICATION_REPUBLICATION'
  | 'NEAR_DUPLICATE';

export interface OccurrenceDocument {
  id: string;
  rawHash?: string | null;
  title?: string | null;
  contentClean?: string | null;
  contentExcerpt?: string | null;
  articleUrl?: string | null;
  sourceUrl?: string | null;
  sourceName?: string | null;
  publishedAt?: Date | string | null;
}

export interface OccurrenceRelation {
  kind: OccurrenceRelationKind;
  of_processed_item_id: string | null;
  original_source_name: string | null;
  original_canonical_url: string | null;
  /** Vrai si cette occurrence provient d'une source distincte non redondante. */
  independent_source: boolean;
  score: number;
  reason: string;
  canonical_url: string | null;
  content_sha256: string | null;
}

function sourceKey(doc: OccurrenceDocument): string {
  return (doc.sourceName || '').trim().toLowerCase();
}

function textOf(doc: OccurrenceDocument): string {
  return doc.contentClean || doc.contentExcerpt || '';
}

export function classifyOccurrenceRelation(
  candidate: OccurrenceDocument,
  existing: OccurrenceDocument[],
): OccurrenceRelation {
  const candidateCanonical = canonicalizeCollectionUrl(
    candidate.articleUrl || candidate.sourceUrl,
  );
  const candidateText = textOf(candidate);
  const candidateNormContent = normalizeDuplicateText(candidateText);
  const candidateContentSha = candidateNormContent ? sha256Hex(candidateText) : null;
  const candidateNormTitle = normalizeDuplicateText(candidate.title);
  const candidateTokens = new Set(duplicateTokens(candidateText));
  const candidateSource = sourceKey(candidate);

  const uniqueResult: OccurrenceRelation = {
    kind: 'UNIQUE',
    of_processed_item_id: null,
    original_source_name: null,
    original_canonical_url: null,
    independent_source: true,
    score: 0,
    reason: 'Aucun doublon ni republication détecté dans le projet.',
    canonical_url: candidateCanonical,
    content_sha256: candidateContentSha,
  };

  let bestNear: OccurrenceRelation | null = null;

  for (const other of existing) {
    if (!other || other.id === candidate.id) continue;

    const otherCanonical = canonicalizeCollectionUrl(
      other.articleUrl || other.sourceUrl,
    );
    const otherText = textOf(other);
    const otherNormContent = normalizeDuplicateText(otherText);
    const otherContentSha = otherNormContent ? sha256Hex(otherText) : null;
    const otherNormTitle = normalizeDuplicateText(other.title);
    const otherSource = sourceKey(other);
    const sameSource = Boolean(candidateSource && otherSource && candidateSource === otherSource);

    // 1. Hash exact identique (SHA-256)
    if (candidate.rawHash && other.rawHash && candidate.rawHash === other.rawHash) {
      return {
        kind: 'EXACT_SHA256',
        of_processed_item_id: other.id,
        original_source_name: other.sourceName ?? null,
        original_canonical_url: otherCanonical,
        independent_source: false,
        score: 1,
        reason: 'Empreinte SHA-256 exacte identique (occurrence conservée pour traçabilité).',
        canonical_url: candidateCanonical,
        content_sha256: candidateContentSha,
      };
    }

    // 2. Même URL canonique (paramètres de tracking ignorés)
    if (candidateCanonical && otherCanonical && candidateCanonical === otherCanonical) {
      return {
        kind: 'CANONICAL_URL',
        of_processed_item_id: other.id,
        original_source_name: other.sourceName ?? null,
        original_canonical_url: otherCanonical,
        independent_source: false,
        score: 1,
        reason: `Même URL canonique (${candidateCanonical}) — occurrence conservée.`,
        canonical_url: candidateCanonical,
        content_sha256: candidateContentSha,
      };
    }

    // 3. Contenu normalisé strictement identique
    if (
      candidateContentSha &&
      otherContentSha &&
      candidateNormContent.length >= NEAR_DUPLICATE_THRESHOLDS.minContentChars &&
      candidateContentSha === otherContentSha
    ) {
      return {
        kind: sameSource ? 'EXACT_CONTENT' : 'SYNDICATION_REPUBLICATION',
        of_processed_item_id: other.id,
        original_source_name: other.sourceName ?? null,
        original_canonical_url: otherCanonical,
        independent_source: false,
        score: 1,
        reason: sameSource
          ? 'Contenu normalisé strictement identique provenant de la même source.'
          : `Republication / syndication détectée (même contenu repris depuis ${other.sourceName || 'une autre source'}) : ne compte pas comme source indépendante.`,
        canonical_url: candidateCanonical,
        content_sha256: candidateContentSha,
      };
    }

    // 4. Similarité lexicale (quasi-doublon ou syndication légèrement éditée)
    if (candidateTokens.size >= 15 && otherNormContent.length >= NEAR_DUPLICATE_THRESHOLDS.minContentChars) {
      const otherTokens = new Set(duplicateTokens(otherText));
      const sim = jaccardSimilarity(candidateTokens, otherTokens);
      const exactTitle =
        Boolean(candidateNormTitle && otherNormTitle) &&
        candidateNormTitle.length >= NEAR_DUPLICATE_THRESHOLDS.minTitleChars &&
        candidateNormTitle === otherNormTitle;

      const isSyndication = !sameSource && ((exactTitle && sim >= 0.45) || sim >= 0.78);
      const isNear = sim >= 0.72 || (exactTitle && sim >= 0.45);

      if (isNear && (!bestNear || sim > bestNear.score)) {
        bestNear = {
          kind: isSyndication ? 'SYNDICATION_REPUBLICATION' : 'NEAR_DUPLICATE',
          of_processed_item_id: other.id,
          original_source_name: other.sourceName ?? null,
          original_canonical_url: otherCanonical,
          independent_source: !isSyndication,
          score: Math.round(sim * 1000) / 1000,
          reason: isSyndication
            ? `Republication/syndication probable (${Math.round(sim * 100)}% de recouvrement avec ${other.sourceName || 'autre source'}).`
            : `Quasi-doublon détecté (${Math.round(sim * 100)}% de similarité lexicale).`,
          canonical_url: candidateCanonical,
          content_sha256: candidateContentSha,
        };
      }
    }
  }

  return bestNear ?? uniqueResult;
}
