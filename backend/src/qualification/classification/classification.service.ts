/**
 * Service de classification stratégique, rapport de déduplication (occurrences
 * conservées) et corpus documentaire qualifié.
 *
 * Stocke la classification dans `ProcessedItem.metadata.classification` et
 * l'évaluation de déduplication étendue dans `ProcessedItem.metadata.occurrence`
 * (aucune migration destructive ; CRAAP et QCV restent 100 % intacts).
 */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { OrgAccessService } from '../../common/org-access.service';
import { classifyOccurrenceRelation } from '../../processing/deduplication-classifier';
import { extractStructuredSignals } from '../../processing/fact-prep';
import {
  ClassificationContext,
  ClassificationStatus,
  InformationType,
  StrategicClassificationRecord,
  StrategicNature,
  classifyDocumentStrategically,
  formatStableCode,
} from './strategic-classifier';

function getOccurrenceHash(rawItem: { hash: string; metadata?: unknown } | null | undefined): string | null {
  const metadata = rawItem?.metadata;
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const contentHash = (metadata as Record<string, unknown>).content_sha256;
    if (typeof contentHash === 'string' && contentHash) return contentHash;
  }
  return rawItem?.hash ?? null;
}

export interface ClassificationOverrideInput {
  objective_ids?: string[];
  axis_ids?: string[];
  hypothesis_ids?: string[];
  question_ids?: string[];
  actor_names?: string[];
  themes?: string[];
  information_type?: InformationType;
  strategic_nature?: StrategicNature;
  status?: ClassificationStatus;
  validated?: boolean;
}

