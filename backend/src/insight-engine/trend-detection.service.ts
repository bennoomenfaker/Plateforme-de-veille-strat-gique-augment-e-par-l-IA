import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  analyzeMonotonicTrend,
  detectCusumChanges,
} from './time-series-analysis';

interface TopicFreq {
  name: string;
  type: 'TOPIC' | 'ENTITY';
  currentFreq: number;
  previousFreq: number;
  currentCorpusVolume: number;
  previousCorpusVolume: number;
  currentShare: number | null;
  previousShare: number | null;
  variation: number;
  /** Variation de part de corpus, utilisée pour le classement quand calculable. */
  normalizedVariationPercent: number | null;
  /** Variation relative en %. null si la période précédente est à zéro :
   * aucun taux n'est calculable et aucun 100 % arbitraire n'est fabriqué.
   * Le sujet est alors porté par isEmerging, pas par un faux pourcentage. */
  variationPercent: number | null;
  sourceCount: number;
  isEmerging: boolean;
}

@Injectable()
export class TrendDetectionService {
  private readonly logger = new Logger(TrendDetectionService.name);
  constructor(private prisma: PrismaService) {}

  async detectTrends(projectId: string): Promise<TrendDetectionResult> {
    const now = new Date();
    const currentStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const previousStart = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
    const previousEnd = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const enrichedItems = await this.prisma.enrichedItem.findMany({
      where: {
        project_id: projectId,
        enriched_at: { gte: previousStart, lte: now },
      },
    });

    const topics = new Map<
      string,
      {
        name: string;
        type: 'TOPIC' | 'ENTITY';
        currentItemIds: Set<string>;
        currentProcessedIds: Set<string>;
        previousItemIds: Set<string>;
      }
    >();

    const track = (
      name: string,
      type: 'TOPIC' | 'ENTITY',
      isCurrent: boolean,
      itemId: string,
      processedId: string,
    ) => {
      const normalized = typeof name === 'string' ? name.trim() : '';
      if (!normalized) return;
      const key = `${type}:${normalized}`;
      let entry = topics.get(key);
      if (!entry) {
        entry = {
          name: normalized,
          type,
          currentItemIds: new Set(),
          currentProcessedIds: new Set(),
          previousItemIds: new Set(),
        };
        topics.set(key, entry);
      }
      if (isCurrent) {
        entry.currentItemIds.add(itemId);
        if (processedId) entry.currentProcessedIds.add(processedId);
      } else {
        entry.previousItemIds.add(itemId);
      }
    };

    for (const item of enrichedItems) {
      const isCurrent = tsInRange(item.enriched_at, currentStart, now);
      const isPrevious = tsInRange(
        item.enriched_at,
        previousStart,
        previousEnd,
      );
      if (!isCurrent && !isPrevious) continue;

      if (Array.isArray(item.topics)) {
        for (const t of item.topics as string[]) {
          track(t, 'TOPIC', isCurrent, item.id, item.processed_item_id);
        }
      }
      if (Array.isArray(item.entities)) {
        for (const e of item.entities as string[]) {
          track(e, 'ENTITY', isCurrent, item.id, item.processed_item_id);
        }
      }
    }

    // Requête unique pour récupérer les sources de tous les items de la période (fin du N+1)
    const allProcessedIds = [
      ...new Set(enrichedItems.map((i) => i.processed_item_id).filter(Boolean)),
    ];
    const processedSources = allProcessedIds.length
      ? await this.prisma.processedItem.findMany({
          where: { id: { in: allProcessedIds } },
          select: { id: true, source_name: true },
        })
      : [];
    const sourceByProcessedId = new Map(
      processedSources.map((p) => [p.id, p.source_name]),
    );

    const currentCorpusVolume = new Set(
      enrichedItems
        .filter((item) => tsInRange(item.enriched_at, currentStart, now))
        .map((item) => item.processed_item_id)
        .filter(Boolean),
    ).size;
    const previousCorpusVolume = new Set(
      enrichedItems
        .filter((item) =>
          tsInRange(item.enriched_at, previousStart, previousEnd),
        )
        .map((item) => item.processed_item_id)
        .filter(Boolean),
    ).size;

    const results: TopicFreq[] = [];
    for (const data of topics.values()) {
      const currentFreq = data.currentItemIds.size;
      const previousFreq = data.previousItemIds.size;
      if (currentFreq === 0 && previousFreq === 0) continue;

      const currentShare =
        currentCorpusVolume > 0 ? currentFreq / currentCorpusVolume : null;
      const previousShare =
        previousCorpusVolume > 0 ? previousFreq / previousCorpusVolume : null;
      const normalizedVariationPercent =
        previousShare !== null && previousShare > 0 && currentShare !== null
          ? Math.round(
              ((currentShare - previousShare) / previousShare) * 10000,
            ) / 100
          : null;
      const variation = currentFreq - previousFreq;
      const variationPercent =
        previousFreq > 0
          ? Math.round((variation / previousFreq) * 10000) / 100
          : null;
      const sourceNames = new Set<string>();
      for (const pid of data.currentProcessedIds) {
        const s = sourceByProcessedId.get(pid);
        if (s) sourceNames.add(s);
      }
      const sourceCount = sourceNames.size;
      const isEmerging = previousFreq === 0 && currentFreq > 0;

      results.push({
        name: data.name,
        type: data.type,
        currentFreq,
        previousFreq,
        currentCorpusVolume,
        previousCorpusVolume,
        currentShare,
        previousShare,
        variation,
        normalizedVariationPercent,
        variationPercent,
        sourceCount,
        isEmerging,
      });
    }

    const withVariation = results.filter(
      (t): t is TopicFreq & { variationPercent: number } =>
        t.variationPercent !== null,
    );
    const comparisonVariation = (t: TopicFreq) =>
      t.normalizedVariationPercent ?? t.variationPercent ?? 0;
    const sorted = [...withVariation].sort(
      (a, b) => comparisonVariation(b) - comparisonVariation(a),
    );

    await this.saveTrendPoints(projectId, results);

    return {
      trendingUp: sorted
        .filter((t) => comparisonVariation(t) > 20)
        .slice(0, 10),
      trendingDown: sorted
        .filter((t) => comparisonVariation(t) < -20)
        .sort((a, b) => comparisonVariation(a) - comparisonVariation(b))
        .slice(0, 10),
      // Les émergents ont une variation null par construction (référence à
      // zéro) : ils doivent venir de tous les résultats, pas de la liste
      // filtrée des seuls sujets avec variation calculable.
      emerging: results
        .filter((t) => t.isEmerging)
        .sort((a, b) => b.currentFreq - a.currentFreq)
        .slice(0, 10),
      topGrowing: [...sorted]
        .sort((a, b) => comparisonVariation(b) - comparisonVariation(a))
        .filter((t) => t.currentFreq >= 2)
        .slice(0, 5),
    };
  }

