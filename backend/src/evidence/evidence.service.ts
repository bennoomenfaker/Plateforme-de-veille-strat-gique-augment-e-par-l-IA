import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SourceRegistryService } from '../source-registry/source-registry.service';

const GRADES = ['A', 'B', 'C', 'D', 'E', 'UNKNOWN'] as const;
const POLARITIES = ['SUPPORT', 'CONTRADICT', 'NEUTRAL'] as const;

export interface EvidenceListQuery {
  page?: number;
  limit?: number;
  hypothesis_id?: string;
  reliability_grade?: string;
  polarity?: string;
  verified?: string;
  min_relevance?: number;
}

/**
 * Lecture seule des preuves. Aucune écriture, aucun recalcul rétroactif :
 * la note de fiabilité et la pertinence affichées sont celles utilisées lors
 * de l'analyse (photographie du registre conservée sur Evidence).
 *
 * `exploitable` applique le seuil de pertinence du projet au moment de la
 * lecture. Il ne remplace pas la valeur stockée dans HypothesisEvaluation :
 * le QCV reste la seule source de vérité pour une conclusion.
 */
@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sources: SourceRegistryService,
  ) {}

  async list(projectId: string, query: EvidenceListQuery = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const cfg = await this.sources.getQcvConfig(projectId);

    const where: any = { project_id: projectId };
    if (query.hypothesis_id) where.hypothesis_id = query.hypothesis_id;
    if (
      query.reliability_grade &&
      GRADES.includes(query.reliability_grade as (typeof GRADES)[number])
    ) {
      where.reliability_grade = query.reliability_grade;
    }
    if (
      query.polarity &&
      POLARITIES.includes(query.polarity as (typeof POLARITIES)[number])
    ) {
      where.polarity = query.polarity;
    }
    if (query.verified === 'true') where.verified = true;
    if (query.verified === 'false') where.verified = false;
    if (Number.isFinite(Number(query.min_relevance))) {
      where.relevance = { gte: Number(query.min_relevance) };
    }

    const [rows, total] = await Promise.all([
      this.prisma.evidence.findMany({
        where,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.evidence.count({ where }),
    ]);

    const documents = await this.loadDocuments(
      rows.map((r) => r.enriched_item_id),
    );

    return {
      data: rows.map((row) =>
        this.serialize(row, cfg.minRelevance, documents.get(row.enriched_item_id)),
      ),
      total,
      page,
      limit,
      min_relevance: cfg.minRelevance,
    };
  }

  async summary(projectId: string) {
    const cfg = await this.sources.getQcvConfig(projectId);
    const rows = await this.prisma.evidence.findMany({
      where: { project_id: projectId },
      select: {
        reliability_grade: true,
        reliability: true,
        relevance: true,
        weight: true,
        verified: true,
        polarity: true,
        source_category: true,
        is_official: true,
        independence_key: true,
      },
    });

    const by_grade: Record<string, number> = {};
    for (const grade of GRADES) by_grade[grade] = 0;
    const by_polarity: Record<string, number> = {};
    for (const polarity of POLARITIES) by_polarity[polarity] = 0;
    const by_source_category: Record<string, number> = {};
    const independence = new Set<string>();
    const independenceAll = new Set<string>();

    let verified = 0;
    let exploitable = 0;
    let excluded_low_relevance = 0;
    let unknown_reliability = 0;
    let official = 0;

    for (const row of rows) {
      const grade = row.reliability_grade || 'UNKNOWN';
      by_grade[grade] = (by_grade[grade] || 0) + 1;
      if (grade === 'UNKNOWN') unknown_reliability++;

      const polarity = row.polarity || 'NEUTRAL';
      by_polarity[polarity] = (by_polarity[polarity] || 0) + 1;

      const category = row.source_category || 'UNKNOWN';
      by_source_category[category] = (by_source_category[category] || 0) + 1;

      if (row.is_official) official++;
      if (row.independence_key) independenceAll.add(row.independence_key);

      if (!row.verified) continue;
      verified++;
      const relevance = Number(row.relevance ?? 0);
      if (relevance >= cfg.minRelevance && Number(row.weight) > 0) {
        exploitable++;
        if (row.independence_key) independence.add(row.independence_key);
      } else {
        excluded_low_relevance++;
      }
    }

    return {
      total: rows.length,
      verified,
      exploitable,
      excluded_low_relevance,
      unknown_reliability,
      evaluated_reliability: rows.length - unknown_reliability,
      official,
      independent_sources: independence.size,
      independent_sources_total: independenceAll.size,
      min_relevance: cfg.minRelevance,
      by_grade,
      by_polarity,
      by_source_category,
    };
  }

  private serialize(row: any, minRelevance: number, document?: any) {
    const relevance = Number(row.relevance ?? 0);
    const weight = Number(row.weight ?? 0);
    const grade = row.reliability_grade || 'UNKNOWN';
    return {
      id: row.id,
      enriched_item_id: row.enriched_item_id,
      hypothesis_id: row.hypothesis_id,
      project_id: row.project_id,
      analysis_version: row.analysis_version,
      claim: row.claim,
      quote: row.quote,
      polarity: row.polarity,
      verified: row.verified,
      weight,
      relevance,
      reliability: Number(row.reliability ?? 0.5),
      reliability_grade: grade,
      reliability_unknown: grade === 'UNKNOWN',
      source_category: row.source_category ?? null,
      is_official: row.is_official ?? null,
      registry_version: row.registry_version ?? null,
      source_registry_id: row.source_registry_id ?? null,
      reliability_evaluated_at: row.reliability_evaluated_at ?? null,
      source_url: row.source_url ?? null,
      independence_key: row.independence_key ?? null,
      // Localisation de la preuve (aucune dénormalisation : lue sur Evidence).
      paragraph_index: row.paragraph_index ?? null,
      char_start: row.char_start ?? null,
      char_end: row.char_end ?? null,
      page_number: row.page_number ?? null,
      location: {
        paragraph_index: row.paragraph_index ?? null,
        char_start: row.char_start ?? null,
        char_end: row.char_end ?? null,
        page_number: row.page_number ?? null,
      },
      exploitable:
        Boolean(row.verified) && relevance >= minRelevance && weight > 0,
      created_at: row.created_at,
      document: document ?? null,
    };
  }

  private async loadDocuments(enrichedItemIds: string[]) {
    const map = new Map<string, any>();
    if (!enrichedItemIds.length) return map;

    const enriched = await this.prisma.enrichedItem.findMany({
      where: { id: { in: enrichedItemIds } },
      select: {
        id: true,
        processed_item_id: true,
        hypothesis_id: true,
        analysis_version: true,
        enriched_at: true,
      },
    });
    if (!enriched.length) return map;

    const processed = await this.prisma.processedItem.findMany({
      where: { id: { in: enriched.map((e) => e.processed_item_id) } },
      select: {
        id: true,
        title: true,
        source_name: true,
        source_type: true,
        source_url: true,
        article_url: true,
        published_at: true,
      },
    });
    const processedById = new Map(processed.map((p) => [p.id, p]));

    for (const item of enriched) {
      const doc = processedById.get(item.processed_item_id);
      map.set(item.id, {
        processed_item_id: item.processed_item_id,
        hypothesis_id: item.hypothesis_id,
        analysis_version: item.analysis_version,
        enriched_at: item.enriched_at,
        title: doc?.title ?? null,
        source_name: doc?.source_name ?? null,
        source_type: doc?.source_type ?? null,
        source_url: doc?.source_url ?? null,
        article_url: doc?.article_url ?? null,
        published_at: doc?.published_at ?? null,
      });
    }
    return map;
  }
}
