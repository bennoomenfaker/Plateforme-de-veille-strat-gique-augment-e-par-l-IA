import { BadRequestException } from '@nestjs/common';
import { ReviewQueueQuery } from './qualification-review.service';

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

export function parseReviewQueueQuery(
  query: Record<string, unknown>,
): ReviewQueueQuery {
  return {
    search:
      typeof query.search === 'string' && query.search.trim()
        ? query.search.trim().slice(0, 200)
        : undefined,
    page: boundedInt(query.page, 1, 1, Number.MAX_SAFE_INTEGER),
    limit: boundedInt(query.limit, 20, 1, 100),
  };
}

export function parseReviewDecisionBody(body: unknown): {
  comment?: string | null;
} {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Corps de requête invalide');
  }
  const raw = body as Record<string, unknown>;
  if (raw.comment !== undefined && raw.comment !== null && typeof raw.comment !== 'string') {
    throw new BadRequestException('Le commentaire doit être une chaîne.');
  }
  return { comment: raw.comment as string | null | undefined };
}