@Injectable()
export class ClassificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  private async loadContext(projectId: string): Promise<ClassificationContext> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        perimeters: { where: { is_active: true } },
        qualification_competitors: { where: { is_active: true } },
        objectives: {
          orderBy: { priority: 'asc' },
          include: {
            axes: {
              include: {
                hypotheses: {
                  include: { collection_plans: true },
                },
              },
            },
          },
        },
      },
    });
    if (!project) throw new NotFoundException('Projet introuvable');

    const objectives = project.objectives.map((o) => ({
      id: o.id,
      content: o.content,
      priority: o.priority,
    }));
    const axes = project.objectives.flatMap((o) =>
      o.axes.map((a) => ({
        id: a.id,
        objective_id: o.id,
        name: a.name,
        description: a.description ?? null,
      })),
    );
    const hypotheses = project.objectives.flatMap((o) =>
      o.axes.flatMap((a) =>
        a.hypotheses.map((h) => ({
          id: h.id,
          axis_id: a.id,
          content: h.content,
        })),
      ),
    );
    const questions = project.objectives.flatMap((o) =>
      o.axes.flatMap((a) =>
        a.hypotheses.flatMap((h) =>
          h.collection_plans.map((p) => ({
            id: p.id,
            hypothesis_id: h.id,
            question: p.question,
          })),
        ),
      ),
    );
    const actors = project.qualification_competitors.map((c) => ({
      id: c.id,
      name: c.name,
      aliases: c.aliases ?? [],
    }));
    const perimeters = project.perimeters.map((p) => ({
      id: p.id,
      name: p.name,
      type: p.type,
      value: p.value,
    }));

    return {
      project: { id: project.id, nom: project.nom, keywords: project.keywords ?? [] },
      objectives,
      axes,
      hypotheses,
      questions,
      actors,
      perimeters,
    };
  }

  /** Classifie tous les `ProcessedItem` du projet sans écraser les validations analyste. */
  async classifyProject(projectId: string, userId: string) {
    await this.orgAccess.assertProjectWrite(projectId, userId);
    const ctx = await this.loadContext(projectId);

    const items = await this.prisma.processedItem.findMany({
      where: { project_id: projectId, processing_status: 'DONE' },
      orderBy: { processed_at: 'asc' },
      include: {
        raw_item: { select: { hash: true, metadata: true } },
        qualifications: {
          orderBy: [{ evaluated_at: 'desc' }, { created_at: 'desc' }],
          take: 1,
          select: { decision: true, geo_decision: true },
        },
      },
    });

    const seenOccurrences: Array<{
      id: string;
      rawHash: string | null;
      title: string | null;
      contentClean: string | null;
      contentExcerpt: string | null;
      articleUrl: string | null;
      sourceUrl: string | null;
      sourceName: string | null;
      publishedAt: Date | null;
    }> = [];

    let classified = 0;
    let skippedValidated = 0;
    const byStatus: Record<ClassificationStatus, number> = {
      ASSIGNED: 0,
      TO_REVIEW: 0,
      UNASSIGNED: 0,
    };
    const byRelation: Record<string, number> = {};

    for (const item of items) {
      const meta = ((item.metadata as Record<string, any> | null) ?? {});
      const occ = classifyOccurrenceRelation(
        {
          id: item.id,
          rawHash: getOccurrenceHash(item.raw_item),
          title: item.title,
          contentClean: item.content_clean,
          contentExcerpt: item.content_excerpt,
          articleUrl: item.article_url,
          sourceUrl: item.source_url,
          sourceName: item.source_name,
          publishedAt: item.published_at,
        },
        seenOccurrences,
      );
      byRelation[occ.kind] = (byRelation[occ.kind] ?? 0) + 1;
      seenOccurrences.push({
        id: item.id,
        rawHash: getOccurrenceHash(item.raw_item),
        title: item.title,
        contentClean: item.content_clean,
        contentExcerpt: item.content_excerpt,
        articleUrl: item.article_url,
        sourceUrl: item.source_url,
        sourceName: item.source_name,
        publishedAt: item.published_at,
      });

      const preparedSignals = extractStructuredSignals(item.content_clean);
      const existingCls = meta.classification as StrategicClassificationRecord | undefined;

      if (existingCls?.validated === true && existingCls?.origin === 'ANALYST') {
        skippedValidated++;
        byStatus[existingCls.status] = (byStatus[existingCls.status] ?? 0) + 1;
        await this.prisma.processedItem.update({
          where: { id: item.id },
          data: {
            metadata: {
              ...meta,
              occurrence: occ,
              prepared_signals: preparedSignals,
            } as any,
          },
        });
        continue;
      }

      const latestQual = item.qualifications[0] ?? null;
      const cls = classifyDocumentStrategically(
        {
          id: item.id,
          title: item.title,
          contentClean: item.content_clean,
          contentExcerpt: item.content_excerpt,
          publishedAt: item.published_at,
          language: item.language,
          qualificationDecision: latestQual?.decision ?? null,
          geoDecision: latestQual?.geo_decision ?? null,
        },
        ctx,
      );

      byStatus[cls.status] += 1;
      classified++;

      await this.prisma.processedItem.update({
        where: { id: item.id },
        data: {
          metadata: {
            ...meta,
            classification: cls,
            occurrence: occ,
            prepared_signals: preparedSignals,
          } as any,
        },
      });
    }

    return {
      project_id: projectId,
      project_code: formatStableCode('PRJ', projectId),
      total_scanned: items.length,
      classified,
      skipped_validated: skippedValidated,
      by_status: byStatus,
      by_occurrence_relation: byRelation,
    };
  }

  async getItemClassification(projectId: string, itemId: string, userId: string) {
    await this.orgAccess.assertProjectRead(projectId, userId);
    const [item, ctx] = await Promise.all([
      this.prisma.processedItem.findFirst({
        where: { id: itemId, project_id: projectId },
        include: {
          raw_item: { select: { id: true, hash: true, content_raw: true, metadata: true } },
          qualifications: {
            orderBy: [{ evaluated_at: 'desc' }, { created_at: 'desc' }],
            take: 1,
            select: { decision: true, geo_decision: true, relevance_score: true, reasons: true },
          },
        },
      }),
      this.loadContext(projectId),
    ]);
    if (!item) throw new NotFoundException('Document traité introuvable');

    const meta = (item.metadata as Record<string, any> | null) ?? {};
    const existingCls = meta.classification as StrategicClassificationRecord | undefined;
    const latestQual = item.qualifications[0] ?? null;

    const classification =
      existingCls ??
      classifyDocumentStrategically(
        {
          id: item.id,
          title: item.title,
          contentClean: item.content_clean,
          contentExcerpt: item.content_excerpt,
          publishedAt: item.published_at,
          language: item.language,
          qualificationDecision: latestQual?.decision ?? null,
          geoDecision: latestQual?.geo_decision ?? null,
        },
        ctx,
      );

    return {
      item_id: item.id,
      doc_code: classification.doc_code,
      occ_code: classification.occ_code,
      classification,
      occurrence: meta.occurrence ?? null,
      prepared_signals: meta.prepared_signals ?? extractStructuredSignals(item.content_clean),
      document: {
        title: item.title,
        content_raw: item.raw_item?.content_raw ?? null,
        content_clean: item.content_clean,
        content_excerpt: item.content_excerpt,
        language: item.language,
        source_type: item.source_type,
        source_name: item.source_name,
        source_url: item.source_url,
        article_url: item.article_url,
        published_at: item.published_at,
        processed_at: item.processed_at,
        qualification: latestQual,
      },
      context_options: {
        objectives: ctx.objectives.map((o, i) => ({ ...o, code: formatStableCode('OBJ', i + 1) })),
        axes: ctx.axes.map((a, i) => ({ ...a, code: formatStableCode('AXE', i + 1) })),
        hypotheses: ctx.hypotheses.map((h, i) => ({ ...h, code: formatStableCode('HYP', i + 1) })),
        questions: ctx.questions.map((q, i) => ({ ...q, code: formatStableCode('QST', i + 1) })),
        actors: ctx.actors,
      },
    };
  }

  async updateItemClassification(
    projectId: string,
    itemId: string,
    userId: string,
    override: ClassificationOverrideInput,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, userId);
    const current = await this.getItemClassification(projectId, itemId, userId);
    const item = await this.prisma.processedItem.findFirst({
      where: { id: itemId, project_id: projectId },
      select: { metadata: true },
    });
    if (!item) throw new NotFoundException('Document traité introuvable');

    const prev = current.classification;
    const updated: StrategicClassificationRecord = {
      ...prev,
      origin: 'ANALYST',
      validated: override.validated ?? true,
      validated_by: userId,
      validated_at: new Date().toISOString(),
      objective_ids: override.objective_ids ?? prev.objective_ids,
      axis_ids: override.axis_ids ?? prev.axis_ids,
      hypothesis_ids: override.hypothesis_ids ?? prev.hypothesis_ids,
      question_ids: override.question_ids ?? prev.question_ids,
      actor_names: override.actor_names ?? prev.actor_names,
      themes: override.themes ?? prev.themes,
      information_type: override.information_type ?? prev.information_type,
      strategic_nature: override.strategic_nature ?? prev.strategic_nature,
      status: override.status ?? prev.status,
      updated_at: new Date().toISOString(),
    };

    const meta = (item.metadata as Record<string, any> | null) ?? {};
    await this.prisma.processedItem.update({
      where: { id: itemId },
      data: {
        metadata: {
          ...meta,
          classification: updated,
        } as any,
      },
    });

    return { item_id: itemId, classification: updated };
  }

  /** Rapport de déduplication multi-niveaux : toutes les occurrences sont conservées. */
  async getDeduplicationReport(projectId: string, userId: string) {
    await this.orgAccess.assertProjectRead(projectId, userId);

    const items = await this.prisma.processedItem.findMany({
      where: { project_id: projectId },
      orderBy: { processed_at: 'asc' },
      include: { raw_item: { select: { hash: true, metadata: true } } },
    });

    const counts: Record<string, number> = {
      UNIQUE: 0,
      EXACT_SHA256: 0,
      CANONICAL_URL: 0,
      EXACT_CONTENT: 0,
      SYNDICATION_REPUBLICATION: 0,
      NEAR_DUPLICATE: 0,
    };

    const seen: Array<{
      id: string;
      rawHash: string | null;
      title: string | null;
      contentClean: string | null;
      contentExcerpt: string | null;
      articleUrl: string | null;
      sourceUrl: string | null;
      sourceName: string | null;
      publishedAt: Date | null;
    }> = [];

    const occurrences = items.map((item) => {
      const relation = classifyOccurrenceRelation(
        {
          id: item.id,
          rawHash: getOccurrenceHash(item.raw_item),
          title: item.title,
          contentClean: item.content_clean,
          contentExcerpt: item.content_excerpt,
          articleUrl: item.article_url,
          sourceUrl: item.source_url,
          sourceName: item.source_name,
          publishedAt: item.published_at,
        },
        seen,
      );
      counts[relation.kind] = (counts[relation.kind] ?? 0) + 1;
      seen.push({
        id: item.id,
        rawHash: getOccurrenceHash(item.raw_item),
        title: item.title,
        contentClean: item.content_clean,
        contentExcerpt: item.content_excerpt,
        articleUrl: item.article_url,
        sourceUrl: item.source_url,
        sourceName: item.source_name,
        publishedAt: item.published_at,
      });

      return {
        id: item.id,
        doc_code: formatStableCode('DOC', item.id),
        occ_code: formatStableCode('OCC', item.id),
        title: item.title,
        source_name: item.source_name,
        source_type: item.source_type,
        url: item.article_url || item.source_url,
        published_at: item.published_at,
        relation,
      };
    });

    const uniqueSources = new Set(
      occurrences.filter((o) => o.relation.independent_source).map((o) => o.source_name || o.id),
    ).size;

    return {
      project_id: projectId,
      total_occurrences: items.length,
      unique_documents: counts.UNIQUE,
      independent_sources_count: uniqueSources,
      counts,
      duplicates: occurrences.filter((o) => o.relation.kind !== 'UNIQUE'),
    };
  }

  /** Corpus documentaire qualifié avec filtres combinables. */
  async getQualifiedCorpus(
    projectId: string,
    userId: string,
    filters: {
      decision?: string;
      nature?: string;
      classification_status?: string;
      language?: string;
      search?: string;
      axis_id?: string;
      hypothesis_id?: string;
      question_id?: string;
      date_from?: string;
      date_to?: string;
      page?: number;
      limit?: number;
    } = {},
  ) {
    await this.orgAccess.assertProjectRead(projectId, userId);

    const take = Math.min(Math.max(Number(filters.limit) || 100, 1), 300);
    const qualificationDecisions = ['KEEP', 'REVIEW', 'EXCLUDE'] as const;
    if (
      filters.decision &&
      !qualificationDecisions.includes(
        filters.decision as (typeof qualificationDecisions)[number],
      )
    ) {
      throw new BadRequestException('Décision de qualification invalide.');
    }
    const decision = qualificationDecisions.find((value) => value === filters.decision);
    const page = Math.max(1, Math.trunc(Number(filters.page) || 1));
    const dateFrom = this.parseDateBound(filters.date_from, 'date_from');
    const dateTo = this.parseDateBound(filters.date_to, 'date_to');
    const and: Prisma.ProcessedItemWhereInput[] = [];

    if (filters.nature) {
      and.push(
        filters.nature === 'NEUTRAL'
          ? {
              OR: [
                { metadata: { path: ['classification', 'strategic_nature'], equals: 'NEUTRAL' } },
                { metadata: { path: ['classification'], equals: Prisma.DbNull } },
              ],
            }
          : {
              metadata: { path: ['classification', 'strategic_nature'], equals: filters.nature },
            },
      );
    }
    if (filters.classification_status === 'UNASSIGNED') {
      and.push({
        OR: [
          { metadata: { path: ['classification', 'status'], equals: 'UNASSIGNED' } },
          { metadata: { path: ['classification'], equals: Prisma.DbNull } },
        ],
      });
    } else if (filters.classification_status) {
      and.push({
        metadata: { path: ['classification', 'status'], equals: filters.classification_status },
      });
    }
    if (filters.axis_id) {
      and.push({
        metadata: { path: ['classification', 'axis_ids'], array_contains: [filters.axis_id] },
      });
    }
    if (filters.hypothesis_id) {
      and.push({
        metadata: { path: ['classification', 'hypothesis_ids'], array_contains: [filters.hypothesis_id] },
      });
    }
    if (filters.question_id) {
      and.push({
        metadata: { path: ['classification', 'question_ids'], array_contains: [filters.question_id] },
      });
    }

    const where: Prisma.ProcessedItemWhereInput = {
      project_id: projectId,
      ...(filters.language ? { language: filters.language.toLowerCase() } : {}),
      ...(dateFrom || dateTo
        ? { published_at: { ...(dateFrom ? { gte: dateFrom } : {}), ...(dateTo ? { lte: dateTo } : {}) } }
        : {}),
      ...(decision
        ? { qualifications: { some: { decision, superseded_by: { none: {} } } } }
        : {}),
      ...(filters.search
        ? {
            OR: [
              { title: { contains: filters.search, mode: 'insensitive' } },
              { content_clean: { contains: filters.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(and.length ? { AND: and } : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.processedItem.count({ where }),
      this.prisma.processedItem.findMany({
        where,
        orderBy: { processed_at: 'desc' },
        skip: (page - 1) * take,
        take,
        include: {
          qualifications: {
            orderBy: [{ evaluated_at: 'desc' }, { created_at: 'desc' }],
            take: 1,
            select: { id: true, decision: true, geo_decision: true, relevance_score: true },
          },
        },
      }),
    ]);

    const mapped = items.map((item) => {
      const meta = (item.metadata as Record<string, any> | null) ?? {};
      const qual = item.qualifications[0] ?? null;
      const cls = (meta.classification as StrategicClassificationRecord | undefined) ?? null;
      return {
        id: item.id,
        doc_code: cls?.doc_code ?? formatStableCode('DOC', item.id),
        occ_code: cls?.occ_code ?? formatStableCode('OCC', item.id),
        title: item.title,
        source_name: item.source_name,
        source_type: item.source_type,
        url: item.article_url || item.source_url,
        language: item.language,
        published_at: item.published_at,
        processing_status: item.processing_status,
        qualification_decision: qual?.decision ?? null,
        geo_decision: qual?.geo_decision ?? null,
        classification_status: cls?.status ?? 'UNASSIGNED',
        strategic_nature: cls?.strategic_nature ?? 'NEUTRAL',
        information_type: cls?.information_type ?? 'UNKNOWN',
        validated: cls?.validated ?? false,
        axis_count: cls?.axis_ids?.length ?? 0,
        hypothesis_count: cls?.hypothesis_ids?.length ?? 0,
        occurrence_kind: meta.occurrence?.kind ?? 'UNIQUE',
        independent_source: meta.occurrence?.independent_source ?? true,
        figures_count: meta.prepared_signals?.figures?.length ?? 0,
      };
    });

    return {
      project_id: projectId,
      page,
      page_size: take,
      total,
      total_pages: Math.ceil(total / take),
      data: mapped,
    };
  }

  async getClassificationOptions(projectId: string, userId: string) {
    await this.orgAccess.assertProjectRead(projectId, userId);
    const ctx = await this.loadContext(projectId);
    return {
      objectives: ctx.objectives.map((item, index) => ({ ...item, code: formatStableCode('OBJ', index + 1) })),
      axes: ctx.axes.map((item, index) => ({ ...item, code: formatStableCode('AXE', index + 1) })),
      hypotheses: ctx.hypotheses.map((item, index) => ({ ...item, code: formatStableCode('HYP', index + 1) })),
      questions: ctx.questions.map((item, index) => ({ ...item, code: formatStableCode('QST', index + 1) })),
      actors: ctx.actors,
    };
  }

  private parseDateBound(value: string | undefined, field: string): Date | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Date de filtre invalide : ${field}`);
    }
    return date;
  }
}
