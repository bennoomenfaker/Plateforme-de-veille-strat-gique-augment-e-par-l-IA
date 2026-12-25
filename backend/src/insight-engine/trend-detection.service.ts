import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

interface TopicFreq {
  name: string;
  type: 'TOPIC' | 'ENTITY';
  currentFreq: number;
  previousFreq: number;
  variation: number;
  variationPercent: number;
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
      where: { project_id: projectId, enriched_at: { gte: previousStart, lte: now } },
    });

    const allProcessedIds = [
      ...new Set(enrichedItems.map((i) => i.processed_item_id).filter(Boolean)),
    ];
    const processedItems = allProcessedIds.length
      ? await this.prisma.processedItem.findMany({
          where: { project_id: projectId, id: { in: allProcessedIds } },
          select: { id: true, source_name: true },
        })
      : [];
    const sourceByProcessedId = new Map(
      processedItems.map((p) => [p.id, p.source_name]),
    );

    const accum = new Map<
      string,
      {
        name: string;
        type: 'TOPIC' | 'ENTITY';
        currentFreq: number;
        previousFreq: number;
        sources: Set<string>;
      }
    >();

    for (const item of enrichedItems) {
      const ts = new Date(item.enriched_at).getTime();
      const isCurrent = ts >= currentStart.getTime() && ts <= now.getTime();
      const isPrevious =
        ts >= previousStart.getTime() && ts < currentStart.getTime();
      if (!isCurrent && !isPrevious) continue;

      const src = sourceByProcessedId.get(item.processed_item_id);
      const record = (name: string, type: 'TOPIC' | 'ENTITY') => {
        const key = `${type}:${name}`;
        let entry = accum.get(key);
        if (!entry) {
          entry = { name, type, currentFreq: 0, previousFreq: 0, sources: new Set() };
          accum.set(key, entry);
        }
        if (isCurrent) {
          entry.currentFreq++;
          if (src) entry.sources.add(src);
        } else {
          entry.previousFreq++;
        }
      };

      if (Array.isArray(item.topics)) {
        for (const t of new Set(item.topics as string[])) record(t, 'TOPIC');
      }
      if (Array.isArray(item.entities)) {
        for (const e of new Set(item.entities as string[])) record(e, 'ENTITY');
      }
    }

    const results: TopicFreq[] = [];
    for (const entry of accum.values()) {
      if (entry.currentFreq <= 0) continue;
      const variation = entry.currentFreq - entry.previousFreq;
      const variationPercent =
        entry.previousFreq > 0
          ? Math.round((variation / entry.previousFreq) * 10000) / 100
          : 100;
      const isEmerging = entry.previousFreq === 0 && entry.currentFreq > 0;
      results.push({
        name: entry.name,
        type: entry.type,
        currentFreq: entry.currentFreq,
        previousFreq: entry.previousFreq,
        variation,
        variationPercent,
        sourceCount: entry.sources.size,
        isEmerging,
      });
    }

    const sorted = results.sort((a, b) => b.variationPercent - a.variationPercent);

    await this.saveTrendPoints(projectId, results);

    return {
      trendingUp: sorted.filter(t => t.variationPercent > 20).slice(0, 10),
      trendingDown: sorted.filter(t => t.variationPercent < -20).slice(0, 10),
      emerging: sorted.filter(t => t.isEmerging).slice(0, 10),
      topGrowing: sorted.filter(t => t.currentFreq >= 2).slice(0, 5),
    };
  }

  private async saveTrendPoints(projectId: string, topics: TopicFreq[]) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const upserts = topics.map(t =>
      this.prisma.trendPoint.upsert({
        where: {
          project_id_entity_name_date: {
            project_id: projectId,
            entity_name: t.name,
            date: today,
          },
        },
        update: { frequency: t.currentFreq, source_count: t.sourceCount },
        create: {
          project_id: projectId,
          entity_name: t.name,
          entity_type: t.type,
          date: today,
          frequency: t.currentFreq,
          source_count: t.sourceCount,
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
}

export interface TrendDetectionResult {
  trendingUp: TopicFreq[];
  trendingDown: TopicFreq[];
  emerging: TopicFreq[];
  topGrowing: TopicFreq[];
}
