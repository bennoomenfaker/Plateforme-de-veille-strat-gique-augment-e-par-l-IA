import { assessConfidence } from '../common/confidence';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { InsightStatus, Prisma, StrategicCategory } from '../../generated/prisma';
import { OrgAccessService } from '../common/org-access.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  buildMethodFrameworks,
  sanitizeMethodTags,
} from './strategic-methods';

export const STRATEGIC_CATEGORIES: readonly StrategicCategory[] = [
  'OPPORTUNITY',
  'THREAT',
  'RISK',
  'ADVANTAGE',
] as const;

export const INSIGHT_STATUSES: readonly InsightStatus[] = [
  'PROPOSED',
  'VALIDATED',
  'REJECTED',
] as const;

const CATEGORY_KEYS: ReadonlyArray<{
  key: 'opportunities' | 'threats' | 'risks' | 'advantages';
  category: StrategicCategory;
}> = [
  { key: 'opportunities', category: 'OPPORTUNITY' },
  { key: 'threats', category: 'THREAT' },
  { key: 'risks', category: 'RISK' },
  { key: 'advantages', category: 'ADVANTAGE' },
];

export interface StrategicItemInput {
  statement: string;
  rationale: string | null;
  factIds: string[];
  hypothesisIds: string[];
  methodTags?: string[];
}

export interface StrategicGenerationResult {
  enriched_scanned: number;
  created: number;
  skipped_existing: number;
  skipped_no_strategic: number;
  rejected_no_evidence: number;
  rejected_invalid_relation: number;
  rejected_invalid_payload: number;
  evidence_links: number;
  hypothesis_links: number;
}

