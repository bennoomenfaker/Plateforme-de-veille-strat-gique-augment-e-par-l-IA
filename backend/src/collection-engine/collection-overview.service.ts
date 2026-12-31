import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Compteurs de collecte, sans charger le contenu des documents. */
@Injectable()
export class CollectionOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async build(projectId: string) {
    const rows = await this.prisma.rawItem.findMany({
      where: { project_id: projectId },
      select: {
        source_name: true,
        fetched_at: true,
        metadata: true,
        processed_item: { select: { id: true } },
      },
    });
    const sources = new Map<string, { source: string; total: number; n8n: number; last: Date | null }>();
    let n8n = 0;
    let pending = 0;
    let outside = 0;
    for (const row of rows) {
      const meta = (row.metadata ?? {}) as Record<string, any>;
      const fromN8n = meta.ingestion?.channel === 'N8N';
      if (fromN8n) n8n++;
      if (!row.processed_item) pending++;
      if (meta.outside_keywords) outside++;
      const name = row.source_name ?? 'Source inconnue';
      const entry = sources.get(name) ?? { source: name, total: 0, n8n: 0, last: null };
      entry.total++;
      if (fromN8n) entry.n8n++;
      if (row.fetched_at && (!entry.last || row.fetched_at > entry.last)) entry.last = row.fetched_at;
      sources.set(name, entry);
    }
    return {
      total: rows.length,
      n8n,
      pending,
      outside_keywords: outside,
      sources: [...sources.values()].sort((a, b) => b.total - a.total),
    };
  }
}
