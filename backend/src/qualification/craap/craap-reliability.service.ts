import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

const DIMENSIONS = ['currency', 'relevance', 'authority', 'accuracy', 'purpose'] as const;
type Dimension = (typeof DIMENSIONS)[number];

/** Kappa ordinal pondéré linéairement, adapté aux notes CRAAP 0, 1, 2. */
export function weightedCohenKappa(a: number[], b: number[], categories = [0, 1, 2]): number | null {
  if (a.length !== b.length || a.length < 2) return null;
  const min = Math.min(...categories), max = Math.max(...categories), span = max - min;
  if (span <= 0) return null;
  const weight = (left: number, right: number) => 1 - Math.abs(left - right) / span;
  const observed = a.reduce((sum, value, index) => sum + weight(value, b[index]), 0) / a.length;
  const expected = categories.reduce((sum, left) => sum + categories.reduce((inner, right) => {
    const marginalA = a.filter((value) => value === left).length / a.length;
    const marginalB = b.filter((value) => value === right).length / b.length;
    return inner + marginalA * marginalB * weight(left, right);
  }, 0), 0);
  return expected >= 1 ? 1 : (observed - expected) / (1 - expected);
}

export function brierScore(predicted: number, outcome: boolean): number {
  return (Math.max(0, Math.min(1, predicted)) - Number(outcome)) ** 2;
}

const HALF_LIFE: Record<string, number> = { TECHNOLOGICAL: 180, REGULATORY_LEGAL: 730, ECONOMIC: 365, MARKET: 365, GENERAL: 365 };
const halfLifeFor = (type: string) => HALF_LIFE[type] ?? HALF_LIFE.GENERAL;
const retention = (days: number, halfLife: number) => Math.exp(-Math.max(0, days) * Math.LN2 / halfLife);

@Injectable()
export class CraapReliabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async report(projectId: string) {
    const evaluations = await this.prisma.craapEvaluation.findMany({
      where: { project_id: projectId },
      orderBy: [{ processed_item_id: 'asc' }, { created_at: 'asc' }],
      select: {
        id: true, processed_item_id: true, created_by_user_id: true, origin: true,
        currency_status: true, currency_score: true, relevance_status: true, relevance_score: true,
        authority_status: true, authority_score: true, accuracy_status: true, accuracy_score: true,
        purpose_status: true, purpose_score: true, reviews: { orderBy: { created_at: 'desc' }, take: 1, select: { action: true } },
      },
    });
    const byDocument = new Map<string, typeof evaluations>();
    for (const row of evaluations.filter((item) => item.origin === 'HUMAN_CORRECTION' && item.created_by_user_id)) {
      byDocument.set(row.processed_item_id, [...(byDocument.get(row.processed_item_id) ?? []), row]);
    }
    const paired = [...byDocument.values()].flatMap((rows) => {
      const byJudge = new Map<string, (typeof rows)[number]>();
      for (const row of rows) if (row.created_by_user_id) byJudge.set(row.created_by_user_id, row);
      const judges = [...byJudge.values()];
      return judges.length >= 2 ? [{ a: judges[0], b: judges[1] }] : [];
    });
    const dimensionKappa = Object.fromEntries(DIMENSIONS.map((dimension) => {
      const pairs = paired.flatMap(({ a, b }) => {
        const statusA = a[`${dimension}_status` as `${Dimension}_status`];
        const statusB = b[`${dimension}_status` as `${Dimension}_status`];
        const scoreA = a[`${dimension}_score` as `${Dimension}_score`];
        const scoreB = b[`${dimension}_score` as `${Dimension}_score`];
        return statusA === 'KNOWN' && statusB === 'KNOWN' && scoreA !== null && scoreB !== null ? [{ a: scoreA, b: scoreB }] : [];
      });
      return [dimension, { kappa: weightedCohenKappa(pairs.map((pair) => pair.a), pairs.map((pair) => pair.b)), pairedDocuments: pairs.length }];
    })) as Record<Dimension, { kappa: number | null; pairedDocuments: number }>;
    const allPairs = Object.values(dimensionKappa).filter((dimension) => dimension.kappa !== null);

    const outcomes = evaluations.flatMap((row) => {
      const review = row.reviews[0]?.action;
      if (review !== 'VALIDATED' && review !== 'REJECTED') return [];
      const scores = DIMENSIONS.flatMap((dimension) => {
        const status = row[`${dimension}_status` as `${Dimension}_status`];
        const score = row[`${dimension}_score` as `${Dimension}_score`];
        return status === 'KNOWN' && score !== null ? [score] : [];
      });
      if (!scores.length) return [];
      return [{ predicted: scores.reduce((sum, score) => sum + score, 0) / scores.length / 2, outcome: review === 'VALIDATED' }];
    });
    const brier = outcomes.length ? outcomes.reduce((sum, row) => sum + brierScore(row.predicted, row.outcome), 0) / outcomes.length : null;
    const calibration = Array.from({ length: 5 }, (_, index) => {
      const low = index / 5, high = (index + 1) / 5;
      const bucket = outcomes.filter((row) => row.predicted >= low && (row.predicted < high || index === 4));
      return { range: `${Math.round(low * 100)}–${Math.round(high * 100)} %`, predictedMean: bucket.length ? bucket.reduce((sum, row) => sum + row.predicted, 0) / bucket.length : null, observedAcceptance: bucket.length ? bucket.filter((row) => row.outcome).length / bucket.length : null, count: bucket.length };
    });
    const curves = Object.entries(HALF_LIFE).map(([type, halfLifeDays]) => ({ type, halfLifeDays, points: [0, 30, 90, 180, 365, 730].map((days) => ({ days, residual: retention(days, halfLifeDays) })) }));
    return {
      interRater: { dimensions: dimensionKappa, meanKappa: allPairs.length ? allPairs.reduce((sum, item) => sum + item.kappa!, 0) / allPairs.length : null, pairedDocuments: paired.length },
      brier: { score: brier, samples: outcomes.length, calibration },
      decayCurves: curves,
      methodology: 'Kappa calculé uniquement sur documents notés par au moins deux comptes humains distincts. Brier prédit l’acceptation de la revue humaine à partir du score CRAAP moyen normalisé; il ne mesure pas la vérité factuelle. Les demi-vies sont des hypothèses configurables à valider sur données métier.',
    };
  }
}