export interface StrategicListOptions {
  category?: string;
  status?: string;
  page?: number;
  limit?: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function parseStrategicItems(raw: unknown): StrategicItemInput[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  const items: StrategicItemInput[] = [];
  for (const entry of raw) {
    const obj = asRecord(entry);
    if (!obj) return null;
    const statement = typeof obj.statement === 'string' ? obj.statement.trim() : '';
    if (!statement) return null;
    const rationale =
      typeof obj.rationale === 'string' && obj.rationale.trim()
        ? obj.rationale.trim()
        : null;
    items.push({
      statement,
      rationale,
      factIds: stringArray(obj.factIds),
      hypothesisIds: stringArray(obj.hypothesisIds),
      // Lot 6 : tags méthodes bruts, sanitisés au référentiel à la persistance.
      methodTags: stringArray(obj.methodTags),
    });
  }
  return items;
}

function isP2002(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Persistance stratégique et traçabilité `Insight → Evidence →
 * HypothesisEvaluation`.
 *
 * Règles :
 * - les 4 catégories (OPPORTUNITY/THREAT/RISK/ADVANTAGE) sont des textes
 *   qualitatifs validés en amont ; aucun score n'est calculé ni fusionné ;
 * - une conclusion sans preuve persistée du même projet est rejetée ;
 * - une relation d'hypothèse invalide (évaluation absente du projet) rejette
 *   la conclusion ;
 * - la persistance est transactionnelle et idempotente (`dedup_key`) ;
 * - l'isolation est garantie par le service et par les FK composites.
 */
@Injectable()
export class StrategicInsightService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  async generateForProject(
    projectId: string,
    actorUserId: string,
  ): Promise<StrategicGenerationResult> {
    await this.orgAccess.assertProjectWrite(projectId, actorUserId);
    return this.generateProjectInsights(projectId);
  }

  async generateProjectInsights(
    projectId: string,
    limit = 200,
  ): Promise<StrategicGenerationResult> {
    const result: StrategicGenerationResult = {
      enriched_scanned: 0,
      created: 0,
      skipped_existing: 0,
      skipped_no_strategic: 0,
      rejected_no_evidence: 0,
      rejected_invalid_relation: 0,
      rejected_invalid_payload: 0,
      evidence_links: 0,
      hypothesis_links: 0,
    };

    const batchSize = Math.min(
      Math.max(Number.isFinite(limit) ? Math.trunc(limit) : 200, 1),
      500,
    );

    const evaluations = await this.prisma.hypothesisEvaluation.findMany({
      where: { project_id: projectId },
      select: { id: true, hypothesis_id: true },
    });
    const evaluationByHypothesis = new Map(
      evaluations.map((e) => [e.hypothesis_id, e.id]),
    );

    // Parcours paginé de TOUS les enrichissements du projet (curseur stable
    // enriched_at desc + id desc). La fenêtre `batchSize` n'exclut plus
    // définitivement les éléments anciens : chaque exécution repasse sur
    // l'historique et saute ceux déjà persistés (idempotence par dedup_key).
    let cursorId: string | undefined;
    while (true) {
      const enrichedItems = await this.prisma.enrichedItem.findMany({
        where: { project_id: projectId },
        select: {
          id: true,
          project_id: true,
          analysis_version: true,
          raw_response: true,
        },
        orderBy: [{ enriched_at: 'desc' }, { id: 'desc' }],
        take: batchSize,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      });
      if (enrichedItems.length === 0) break;
      const nextCursor = enrichedItems[enrichedItems.length - 1].id;

      for (const enriched of enrichedItems) {
      result.enriched_scanned += 1;
      const raw = asRecord(enriched.raw_response);
      if (!raw) {
        result.skipped_no_strategic += 1;
        continue;
      }
      const strategic = asRecord(raw.strategic);
      if (!strategic) {
        result.skipped_no_strategic += 1;
        continue;
      }
      if (strategic.evidence_sufficient !== true) {
        result.skipped_no_strategic += 1;
        continue;
      }

      // Mapping factId → citation vérifiée (raw_response.factual.citations).
      const factual = asRecord(raw.factual);
      const citations = Array.isArray(factual?.citations)
        ? factual!.citations
        : [];
      const factQuotes = new Map<string, string>();
      for (const entry of citations) {
        const citation = asRecord(entry);
        if (
          citation &&
          typeof citation.factId === 'string' &&
          typeof citation.quote === 'string' &&
          citation.quote.trim()
        ) {
          if (!factQuotes.has(citation.factId)) {
            factQuotes.set(citation.factId, citation.quote);
          }
        }
      }

      const evidenceRows = await this.prisma.evidence.findMany({
        where: {
          project_id: projectId,
          enriched_item_id: enriched.id,
          analysis_version: enriched.analysis_version,
        },
        select: { id: true, quote: true, quote_hash: true },
      });
      const evidenceByQuote = new Map<string, string>();
      const evidenceByHash = new Map<string, string>();
      for (const row of evidenceRows) {
        evidenceByQuote.set(row.quote, row.id);
        evidenceByHash.set(row.quote_hash, row.id);
      }

      for (const { key, category } of CATEGORY_KEYS) {
        const items = parseStrategicItems(strategic[key]);
        if (items === null) {
          result.rejected_invalid_payload += 1;
          continue;
        }
        for (const item of items) {
          // 1) Preuves persistées uniquement (jamais d'invention).
          const evidenceIds = new Set<string>();
          for (const factId of item.factIds) {
            const quote = factQuotes.get(factId);
            if (!quote) continue;
            const evidenceId =
              evidenceByQuote.get(quote) ?? evidenceByHash.get(sha256(quote));
            if (evidenceId) evidenceIds.add(evidenceId);
          }
          if (evidenceIds.size === 0) {
            result.rejected_no_evidence += 1;
            continue;
          }

          // 2) Relations d'hypothèses valides dans le même projet.
          const evaluationIds = new Set<string>();
          let invalidRelation = false;
          for (const hypothesisId of item.hypothesisIds) {
            const evaluationId = evaluationByHypothesis.get(hypothesisId);
            if (!evaluationId) {
              invalidRelation = true;
              break;
            }
            evaluationIds.add(evaluationId);
          }
          if (invalidRelation) {
            result.rejected_invalid_relation += 1;
            continue;
          }

          const dedupKey = sha256(
            [
              projectId,
              category,
              item.statement,
              enriched.id,
              String(enriched.analysis_version),
            ].join('|'),
          );

          const existing = await this.prisma.insight.findUnique({
            where: {
              project_id_dedup_key: {
                project_id: projectId,
                dedup_key: dedupKey,
              },
            },
            select: { id: true },
          });
          if (existing) {
            result.skipped_existing += 1;
            continue;
          }

          // Les preuves d'un insight viennent d'un seul document : une seule voix.
          const confidence = assessConfidence(
            [...evidenceIds].map(() => ({
              group: enriched.id,
              sourceGrade: 'UNKNOWN',
              accuracy: null,
              authority: null,
              evidence: [{ hypothesisId: '', polarity: 'SUPPORT' }],
            })),
          );

          try {
            await this.prisma.$transaction(async (tx) => {
              const created = await tx.insight.create({
                data: {
                  project_id: projectId,
                  type: 'STRATEGIC',
                  category,
                  status: 'PROPOSED',
                  origin: 'LLM_VALIDATED_TWO_STAGE',
                  source_enriched_item_id: enriched.id,
                  analysis_version: enriched.analysis_version,
                  dedup_key: dedupKey,
                  title: item.statement.slice(0, 300),
                  description: item.rationale ?? item.statement,
                  // Pas de probabilité inventée : le niveau calculé est dans metadata.
                  confidence: 0,
                  evidence_count: evidenceIds.size,
                  metadata: {
                    confidence_assessment: confidence,
                    statement: item.statement,
                    rationale: item.rationale,
                    factIds: item.factIds,
                    hypothesisIds: item.hypothesisIds,
                    method_tags: sanitizeMethodTags(item.methodTags),
                    source_enriched_item_id: enriched.id,
                    analysis_version: enriched.analysis_version,
                  } as Prisma.InputJsonValue,
                },
                select: { id: true },
              });

              if (evidenceIds.size > 0) {
                await tx.insightEvidence.createMany({
                  data: [...evidenceIds].map((evidenceId) => ({
                    project_id: projectId,
                    insight_id: created.id,
                    evidence_id: evidenceId,
                  })),
                });
              }
              if (evaluationIds.size > 0) {
                await tx.insightHypothesisEvaluation.createMany({
                  data: [...evaluationIds].map((evaluationId) => ({
                    project_id: projectId,
                    insight_id: created.id,
                    hypothesis_evaluation_id: evaluationId,
                  })),
                });
              }
            });
            result.created += 1;
            result.evidence_links += evidenceIds.size;
            result.hypothesis_links += evaluationIds.size;
          } catch (error) {
            if (isP2002(error)) {
              result.skipped_existing += 1;
              continue;
            }
            throw error;
          }
        }
      }
      }

      if (enrichedItems.length < batchSize || nextCursor === cursorId) break;
      cursorId = nextCursor;
    }

    return result;
  }

  async listStrategic(
    projectId: string,
    actorUserId: string,
    options: StrategicListOptions = {},
  ) {
    await this.orgAccess.assertProjectRead(projectId, actorUserId);

    if (options.category && !STRATEGIC_CATEGORIES.includes(options.category as StrategicCategory)) {
      throw new BadRequestException(
        'category doit être OPPORTUNITY, THREAT, RISK ou ADVANTAGE',
      );
    }
    if (options.status && !INSIGHT_STATUSES.includes(options.status as InsightStatus)) {
      throw new BadRequestException('status doit être PROPOSED, VALIDATED ou REJECTED');
    }

    const page = Number.isFinite(options.page) ? Math.max(1, Math.trunc(options.page as number)) : 1;
    const limit = Number.isFinite(options.limit)
      ? Math.min(100, Math.max(1, Math.trunc(options.limit as number)))
      : 20;

    const where: Prisma.InsightWhereInput = {
      project_id: projectId,
      type: 'STRATEGIC',
      ...(options.category ? { category: options.category as StrategicCategory } : {}),
      ...(options.status ? { status: options.status as InsightStatus } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.insight.count({ where }),
      this.prisma.insight.findMany({
        where,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          project_id: true,
          type: true,
          category: true,
          status: true,
          origin: true,
          title: true,
          description: true,
          confidence: true,
          evidence_count: true,
          source_enriched_item_id: true,
          analysis_version: true,
          created_at: true,
          updated_at: true,
          _count: {
            select: { evidenceLinks: true, hypothesisEvaluationLinks: true },
          },
        },
      }),
    ]);

    return {
      data: rows.map((row) => ({
        id: row.id,
        project_id: row.project_id,
        type: row.type,
        category: row.category,
        status: row.status,
        origin: row.origin,
        title: row.title,
        description: row.description,
        confidence: row.confidence,
        evidence_count: row.evidence_count,
        source_enriched_item_id: row.source_enriched_item_id,
        analysis_version: row.analysis_version,
        evidence_links_count: row._count.evidenceLinks,
        hypothesis_links_count: row._count.hypothesisEvaluationLinks,
        created_at: row.created_at,
        updated_at: row.updated_at,
      })),
      total,
      page,
      limit,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  async getStrategicDetail(
    projectId: string,
    insightId: string,
    actorUserId: string,
  ) {
    await this.orgAccess.assertProjectRead(projectId, actorUserId);

    const insight = await this.prisma.insight.findFirst({
      where: { id: insightId, project_id: projectId, type: 'STRATEGIC' },
      include: {
        evidenceLinks: {
          orderBy: { created_at: 'asc' },
          include: { evidence: true },
        },
        hypothesisEvaluationLinks: {
          orderBy: { created_at: 'asc' },
          include: { evaluation: true },
        },
      },
    });
    if (!insight) {
      throw new NotFoundException('Insight stratégique introuvable pour ce projet');
    }

    const evidence = insight.evidenceLinks.map((link) => ({
      id: link.evidence.id,
      claim: link.evidence.claim,
      quote: link.evidence.quote,
      polarity: link.evidence.polarity,
      source_url: link.evidence.source_url,
      hypothesis_id: link.evidence.hypothesis_id,
      enriched_item_id: link.evidence.enriched_item_id,
      analysis_version: link.evidence.analysis_version,
      paragraph_index: link.evidence.paragraph_index,
      char_start: link.evidence.char_start,
      char_end: link.evidence.char_end,
      page_number: link.evidence.page_number,
    }));

    const enrichedIds = [...new Set(evidence.map((e) => e.enriched_item_id))];
    const enrichedItems = enrichedIds.length
      ? await this.prisma.enrichedItem.findMany({
          where: { project_id: projectId, id: { in: enrichedIds } },
          select: { id: true, processed_item_id: true },
        })
      : [];
    const processedIds = [...new Set(enrichedItems.map((e) => e.processed_item_id))];
    const documents = processedIds.length
      ? await this.prisma.processedItem.findMany({
          where: { project_id: projectId, id: { in: processedIds } },
          select: {
            id: true,
            title: true,
            source_name: true,
            source_url: true,
            article_url: true,
            published_at: true,
          },
        })
      : [];
    const processedById = new Map(documents.map((d) => [d.id, d]));
    const processedIdByEnriched = new Map(
      enrichedItems.map((e) => [e.id, e.processed_item_id]),
    );

    const hypothesisEvaluations = insight.hypothesisEvaluationLinks.map((link) => ({
      id: link.evaluation.id,
      hypothesis_id: link.evaluation.hypothesis_id,
      status: link.evaluation.status,
      status_reason: link.evaluation.status_reason,
      weighted_score: link.evaluation.weighted_score,
      verified_evidence_count: link.evaluation.verified_evidence_count,
      exploitable_evidence_count: link.evaluation.exploitable_evidence_count,
      excluded_low_relevance_count: link.evaluation.excluded_low_relevance_count,
      independent_evidence_count: link.evaluation.independent_evidence_count,
      last_evaluated: link.evaluation.last_evaluated,
    }));

    return {
      insight: {
        id: insight.id,
        project_id: insight.project_id,
        type: insight.type,
        category: insight.category,
        status: insight.status,
        origin: insight.origin,
        title: insight.title,
        description: insight.description,
        confidence: insight.confidence,
        evidence_count: insight.evidence_count,
        source_enriched_item_id: insight.source_enriched_item_id,
        analysis_version: insight.analysis_version,
        metadata: insight.metadata,
        created_at: insight.created_at,
        updated_at: insight.updated_at,
      },
      evidence: evidence.map((e) => {
        const enrichedId = e.enriched_item_id;
        const processedId = processedIdByEnriched.get(enrichedId) ?? null;
        const doc = processedId ? processedById.get(processedId) ?? null : null;
        return {
          ...e,
          document: doc
            ? {
                id: doc.id,
                title: doc.title,
                source_name: doc.source_name,
                source_url: doc.source_url,
                article_url: doc.article_url,
                published_at: doc.published_at,
              }
            : null,
        };
      }),
      hypothesis_evaluations: hypothesisEvaluations,
    };
  }

  /**
   * Validation humaine d'un insight stratégique (PROPOSED / VALIDATED / REJECTED).
   * Conserve l'historique des décisions dans `metadata.review_history` (aucune
   * suppression ni écrasement silencieux de la trace d'audit).
   */
  async updateStatus(
    projectId: string,
    insightId: string,
    actorUserId: string,
    status: string,
    note?: string | null,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, actorUserId);

    if (!INSIGHT_STATUSES.includes(status as InsightStatus)) {
      throw new BadRequestException(
        'status doit être PROPOSED, VALIDATED ou REJECTED',
      );
    }

    const cleanNote =
      typeof note === 'string' && note.trim() ? note.trim().slice(0, 1000) : null;

    if (status === 'REJECTED' && !cleanNote) {
      throw new BadRequestException(
        'Une justification est requise pour rejeter un insight stratégique',
      );
    }

    const insight = await this.prisma.insight.findFirst({
      where: { id: insightId, project_id: projectId, type: 'STRATEGIC' },
      select: { id: true, status: true, metadata: true },
    });
    if (!insight) {
      throw new NotFoundException('Insight stratégique introuvable pour ce projet');
    }

    const existingMeta = asRecord(insight.metadata) ?? {};
    const existingHistory = Array.isArray(existingMeta.review_history)
      ? existingMeta.review_history
      : [];
    const nowIso = new Date().toISOString();
    const reviewEntry = {
      from: insight.status ?? 'PROPOSED',
      to: status,
      by: actorUserId,
      at: nowIso,
      note: cleanNote,
    };

    const updated = await this.prisma.insight.update({
      where: { id: insight.id },
      data: {
        status: status as InsightStatus,
        metadata: {
          ...existingMeta,
          last_review: reviewEntry,
          review_history: [...existingHistory, reviewEntry],
        } as Prisma.InputJsonValue,
      },
      select: {
        id: true,
        project_id: true,
        category: true,
        status: true,
        metadata: true,
        updated_at: true,
      },
    });

    return updated;
  }

  /** Compteurs agrégés réels par catégorie et statut. */
  async getStrategicStats(projectId: string, actorUserId: string) {
    await this.orgAccess.assertProjectRead(projectId, actorUserId);

    const rows = await this.prisma.insight.groupBy({
      by: ['category', 'status'],
      where: { project_id: projectId, type: 'STRATEGIC' },
      _count: { id: true },
    });

    const by_category: Record<string, number> = {
      OPPORTUNITY: 0,
      THREAT: 0,
      RISK: 0,
      ADVANTAGE: 0,
    };
    const by_status: Record<string, number> = {
      PROPOSED: 0,
      VALIDATED: 0,
      REJECTED: 0,
    };
    let total = 0;

    for (const row of rows) {
      total += row._count.id;
      if (row.category && row.category in by_category) {
        by_category[row.category] += row._count.id;
      }
      if (row.status && row.status in by_status) {
        by_status[row.status] += row._count.id;
      }
    }

    return { total, by_category, by_status };
  }

  /**
   * Lot 6 : cadres méthodologiques (PESTEL/Porter/SWOT/…) en lecture seule.
   * Seuls les insights déjà persistés avec preuves et explicitement tagués
   * apparaissent ; les facteurs vides sont déclarés comme tels.
   */
  async getMethodFrameworks(projectId: string, actorUserId: string) {
    await this.orgAccess.assertProjectRead(projectId, actorUserId);
    const insights = await this.prisma.insight.findMany({
      where: { project_id: projectId, type: 'STRATEGIC' },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: 500,
      select: {
        id: true,
        title: true,
        description: true,
        category: true,
        status: true,
        evidence_count: true,
        metadata: true,
      },
    });
    return {
      project_id: projectId,
      frameworks: buildMethodFrameworks(insights as any),
      methodological_note:
        'Classifications explicites uniquement : aucun article n’est classé automatiquement dans un cadre sans analyse de son effet sur l’organisation. Les facteurs vides signalent des données manquantes, pas des conclusions.',
    };
  }
}