  private async saveTrendPoints(projectId: string, topics: TopicFreq[]) {
    if (topics.length === 0) return;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Dédoublonnage sur entity_name car la contrainte unique DB est (project_id, entity_name, date)
    const byName = new Map<string, TopicFreq>();
    for (const t of topics) {
      const prev = byName.get(t.name);
      if (!prev || t.currentFreq >= prev.currentFreq) {
        byName.set(t.name, t);
      }
    }

    const upserts = [...byName.values()].map((t) =>
      this.prisma.trendPoint.upsert({
        where: {
          project_id_entity_name_date: {
            project_id: projectId,
            entity_name: t.name,
            date: today,
          },
        },
        update: {
          frequency: t.currentFreq,
          source_count: t.sourceCount,
          corpus_volume: t.currentCorpusVolume,
          normalized_frequency: t.currentShare,
        },
        create: {
          project_id: projectId,
          entity_name: t.name,
          entity_type: t.type,
          date: today,
          frequency: t.currentFreq,
          source_count: t.sourceCount,
          corpus_volume: t.currentCorpusVolume,
          normalized_frequency: t.currentShare,
        },
      }),
    );
    await this.prisma.$transaction(upserts);
  }

  async getTrendHistory(projectId: string, days = 90) {
    const start = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    return this.prisma.trendPoint.findMany({
      where: { project_id: projectId, date: { gte: start } },
      orderBy: { date: 'asc' },
    });
  }

  async getStatisticalAnalysis(
    projectId: string,
    entityName: string,
    days = 180,
    entityType?: 'TOPIC' | 'ENTITY',
  ) {
    const boundedDays = Math.max(
      1,
      Math.min(365, Number.isFinite(days) ? Math.floor(days) : 180),
    );
    const start = new Date(Date.now() - boundedDays * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.trendPoint.findMany({
      where: {
        project_id: projectId,
        entity_name: entityName,
        ...(entityType ? { entity_type: entityType } : {}),
        date: { gte: start },
      },
      select: {
        date: true,
        frequency: true,
        normalized_frequency: true,
        corpus_volume: true,
        entity_name: true,
        entity_type: true,
      },
      orderBy: { date: 'asc' },
    });
    const series = rows.map((row) => ({
      date: row.date,
      // Repli rétrocompatible sur frequency pour les snapshots historiques.
      value: row.normalized_frequency ?? row.frequency,
    }));
    return {
      entityName,
      entityType: entityType ?? rows[0]?.entity_type ?? null,
      periodDays: boundedDays,
      seriesSemantics:
        'Normalized corpus share when available; legacy raw frequency otherwise. Observed TrendPoint snapshots are not necessarily one observation per calendar day.',
      normalization: {
        metric: 'frequency / corpus_volume',
        legacyFallback: true,
        snapshotsWithCorpusVolume: rows.filter(
          (row) => row.corpus_volume !== null,
        ).length,
      },
      trend: analyzeMonotonicTrend(series),
      changePoints: detectCusumChanges(series),
    };
  }
}

function tsInRange(d: Date, start: Date, end: Date): boolean {
  const t = new Date(d).getTime();
  return t >= start.getTime() && t <= end.getTime();
}

export interface TrendDetectionResult {
  trendingUp: TopicFreq[];
  trendingDown: TopicFreq[];
  emerging: TopicFreq[];
  topGrowing: TopicFreq[];
}
