/**
 * Lot 3 — normalisation des dates de publication.
 *
 * Règle : une date réelle est conservée en UTC ; une date absente ou invalide
 * devient `null` (jamais la date de collecte). La valeur brute est conservée
 * pour la traçabilité dans `metadata.published_date`.
 */
export const PUBLISHED_DATE_VERSION = 'lot3-v1';

export type PublishedDateReason = 'ok' | 'missing' | 'invalid';

export interface NormalizedPublishedDate {
  value: Date | null;
  raw: string | null;
  reason: PublishedDateReason;
  version: typeof PUBLISHED_DATE_VERSION;
}

export function normalizePublishedDate(input: unknown): NormalizedPublishedDate {
  if (input === null || input === undefined || input === '') {
    return {
      value: null,
      raw: null,
      reason: 'missing',
      version: PUBLISHED_DATE_VERSION,
    };
  }

  let raw: string;
  let date: Date;
  if (input instanceof Date) {
    raw = input.toISOString();
    date = new Date(input.getTime());
  } else if (typeof input === 'number') {
    raw = String(input);
    date = new Date(input);
  } else if (typeof input === 'string') {
    raw = input.trim();
    if (!raw) {
      return {
        value: null,
        raw: null,
        reason: 'missing',
        version: PUBLISHED_DATE_VERSION,
      };
    }
    date = new Date(raw);
  } else {
    return {
      value: null,
      raw: String(input),
      reason: 'invalid',
      version: PUBLISHED_DATE_VERSION,
    };
  }

  if (!Number.isFinite(date.getTime())) {
    return {
      value: null,
      raw,
      reason: 'invalid',
      version: PUBLISHED_DATE_VERSION,
    };
  }

  // Une Date JS est toujours exprimée en UTC pour les comparaisons/sérialisation.
  return {
    value: new Date(date.toISOString()),
    raw,
    reason: 'ok',
    version: PUBLISHED_DATE_VERSION,
  };
}

/** Métadonnée compacte et sans secret pour `RawItem.metadata`. */
export function publishedDateMetadata(
  normalized: NormalizedPublishedDate,
): Record<string, unknown> {
  return {
    raw: normalized.raw,
    status: normalized.reason,
    version: normalized.version,
  };
}

/** Reconstruit la normalisation depuis un item de collecte ou un `RawItem`. */
export function normalizeItemPublishedDate(item: {
  publishedAt?: unknown;
  publishedAtRaw?: unknown;
}): NormalizedPublishedDate {
  if (item.publishedAtRaw !== undefined && item.publishedAtRaw !== null) {
    return normalizePublishedDate(item.publishedAtRaw);
  }
  return normalizePublishedDate(item.publishedAt);
}
