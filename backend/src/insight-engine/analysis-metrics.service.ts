import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { craapGlobalScore, CRAAP_MAX, CRAAP_MIN } from '../common/craap-weight';
import { TrendDetectionService } from './trend-detection.service';

const DIMENSIONS = [
  'currency',
  'relevance',
  'authority',
  'accuracy',
  'purpose',
] as const;
const MAX_TOPICS_TESTED = 5;

/** Lecture seule. N'annonce que ce qui a réellement été calculé. */
@Injectable()
export class AnalysisMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly trends: TrendDetectionService,
  ) {}

  async craapSummary(projectId: string) {
    const rows = await this.prisma.craapEvaluation.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
    });
    const latest = new Map<string, any>();
    for (const row of rows)
      if (!latest.has(row.processed_item_id))
        latest.set(row.processed_item_id, row);
    const documents = [...latest.values()].map((row) => ({
      processedItemId: row.processed_item_id,
      score: craapGlobalScore(row),
      dimensions: DIMENSIONS.map((key) => ({
        key,
        status: row[`${key}_status`],
        score: row[`${key}_score`],
        rationale: row[`${key}_rationale`],
      })),
    }));
    const scores = documents
      .map((d) => d.score)
      .filter((s): s is number => s !== null);
    return {
      max: CRAAP_MAX,
      min: CRAAP_MIN,
      evaluated: documents.length,
      // Moins de 3 critères connus : pas de note globale.
      notScored: documents.length - scores.length,
      belowThreshold: scores.filter((s) => s < CRAAP_MIN).length,
      mean: scores.length
        ? scores.reduce((a, b) => a + b, 0) / scores.length
        : null,
      documents,
    };
  }

  async methods(projectId: string) {
    const signals = await this.prisma.weakSignal.findMany({
      where: { project_id: projectId, stale_since: null },
      orderBy: { score: 'desc' },
    });
    const topics = signals
      .filter((s) => s.entity_type === 'TOPIC')
      .slice(0, MAX_TOPICS_TESTED);
    const series = [];
    for (const topic of topics) {
      const result = await this.trends.getStatisticalAnalysis(
        projectId,
        topic.entity_name,
        180,
        'TOPIC',
      );
      series.push({
        topic: topic.entity_name,
        weeks: result.points.length,
        trend: result.trend,
        changePoints: result.changePoints,
        points: result.points.map((p) => ({ date: p.date, value: p.value })),
      });
    }
    const craap = await this.craapSummary(projectId);
    return {
      signals: signals.length,
      series,
      craap: {
        evaluated: craap.evaluated,
        mean: craap.mean,
        belowThreshold: craap.belowThreshold,
        max: craap.max,
        min: craap.min,
      },
    };
  }
}
