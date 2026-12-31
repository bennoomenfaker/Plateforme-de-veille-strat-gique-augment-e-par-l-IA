import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  analyzeMonotonicTrend,
  detectCusumChanges,
} from './time-series-analysis';
import { weeklyShareSeries } from './weekly-series';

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
  /** Domaines éditeurs distincts parmi les documents qui portent ce sujet. */
  distinctSourceDomainCount: number;
  /** Part des mentions ayant une URL source exploitable pour compter les domaines. */
  sourceDomainCoverage: number;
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
    const corpus = await this.prisma.processedItem.findMany({
      where: {
        project_id: projectId,
        processing_status: 'DONE',
        OR: [{ published_at: { gte: previousStart } }, { processed_at: { gte: previousStart } }],
      },
      select: {
        id: true,
        source_name: true,
        source_url: true,
        article_url: true,
        published_at: true,
        processed_at: true,
      },
    });
    const enrichedItems = corpus.length
      ? await this.prisma.enrichedItem.findMany({
          where: { project_id: projectId, processed_item_id: { in: corpus.map((item) => item.id) } },
        })
      : [];
    const corpusById = new Map(corpus.map((item) => [item.id, item]));
    const documentDate = (item: (typeof corpus)[number]) =>
      item.published_at && item.published_at.getTime() <= now.getTime()
        ? item.published_at
        : item.processed_at;
    const currentDocuments = corpus.filter((item) => tsInRange(documentDate(item), currentStart, now));
    const previousDocuments = corpus.filter((item) =>
      tsInHalfOpenRange(documentDate(item), previousStart, currentStart),
    );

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
      const processed = corpusById.get(item.processed_item_id);
      if (!processed) continue;
      const date = documentDate(processed);
      const isCurrent = tsInRange(date, currentStart, now);
      const isPrevious = tsInHalfOpenRange(date, previousStart, currentStart);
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

    const currentCorpusVolume = new Set(currentDocuments.map((item) => item.id)).size;
    const previousCorpusVolume = new Set(previousDocuments.map((item) => item.id)).size;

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
      const independentDomains = new Set<string>();
      let documentsWithKnownDomain = 0;
      for (const pid of data.currentProcessedIds) {
        const source = corpusById.get(pid);
        if (source?.source_name) sourceNames.add(source.source_name);
        const domain = sourceDomain(source?.article_url) ?? sourceDomain(source?.source_url);
        if (domain) {
          independentDomains.add(domain);
          documentsWithKnownDomain++;
        }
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
        distinctSourceDomainCount: independentDomains.size,
        sourceDomainCoverage: data.currentProcessedIds.size
          ? documentsWithKnownDomain / data.currentProcessedIds.size
          : 0,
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
    // Les TrendPoint sont des cumuls glissants de 30 jours qui se chevauchent :
    // les tester produit de fausses tendances. La série est donc reconstruite
    // à partir des documents, par semaines disjointes.
    // Le dénominateur inclut tout le corpus traité (DONE), y compris les
    // documents qui n'ont pas encore reçu d'enrichissement IA.
    const corpus = await this.prisma.processedItem.findMany({
      where: {
        project_id: projectId,
        processing_status: 'DONE',
        OR: [
          { published_at: { gte: start } },
          { processed_at: { gte: start } },
        ],
      },
      select: { id: true, published_at: true, processed_at: true },
    });
    const enriched = corpus.length
      ? await this.prisma.enrichedItem.findMany({
          where: {
            project_id: projectId,
            processed_item_id: { in: corpus.map((item) => item.id) },
          },
          select: { processed_item_id: true, topics: true, entities: true },
        })
      : [];
    const enrichedByProcessedId = new Map(enriched.map((item) => [item.processed_item_id, item]));
    const now = new Date();
    const canonical = (value: string) => value.trim().replace(/\s+/g, ' ').normalize('NFKC').toLocaleLowerCase();
    const target = canonical(entityName);
    const contains = (list: unknown) =>
      Array.isArray(list) && list.some((value) => typeof value === 'string' && canonical(value) === target);
    const series = weeklyShareSeries(
      corpus.map((item) => {
        const enrichedItem = enrichedByProcessedId.get(item.id);
        const date = item.published_at;
        return {
          id: item.id,
          // Publication connue passée = date de référence; sinon date de
          // traitement. Le repli ne dépend pas de l'existence d'un enrichissement.
          date: date && date.getTime() <= now.getTime() ? date : item.processed_at,
          matches:
            !!enrichedItem &&
            ((entityType !== 'ENTITY' && contains(enrichedItem.topics)) ||
              (entityType !== 'TOPIC' && contains(enrichedItem.entities))),
        };
      }),
      now,
      boundedDays,
    );
    return {
      entityName,
      entityType: entityType ?? null,
      periodDays: boundedDays,
      seriesSemantics:
        'Complete UTC calendar weeks; matching DONE documents / all DONE documents. The current week and under-sized weeks are omitted, not zero-filled.',
      normalization: { metric: 'matching DONE documents / all DONE documents in the UTC calendar week', legacyFallback: false },
      points: series,
      trend: analyzeMonotonicTrend(series),
      changePoints: detectCusumChanges(series),
    };
  }
}

function tsInRange(d: Date, start: Date, end: Date): boolean {
  const t = new Date(d).getTime();
  return t >= start.getTime() && t <= end.getTime();
}

/** Période [start, end) pour que deux fenêtres adjacentes ne se recouvrent pas. */
function tsInHalfOpenRange(d: Date, start: Date, end: Date): boolean {
  const t = new Date(d).getTime();
  return t >= start.getTime() && t < end.getTime();
}

function sourceDomain(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

export interface TrendDetectionResult {
  trendingUp: TopicFreq[];
  trendingDown: TopicFreq[];
  emerging: TopicFreq[];
  topGrowing: TopicFreq[];
}
