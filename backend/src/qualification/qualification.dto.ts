/**
 * Validation des entrées HTTP de qualification (T-5.7).
 *
 * Pas de classe DTO : les query params sont convertis et bornés explicitement
 * (page ≥ 1, 1 ≤ limit ≤ 100, énumérations strictes). Une valeur inconnue est
 * rejetée en 400, jamais silencieusement ignorée.
 */
import { BadRequestException } from '@nestjs/common';
import {
  QualificationListQuery,
  QualificationRunOptions,
} from './qualification.service';

export const DECISION_VALUES = ['KEEP', 'REVIEW', 'EXCLUDE'] as const;
export const GEO_DECISION_VALUES = [
  'DIRECT',
  'INDIRECT',
  'OUT_OF_SCOPE',
  'UNKNOWN',
] as const;

function enumValue<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  field: string,
): T | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const value = String(raw).toUpperCase();
  if (!allowed.includes(value as T)) {
    throw new BadRequestException(
      `${field} invalide : attendu ${allowed.join(' | ')}`,
    );
  }
  return value as T;
}

function boundedInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new BadRequestException('Paramètre numérique invalide');
  }
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

export function parseListQuery(
  query: Record<string, unknown>,
): QualificationListQuery {
  return {
    decision: enumValue(query.decision, DECISION_VALUES, 'decision'),
    geo_decision: enumValue(
      query.geo_decision,
      GEO_DECISION_VALUES,
      'geo_decision',
    ),
    search:
      typeof query.search === 'string' && query.search.trim()
        ? query.search.trim().slice(0, 200)
        : undefined,
    page: boundedInt(query.page, 1, 1, Number.MAX_SAFE_INTEGER),
    limit: boundedInt(query.limit, 20, 1, 100),
  };
}

export function parseRunOptions(
  body: Record<string, unknown> | undefined,
): QualificationRunOptions {
  const onlyStaleRaw = body?.onlyStale ?? body?.only_stale;
  const onlyStale =
    onlyStaleRaw === undefined
      ? true
      : typeof onlyStaleRaw === 'boolean'
        ? onlyStaleRaw
        : String(onlyStaleRaw).toLowerCase() === 'true';

  return {
    limit: boundedInt(body?.limit, 50, 1, 100),
    onlyStale,
  };
}
