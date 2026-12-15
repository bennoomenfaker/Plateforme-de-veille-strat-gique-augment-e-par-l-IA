import {
  PUBLISHED_DATE_VERSION,
  normalizePublishedDate,
  publishedDateMetadata,
} from '../published-date';
import { extractPublishedDate } from '../connectors/html-extract';

describe('Lot 3 — normalisation des dates de publication', () => {
  it('conserve une date ISO valide en UTC', () => {
    const result = normalizePublishedDate('2026-03-10T12:30:00+01:00');
    expect(result.reason).toBe('ok');
    expect(result.value?.toISOString()).toBe('2026-03-10T11:30:00.000Z');
    expect(result.raw).toBe('2026-03-10T12:30:00+01:00');
    expect(result.version).toBe(PUBLISHED_DATE_VERSION);
  });

  it('retourne null sans inventer de date si la valeur est absente', () => {
    const result = normalizePublishedDate(undefined);
    expect(result.value).toBeNull();
    expect(result.raw).toBeNull();
    expect(result.reason).toBe('missing');
  });

  it('retourne null et conserve la valeur brute si la date est invalide', () => {
    const result = normalizePublishedDate('pas-une-date');
    expect(result.value).toBeNull();
    expect(result.raw).toBe('pas-une-date');
    expect(result.reason).toBe('invalid');
    expect(publishedDateMetadata(result)).toEqual({
      raw: 'pas-une-date',
      status: 'invalid',
      version: PUBLISHED_DATE_VERSION,
    });
  });

  it('extrait une date réelle depuis le HTML et signale une date invalide', () => {
    const valid = extractPublishedDate(
      '<html><head><meta property="article:published_time" content="2026-02-01T08:00:00Z"></head></html>',
    );
    expect(valid.value?.toISOString()).toBe('2026-02-01T08:00:00.000Z');

    const invalid = extractPublishedDate(
      '<html><head><meta property="article:published_time" content="n/a"></head></html>',
    );
    expect(invalid.value).toBeNull();
    expect(invalid.raw).toBe('n/a');
    expect(invalid.reason).toBe('invalid');

    const missing = extractPublishedDate('<html><body>Aucune date</body></html>');
    expect(missing.value).toBeNull();
    expect(missing.reason).toBe('missing');
  });
});
