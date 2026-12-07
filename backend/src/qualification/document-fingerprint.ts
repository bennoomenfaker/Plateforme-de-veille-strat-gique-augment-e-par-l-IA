/**
 * Empreinte documentaire stable (D6, plan P3.3 §9.3).
 *
 * Porte sur le contenu documentaire stable. Les métadonnées instables
 * (`processedItemId`, `processed_at`, `word_count`, `char_count`, `raw_item_id`)
 * sont explicitement exclues : elles ne doivent pas provoquer de requalification.
 */
import { canonicalizeUrl, normalizeForMatch } from '../common/text-normalize';
import { sha256Canonical } from './config-canonicalizer';
import { QualificationDocument } from './qualification.types';

function toIsoUtc(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function buildDocumentFingerprintPayload(
  document: QualificationDocument,
): Record<string, unknown> {
  const content = document.contentClean || document.contentExcerpt || '';
  return {
    title: normalizeForMatch(document.title),
    content: normalizeForMatch(content),
    language: normalizeForMatch(document.language) || 'und',
    published_at: toIsoUtc(document.publishedAt),
    article_url: canonicalizeUrl(document.articleUrl),
    source_type: document.sourceType ?? null,
    source_name: document.sourceName ?? null,
  };
}

export function computeDocumentFingerprint(document: QualificationDocument): string {
  return sha256Canonical(buildDocumentFingerprintPayload(document));
}
