import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { describeConnectorError } from '../common/sanitize-error';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { detectEvidenceLevel } from '../source-registry/admiralty';
import { LlmProviderService } from './llm-provider.service';
import { SourceRegistryService } from '../source-registry/source-registry.service';
import { CraapPipelineBridgeService } from '../qualification/craap/craap-pipeline-bridge.service';
import { EvidenceTaggingBridgeService } from '../qualification/tagging/evidence-tagging-bridge.service';
import { evaluateQcv } from './qcv-status';
import { groupIndependentDocuments } from '../common/independence';
import {
  EnrichmentValidationError,
  PersistableEnrichmentOutput,
} from './enrichment-schema';
import { ProjectContextService } from './project-context.service';
import {
  buildContextIdSets,
  ProjectContext,
} from './project-context.types';
import {
  buildFactualExtractionPrompt,
  FACTUAL_PROMPT_VERSION,
} from './prompt-templates/factual-extraction.prompt';
import {
  buildStrategicAnalysisPrompt,
  STRATEGIC_PROMPT_VERSION,
} from './prompt-templates/strategic-analysis.prompt';
import {
  FactualCitation,
  FactualExtractionOutput,
  StrategicAnalysisOutput,
  toPersistableEnrichment,
  validateFactualExtractionOutput,
  validateStrategicAnalysisOutput,
} from './two-stage-schema';
import { findExactQuote } from './quote-verification';
import {
  getDocumentParagraphs,
  locateQuoteInParagraphs,
  ParagraphQuoteLocation,
} from '../common/paragraph-index';
import { isEnrichmentEligible } from '../qualification/qualification-review.policy';

const TWO_STAGE_PROMPT_VERSION = `${FACTUAL_PROMPT_VERSION}+${STRATEGIC_PROMPT_VERSION}`;

export interface EnrichProjectOptions {
  processedItemIds?: string[];
  triggerType?: string;
  limit?: number;
}

@Injectable()
export class AiEnrichmentService implements OnModuleInit {
  private readonly logger = new Logger(AiEnrichmentService.name);

  constructor(
    private prisma: PrismaService,
    private llm: LlmProviderService,
    private sources: SourceRegistryService,
    private projectContext: ProjectContextService,
    @Optional() private readonly craapBridge?: CraapPipelineBridgeService,
    @Optional() private readonly evidenceTaggingBridge?: EvidenceTaggingBridgeService,
  ) {}

  async onModuleInit() {
    const stale = await this.prisma.aiEnrichmentJob.updateMany({
      where: { status: 'RUNNING' },
      data: {
        status: 'FAILED',
        error: 'Serveur redémarré — enrichissement interrompu',
        finished_at: new Date(),
      },
    });
    if (stale.count > 0) {
      this.logger.warn(`${stale.count} job(s) RUNNING marqués FAILED (redémarrage serveur)`);
    }
  }

  async enrichProject(
    projectId: string,
    force = false,
    hypothesisId?: string,
    options: EnrichProjectOptions = {},
  ): Promise<any> {
    // T-5.9 — une hypothèse ciblée doit appartenir au projet (jamais de
    // confiance au paramètre client), et le filtre des plans reste scopé projet.
    let planIds: string[] = [];
    if (hypothesisId) {
      await this.assertHypothesisInProject(projectId, hypothesisId);
      const plans = await this.prisma.collectionPlan.findMany({
        where: {
          hypothesis_id: hypothesisId,
          hypothesis: { axis: { objective: { project_id: projectId } } },
        },
        select: { id: true },
      });
      planIds = plans.map((p) => p.id);
    }

    if (force) {
      // Plus aucune suppression : le ré-enrichissement crée une nouvelle version
      // et l'ancienne analyse est conservée dans EnrichedItemVersion.
    }

    let items = await this.prisma.processedItem.findMany({
      where: {
        project_id: projectId,
        ...(hypothesisId
          ? {
              OR: [
                { collection_plan_id: { in: planIds } },
                { raw_item: { collection_plan_id: { in: planIds } } },
              ],
            }
          : {}),
        ...(options.processedItemIds
          ? { id: { in: options.processedItemIds } }
          : {}),
      },
      include: { raw_item: { select: { collection_plan_id: true } } },
    });
    // P0.1 + validation humaine — seuls les documents KEEP ou REVIEW approuvés
    // par un analyste autorisé entrent dans l'enrichissement. REVIEW non validé,
    // REVIEW refusé, EXCLUDE et absence de qualification sont bloqués.
    const qualificationDecisions =
      await this.getLatestQualificationDecisions(
        projectId,
        items.map((i) => i.id),
      );
    const eligibleItems = items.filter(
      (i) => qualificationDecisions.get(i.id)?.eligible === true,
    );
    const excludedByQualification = items.length - eligibleItems.length;
    items = eligibleItems;

    // Protection contre les doubles clics / enrichissements simultanés.
    const runningJob = await this.prisma.aiEnrichmentJob.findFirst({
      where: { project_id: projectId, status: 'RUNNING' },
      select: { id: true },
    });
    if (runningJob) {
      throw new ConflictException(
        'Un enrichissement est déjà en cours pour ce projet.',
      );
    }

    if (options.limit && options.limit > 0) {
      items = items.slice(0, options.limit);
    }

    const job = await this.prisma.aiEnrichmentJob.create({
      data: {
        project_id: projectId,
        hypothesis_id: hypothesisId || null,
        status: 'RUNNING',
        trigger_type: options.triggerType || 'MANUAL',
        started_at: new Date(),
        total: items.length,
        skipped: excludedByQualification,
      },
    });

    let processed = 0,
      skipped = excludedByQualification,
      failed = 0;

    const updateJob = () =>
      this.prisma.aiEnrichmentJob.update({
        where: { id: job.id },
        data: { processed, skipped, failed },
      });

    // T-5.9 — contexte projet chargé UNE fois par job (requête imbriquée
    // unique, aucun N+1), puis réutilisé pour chaque document.
    const context =
      items.length > 0 ? await this.projectContext.build(projectId) : null;

    // Traitement par lots de 5 pour éviter le timeout
    const BATCH_SIZE = 5;
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const batch = items.slice(i, i + BATCH_SIZE);
        for (const item of batch) {
          let attemptId: string | null = null;
          try {
            if (!force) {
              const existing = await this.prisma.enrichedItem.findUnique({
                where: { processed_item_id: item.id },
              });
              if (existing) {
                skipped++;
                continue;
              }
            }

            // Traçabilité : l'article entre en PENDING, puis devient SUCCESS
            // ou FAILED_RETRYABLE / FAILED_PERMANENT selon l'erreur réelle.
            const previousAttempts = await this.prisma.enrichmentAttempt.count({
              where: { processed_item_id: item.id },
            });
            const attempt = await this.prisma.enrichmentAttempt.create({
              data: {
                job_id: job.id,
                project_id: projectId,
                processed_item_id: item.id,
                status: 'PENDING',
                attempt: previousAttempts + 1,
              },
            });
            attemptId = attempt.id;

            const planId =
              item.raw_item?.collection_plan_id || item.collection_plan_id;
            // Le plan, la question et l'hypothèse proviennent du contexte
            // chargé en une fois : aucune requête par document.
            const planEntry = planId
              ? context!.questions.find((q) => q.id === planId)
              : undefined;
            const question =
              planEntry?.question || 'Quelle est la pertinence de cet article ?';
            const resolvedHypothesisId =
              planEntry?.hypothesisId || hypothesisId || null;
            const hypothesis = resolvedHypothesisId
              ? context!.hypotheses.find((h) => h.id === resolvedHypothesisId)
                  ?.content || ''
              : '';

            const result = await this.enrichItemWithTwoStages({
              item,
              projectId,
              planId: planId || null,
              question,
              hypothesis,
              hypothesisId: resolvedHypothesisId,
              context: context!,
            });

            const saved = await this.saveEnrichment({
              item,
              parsed: result.parsed,
              rawAnalysis: result.rawAnalysis,
              projectId,
              planId: planId || null,
              hypothesisId: result.hypothesisId,
            });

            await this.prisma.enrichmentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: 'SUCCESS',
                analysis_version: saved?.analysis_version ?? null,
                error: null,
              },
            });

            if (result.hypothesisId) {
              await this.updateHypothesisEvaluation(
                result.hypothesisId,
                projectId,
              );
            }

          processed++;
          this.logger.log(`Enrichi ${processed}/${items.length - skipped}`);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const status = this.classifyAttemptError(message);
          if (attemptId) {
            await this.prisma.enrichmentAttempt
              .update({
                where: { id: attemptId },
                data: { status, error: message.slice(0, 4000) },
              })
              .catch(() => undefined);
          }
          this.logger.error(
            `Error item ${item.id} (${status}): ${message}`,
          );
          failed++;
        }
      }
      this.logger.log(
        `Batch ${Math.floor(i / BATCH_SIZE) + 1} terminé — ${processed} traités`,
      );
      await updateJob();
    }

    await this.prisma.aiEnrichmentJob.update({
      where: { id: job.id },
      data: {
        status: 'DONE',
        finished_at: new Date(),
        processed,
        skipped,
        failed,
      },
    });

    this.logger.log(`Job ${job.id} terminé — ${processed} enrichis, ${skipped} ignorés, ${failed} erreurs`);

    return { job_id: job.id, total: items.length, processed, skipped, failed };
  }

  async enrichPlan(planId: string): Promise<any> {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        hypothesis: {
          include: {
            hypothesis_perimeters: { include: { perimeter: true } },
            axis: {
              include: {
                objective: {
                  include: {
                    project: { include: { perimeters: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!plan) throw new Error('Plan introuvable');

    const projectId = plan.hypothesis?.axis?.objective?.project_id;
    if (!projectId) {
      throw new NotFoundException('Projet du plan introuvable');
    }

    const runningJob = await this.prisma.aiEnrichmentJob.findFirst({
      where: {
        status: 'RUNNING',
        OR: [{ project_id: projectId }, { plan_id: planId }],
      },
      select: { id: true },
    });
    if (runningJob) {
      throw new ConflictException(
        'Un enrichissement est déjà en cours pour ce projet.',
      );
    }

    const job = await this.prisma.aiEnrichmentJob.create({
      data: { plan_id: planId, status: 'RUNNING', started_at: new Date() },
    });

    const rawItems = await this.prisma.rawItem.findMany({
      where: { collection_plan_id: planId },
      include: { processed_item: true },
    });

    // T-5.9 — contexte du projet du plan, chargé une seule fois.
    const context =
      rawItems.length > 0 ? await this.projectContext.build(projectId) : null;

    // P0.1 — même filtre de qualification que enrichProject : KEEP uniquement.
    const qualificationDecisions =
      await this.getLatestQualificationDecisions(
        projectId,
        rawItems
          .map((r) => r.processed_item?.id)
          .filter((id): id is string => !!id),
      );

    let processed = 0,
      skipped = 0,
      failed = 0;

    for (const raw of rawItems) {
      if (!raw.processed_item) {
        skipped++;
        continue;
      }
      const item = raw.processed_item;
      if (qualificationDecisions.get(item.id)?.eligible !== true) {
        skipped++;
        continue;
      }

      try {
        const existing = await this.prisma.enrichedItem.findUnique({
          where: { processed_item_id: item.id },
        });
        if (existing) {
          skipped++;
          continue;
        }

        const planEntry = context!.questions.find((q) => q.id === planId);
        const resolvedHypothesisId =
          planEntry?.hypothesisId || plan.hypothesis_id || null;
        const hypothesis = resolvedHypothesisId
          ? context!.hypotheses.find((h) => h.id === resolvedHypothesisId)
              ?.content || plan.hypothesis?.content || ''
          : plan.hypothesis?.content || '';

        const result = await this.enrichItemWithTwoStages({
          item,
          projectId,
          planId,
          question: planEntry?.question || plan.question,
          hypothesis,
          hypothesisId: resolvedHypothesisId,
          context: context!,
        });

        await this.saveEnrichment({
          item,
          parsed: result.parsed,
          rawAnalysis: result.rawAnalysis,
          projectId,
          planId,
          hypothesisId: result.hypothesisId,
        });

        if (result.hypothesisId) {
          await this.updateHypothesisEvaluation(result.hypothesisId, projectId);
        }
        processed++;
      } catch (error) {
        this.logger.error(
          `Error enriching item ${item.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
        failed++;
      }
    }

    await this.prisma.aiEnrichmentJob.update({
      where: { id: job.id },
      data: {
        status: 'DONE',
        finished_at: new Date(),
        total: rawItems.length,
        processed,
        skipped,
        failed,
      },
    });

    return { job_id: job.id, processed, skipped, failed };
  }

  async getEnrichedItems(
    projectId: string,
    page = 1,
    limit = 20,
    filters?: { hypothesis_id?: string; impact?: string; min_score?: number },
  ) {
    const skip = (page - 1) * limit;
    const where: any = { project_id: projectId };
    if (filters?.hypothesis_id) where.hypothesis_id = filters.hypothesis_id;
    if (filters?.impact) where.hypothesis_impact = filters.impact;
    if (filters?.min_score != null) {
      where.relevance_score = { gte: filters.min_score };
    }

    const [items, total] = await Promise.all([
      this.prisma.enrichedItem.findMany({
        where,
        orderBy: { enriched_at: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.enrichedItem.count({ where }),
    ]);

    const processedIds = items.map((i) => i.processed_item_id);
    const processedItems = processedIds.length
      ? await this.prisma.processedItem.findMany({
          where: { id: { in: processedIds } },
          select: {
            id: true,
            title: true,
            source_type: true,
            source_name: true,
            source_url: true,
            article_url: true,
            content_excerpt: true,
          },
        })
      : [];
    const processedMap = Object.fromEntries(
      processedItems.map((p) => [p.id, p]),
    );

    const data = items.map((item) => ({
      ...item,
      title: processedMap[item.processed_item_id]?.title ?? null,
      source_type: processedMap[item.processed_item_id]?.source_type ?? null,
      source_name: processedMap[item.processed_item_id]?.source_name ?? null,
      processed_item: processedMap[item.processed_item_id] ?? null,
    }));

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  async getEnrichmentJobs(projectId: string, limit = 10) {
    return this.prisma.aiEnrichmentJob.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
      take: limit,
    });
  }

  async getJobById(jobId: string) {
    return this.prisma.aiEnrichmentJob.findUnique({
      where: { id: jobId },
    });
  }

  /** Résout le projet d'un plan via hypothèse → axe → objectif. */
  async getPlanProjectId(planId: string): Promise<string> {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        hypothesis: { include: { axis: { include: { objective: true } } } },
      },
    });
    if (!plan) throw new NotFoundException('Plan de collecte introuvable');
    const projectId = plan.hypothesis?.axis?.objective?.project_id;
    if (!projectId) throw new NotFoundException('Projet du plan introuvable');
    return projectId;
  }

  /** Résout le projet d'un job d'enrichissement (direct ou via son plan). */
  async getJobProjectId(jobId: string): Promise<string> {
    const job = await this.prisma.aiEnrichmentJob.findUnique({
      where: { id: jobId },
      select: { project_id: true, plan_id: true },
    });
    if (!job) throw new NotFoundException('Job introuvable');
    if (job.project_id) return job.project_id;
    if (job.plan_id) return this.getPlanProjectId(job.plan_id);
    throw new NotFoundException('Projet du job introuvable');
  }

  async cancelJob(jobId: string) {
    const job = await this.prisma.aiEnrichmentJob.findUnique({ where: { id: jobId } });
    if (!job) throw new Error('Job introuvable');
    return this.prisma.aiEnrichmentJob.update({
      where: { id: jobId },
      data: { status: 'CANCELLED', finished_at: new Date() },
    });
  }

  async getHypothesisEvaluations(projectId: string) {
    return this.prisma.hypothesisEvaluation.findMany({
      where: { project_id: projectId },
      orderBy: { last_evaluated: 'desc' },
    });
  }

  /**
   * Lot 4 (étape E du brief analyse) : vue complète d'une hypothèse.
   *
   * Réutilise l'évaluation QCV stockée (source de vérité, jamais recalculée
   * ni écrasée ici) et les preuves vérifiées existantes. L'historique est
   * reconstruit de façon déterministe en réappliquant `evaluateQcv` aux
   * preuves vérifiées groupées par `analysis_version` : aucune migration,
   * aucune modification du moteur QCV.
   */
  async getHypothesisEvaluationDetail(projectId: string, hypothesisId: string) {
    const evaluation = await this.prisma.hypothesisEvaluation.findUnique({
      where: { hypothesis_id: hypothesisId },
    });
    if (!evaluation || evaluation.project_id !== projectId) {
      throw new NotFoundException('Évaluation hypothèse introuvable pour ce projet');
    }

    const cfg = await this.sources.getQcvConfig(projectId);
    const minRelevance = Number.isFinite(cfg.minRelevance)
      ? cfg.minRelevance
      : 0.5;
    const evidences = await this.prisma.evidence.findMany({
      where: { project_id: projectId, hypothesis_id: hypothesisId, verified: true },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });

    const isExploitable = (ev: any) =>
      Number(ev.relevance ?? 0) >= minRelevance && Number(ev.weight) > 0;

    const serialize = (ev: any) => ({
      id: ev.id,
      claim: ev.claim,
      quote: ev.quote,
      polarity: ev.polarity,
      reliability_grade: ev.reliability_grade || 'UNKNOWN',
      relevance: Number(ev.relevance ?? 0),
      weight: Number(ev.weight ?? 0),
      source_url: ev.source_url ?? null,
      independence_key: ev.independence_key ?? null,
      is_official: ev.is_official ?? null,
      analysis_version: ev.analysis_version,
      exploitable: isExploitable(ev),
      created_at: ev.created_at,
    });

    const exploitable = evidences.filter(isExploitable);
    const byPolarity = {
      SUPPORT: exploitable.filter((e) => e.polarity === 'SUPPORT').map(serialize),
      CONTRADICT: exploitable.filter((e) => e.polarity === 'CONTRADICT').map(serialize),
      NEUTRAL: exploitable.filter((e) => e.polarity === 'NEUTRAL').map(serialize),
    };

    const gaps: string[] = [];
    if (evidences.length === 0) {
      gaps.push('Aucune preuve vérifiée rattachée à cette hypothèse : collecte et enrichissement requis.');
    }
    if (exploitable.length === 0 && evidences.length > 0) {
      gaps.push(`Aucune preuve exploitable (seuil de pertinence projet : ${minRelevance}).`);
    }
    if (byPolarity.SUPPORT.length > 0 && byPolarity.CONTRADICT.length > 0) {
      gaps.push('Contradiction active entre preuves favorables et défavorables : les deux positions sont conservées, arbitrage analyste requis.');
    }
    const unknownCount = exploitable.filter(
      (e) => (e.reliability_grade || 'UNKNOWN') === 'UNKNOWN',
    ).length;
    if (unknownCount > 0) {
      gaps.push(`${unknownCount} preuve(s) exploitable(s) proviennent de sources à fiabilité inconnue (UNKNOWN).`);
    }
    if (evaluation.independent_evidence_count < 2) {
      gaps.push(`Corroboration insuffisante : ${evaluation.independent_evidence_count} source(s) indépendante(s) exploitable(s) selon le QCV stocké.`);
    }

    // Historique reconstruit par version d'analyse (lecture seule).
    const byVersion = new Map<number, any[]>();
    for (const ev of evidences) {
      const v = ev.analysis_version || 1;
      const arr = byVersion.get(v) ?? [];
      arr.push(ev);
      byVersion.set(v, arr);
    }
    const groupKeys = await this.documentGroupKeys(evidences);

    const history = [...byVersion.entries()]
      .sort(([a], [b]) => a - b)
      .map(([version, rows]) => {
        const outcome = evaluateQcv(
          rows.map((ev: any) => ({
            polarity: ev.polarity,
            weight: Number(ev.weight) || 0,
            relevance: ev.relevance,
            independence_key: groupKeys.get(ev.enriched_item_id) ?? ev.independence_key,
            quote_hash: ev.quote_hash,
            is_official: ev.is_official,
            reliability_grade: ev.reliability_grade,
          })),
          cfg,
        );
        return {
          analysis_version: version,
          status: outcome.status,
          status_reason: outcome.statusReason,
          weighted_score: outcome.weightedScore,
          evidence_count: outcome.evidenceCount,
          exploitable_evidence_count: outcome.exploitableCount,
          excluded_low_relevance_count: outcome.excludedLowRelevance,
          support_count: outcome.supportCount,
          against_count: outcome.againstCount,
          neutral_count: outcome.neutralCount,
          independent_evidence_count: outcome.independentCount,
        };
      });

    return {
      evaluation,
      min_relevance: minRelevance,
      verified_evidence_count: evidences.length,
      exploitable_evidence_count: exploitable.length,
      excluded_low_relevance_count: evidences.length - exploitable.length,
      evidence_by_polarity: byPolarity,
      gaps,
      history,
      history_note:
        'Historique reconstruit en lecture seule par application déterministe du QCV aux preuves vérifiées de chaque version d’analyse. L’évaluation stockée ci-dessus reste la source de vérité pour le statut courant.',
    };
  }

  async getEnrichmentStats(projectId: string) {
    const items = await this.prisma.enrichedItem.findMany({
      where: { project_id: projectId },
    });
    const total = items.length;
    const sentiments = { POSITIF: 0, NEGATIF: 0, NEUTRE: 0 };
    const impacts: Record<string, number> = {};
    let totalRelevance = 0;
    let totalConfidence = 0;
    let confidenceCount = 0;

    for (const item of items) {
      if (item.sentiment && sentiments[item.sentiment] !== undefined)
        sentiments[item.sentiment]++;
      if (item.hypothesis_impact)
        impacts[item.hypothesis_impact] =
          (impacts[item.hypothesis_impact] || 0) + 1;
      if (item.relevance_score) totalRelevance += item.relevance_score;
      if (item.confidence_score != null) {
        totalConfidence += item.confidence_score;
        confidenceCount++;
      }
    }

    const hypothesisEvaluations =
      await this.prisma.hypothesisEvaluation.findMany({
        where: { project_id: projectId },
      });

    return {
      total,
      total_enriched: total,
      avg_relevance:
        total > 0 ? Math.round((totalRelevance / total) * 100) / 100 : 0,
      avg_confidence:
        confidenceCount > 0
          ? Math.round((totalConfidence / confidenceCount) * 100) / 100
          : 0,
      hypotheses_evaluated: hypothesisEvaluations.length,
      model_used: process.env.OLLAMA_MODEL || 'mistral',
      sentiments,
      impacts,
      by_impact: impacts,
      hypothesis_evaluations: hypothesisEvaluations,
    };
  }

  // ─── Persistance versionnée + preuves vérifiées ────────────────────────────

  private normalizePolarity(value: any): 'SUPPORT' | 'CONTRADICT' | 'NEUTRAL' {
    const v = String(value || '').toUpperCase();
    if (v.startsWith('SUPP') || v === 'APPUIE') return 'SUPPORT';
    if (v.startsWith('CONTRA') || v === 'REFUTE' || v === 'CONTREDIT')
      return 'CONTRADICT';
    return 'NEUTRAL';
  }

  private domainOf(url?: string | null): string | null {
    if (!url) return null;
    try {
      return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return null;
    }
  }

  /** Une erreur réseau/quota est temporaire ; un contenu invalide ne l'est pas. */
  private classifyAttemptError(
    message: string,
  ): 'FAILED_RETRYABLE' | 'FAILED_PERMANENT' {
    const retryable =
      /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|EPIPE|socket hang up|timed? ?out|network|429|rate.?limit|502|503|504|temporar/i.test(
        message,
      );
    return retryable ? 'FAILED_RETRYABLE' : 'FAILED_PERMANENT';
  }

  /**
   * Relance uniquement les échecs temporaires. Ne retraite jamais un article
   * déjà réussi (aucune version 3 inutile), sauf nouvel échec postérieur.
   */
  async retryFailed(projectId: string, hypothesisId?: string, limit?: number) {
    const failed = await this.prisma.enrichmentAttempt.findMany({
      where: { project_id: projectId, status: 'FAILED_RETRYABLE' },
      orderBy: { created_at: 'desc' },
      select: { processed_item_id: true, created_at: true },
    });

    if (failed.length === 0) {
      return {
        job_id: null,
        total: 0,
        processed: 0,
        skipped: 0,
        failed: 0,
        message: 'Aucun échec temporaire à relancer.',
      };
    }

    const latestFail = new Map<string, Date>();
    for (const f of failed) {
      if (!latestFail.has(f.processed_item_id)) {
        latestFail.set(f.processed_item_id, f.created_at);
      }
    }
    const ids = [...latestFail.keys()];
    const successes = await this.prisma.enrichmentAttempt.findMany({
      where: { processed_item_id: { in: ids }, status: 'SUCCESS' },
      select: { processed_item_id: true, created_at: true },
    });

    const toRetry = ids.filter((id) => {
      const lastSuccess = successes
        .filter((s) => s.processed_item_id === id)
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
      return (
        !lastSuccess ||
        lastSuccess.created_at.getTime() < latestFail.get(id)!.getTime()
      );
    });

    if (toRetry.length === 0) {
      return {
        job_id: null,
        total: 0,
        processed: 0,
        skipped: 0,
        failed: 0,
        message: 'Tous les échecs ont déjà été repris avec succès.',
      };
    }

    return this.enrichProject(projectId, true, hypothesisId, {
      processedItemIds: toRetry,
      triggerType: 'RETRY',
      limit,
    });
  }

  /** Dernier état connu de chaque article — aucun état implicite. */
  async getAttemptSummary(projectId: string) {
    const attempts = await this.prisma.enrichmentAttempt.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
    });
    const latest = new Map<string, (typeof attempts)[number]>();
    for (const a of attempts) {
      if (!latest.has(a.processed_item_id)) latest.set(a.processed_item_id, a);
    }
    const counts: Record<string, number> = {
      SUCCESS: 0,
      FAILED_RETRYABLE: 0,
      FAILED_PERMANENT: 0,
      PENDING: 0,
    };
    for (const a of latest.values()) {
      counts[a.status] = (counts[a.status] || 0) + 1;
    }
    return { total: latest.size, counts, items: [...latest.values()] };
  }

  /**
   * Règle centrale d'éligibilité à l'enrichissement, par document :
   *  - KEEP : éligible ;
   *  - REVIEW : éligible seulement si la dernière décision humaine portant sur
   *    la qualification courante est APPROVED ;
   *  - REVIEW refusé, EXCLUDE, absence de qualification : bloqué.
   * Un document absent de la map n'a aucune qualification : il est bloqué.
   */
  private async getLatestQualificationDecisions(
    projectId: string,
    processedItemIds: string[],
  ): Promise<
    Map<
      string,
      { decision: string; qualificationId: string; eligible: boolean }
    >
  > {
    const decisions = new Map<
      string,
      { decision: string; qualificationId: string; eligible: boolean }
    >();
    if (processedItemIds.length === 0) return decisions;

    const rows = await this.prisma.documentQualification.findMany({
      where: {
        project_id: projectId,
        processed_item_id: { in: processedItemIds },
        superseded_by: { none: {} },
      },
      select: {
        id: true,
        processed_item_id: true,
        decision: true,
        evaluated_at: true,
        created_at: true,
      },
      orderBy: [{ evaluated_at: 'desc' }, { created_at: 'desc' }],
    });

    const latestByItem = new Map<
      string,
      { id: string; decision: string }
    >();
    for (const row of rows) {
      if (!latestByItem.has(row.processed_item_id)) {
        latestByItem.set(row.processed_item_id, {
          id: row.id,
          decision: row.decision,
        });
      }
    }

    const currentIds = [...latestByItem.values()].map((row) => row.id);
    const reviews = currentIds.length
      ? await this.prisma.documentQualificationReview.findMany({
          where: {
            project_id: projectId,
            qualification_id: { in: currentIds },
          },
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          select: {
            qualification_id: true,
            decision: true,
          },
        })
      : [];
    const latestReviewByQualification = new Map<
      string,
      { decision: 'APPROVED' | 'REJECTED'; qualification_id: string }
    >();
    for (const review of reviews) {
      if (!latestReviewByQualification.has(review.qualification_id)) {
        latestReviewByQualification.set(review.qualification_id, {
          decision: review.decision as 'APPROVED' | 'REJECTED',
          qualification_id: review.qualification_id,
        });
      }
    }

    for (const [itemId, current] of latestByItem) {
      const latestReview =
        latestReviewByQualification.get(current.id) ?? null;
      decisions.set(itemId, {
        decision: current.decision,
        qualificationId: current.id,
        eligible: isEnrichmentEligible({
          automaticDecision: current.decision,
          currentQualificationId: current.id,
          latestReview,
        }),
      });
    }
    return decisions;
  }

  /**
   * T-5.9 — un identifiant d'hypothèse fourni par le client doit appartenir au
   * projet demandé. On ne fait jamais confiance à l'identifiant reçu.
   */
  private async assertHypothesisInProject(
    projectId: string,
    hypothesisId: string,
  ): Promise<void> {
    const found = await this.prisma.projectHypothesis.findFirst({
      where: {
        id: hypothesisId,
        axis: { objective: { project_id: projectId } },
      },
      select: { id: true },
    });
    if (!found) {
      throw new BadRequestException(
        "L'hypothèse ciblée n'appartient pas au projet",
      );
    }
  }

  /**
   * T-5.9 — chaîne à deux étages pour un document :
   *   Prompt 1 (faits + citations) → validation stricte → vérification backend
   *   des citations → Prompt 2 (analyse stratégique sur les seuls faits
   *   vérifiés) → validation stricte → objet persistable.
   *
   * Toute sortie invalide lève une `EnrichmentValidationError` : l'appelant
   * trace l'échec et n'écrit aucune analyse.
   */
  private async enrichItemWithTwoStages(params: {
    item: any;
    projectId: string;
    planId: string | null;
    question: string;
    hypothesis: string;
    hypothesisId: string | null;
    context: ProjectContext;
  }): Promise<{
    parsed: PersistableEnrichmentOutput;
    rawAnalysis: {
      factual: FactualExtractionOutput;
      strategic: StrategicAnalysisOutput;
    };
    hypothesisId: string | null;
    verifiedCount: number;
    rejectedCount: number;
  }> {
    const { item, planId, question, hypothesis, context } = params;
    const ids = buildContextIdSets(context);
    const content = item.content_clean || item.content_excerpt || '';

    // T-5.10 — index de paragraphes : index stocké s'il est cohérent, sinon
    // recalcul à la volée. Les documents déjà traités restent exploitables.
    const paragraphIndex = getDocumentParagraphs(content, item.metadata).index;

    // A2 — lecture facultative du verdict CRAAP EFFECTIF (non bloquante).
    // Incertitude représentée explicitement ; aucun gate, aucun score fusionné.
    let craapHint = null;
    if (this.craapBridge) {
      try {
        craapHint = await this.craapBridge.getEffectiveContextHint(
          params.projectId,
          item.id,
        );
      } catch (error) {
        this.logger.warn(
          `[CRAAP] contexte non disponible pour ${item.id} : ${describeConnectorError(error, { projectId: params.projectId })}`,
        );
      }
    }

    const contextText = this.projectContext.serialize(context, {
      hypothesisId: params.hypothesisId,
      questionId: planId,
      craapHint,
    });

    // ── Étage 1 : faits et citations exactes ────────────────────────────────
    const factualPrompt = buildFactualExtractionPrompt({
      contextText,
      title: item.title || '',
      content,
      sourceName: item.source_name || null,
      sourceUrl: item.article_url || item.source_url || null,
      publishedAt: item.published_at
        ? new Date(item.published_at).toISOString()
        : null,
      collectedAt: item.processed_at
        ? new Date(item.processed_at).toISOString()
        : null,
      question,
      hypothesis,
      hypothesisId: params.hypothesisId,
      questionId: planId,
    });

    const factualRaw = await this.llm.generate(factualPrompt);
    const factualParsed = this.llm.parseJsonResponse(factualRaw);
    if (!factualParsed) {
      throw new EnrichmentValidationError([
        'étage 1: réponse JSON invalide ou vide',
      ]);
    }
    const factual = validateFactualExtractionOutput(factualParsed, ids);

    // Vérification backend : seules les citations retrouvées mot pour mot dans
    // le document poursuivent la chaîne. Une citation inventée est écartée.
    const verifiedCitations: Array<
      FactualCitation & { paragraph?: ParagraphQuoteLocation }
    > = [];
    let rejectedCount = 0;
    for (const citation of factual.citations) {
      const found = findExactQuote(content, citation.quote);
      if (!found) {
        rejectedCount++;
        continue;
      }
      // T-5.10 — rattache la citation vérifiée à son paragraphe. Une citation
      // non retrouvée n'a déjà pas de paragraphe (elle est rejetée ci-dessus).
      const paragraph = paragraphIndex
        ? locateQuoteInParagraphs(content, found, paragraphIndex.paragraphs)
        : null;
      verifiedCitations.push({
        ...citation,
        quote: found,
        ...(paragraph ? { paragraph } : {}),
      });
    }
    const verifiedFactIds = new Set(verifiedCitations.map((c) => c.factId));
    const verifiedFacts = factual.facts.filter((f) =>
      verifiedFactIds.has(f.id),
    );

    if (rejectedCount > 0) {
      this.logger.warn(
        `Item ${item.id}: ${rejectedCount} citation(s) rejetée(s) à l'étage 1`,
      );
    }

    // ── Étage 2 : analyse stratégique sur les faits vérifiés uniquement ─────
    let strategic: StrategicAnalysisOutput;
    if (verifiedFactIds.size === 0) {
      // Aucun fait vérifié : pas d'appel LLM, pas de conclusion inventée.
      // La sortie est déterministe et passe la validation (evidence_sufficient=false).
      strategic = {
        analysis: {
          summary:
            "Aucune citation vérifiable n'a pu être confirmée dans le document : aucune conclusion stratégique fiable ne peut être produite.",
          meaning:
            "Le document ne fournit pas de preuve exploitable pour le projet dans ce contexte.",
          trend: null,
          consequences: [],
          objectiveIds: [],
          hypothesisIds: [],
          questionIds: [],
        },
        opportunities: [],
        threats: [],
        risks: [],
        advantages: [],
        recommendations: [],
        sentiment: 'NEUTRE',
        relevance_score: 0,
        hypothesis_impact: 'NEEDS_MORE_RESEARCH',
        confidence_score: null,
        evidence_sufficient: false,
      };
    } else {
      const strategicPrompt = buildStrategicAnalysisPrompt({
        contextText,
        question,
        hypothesis,
        facts: verifiedFacts,
        citations: verifiedCitations,
        limits: factual.limits,
      });

      const strategicRaw = await this.llm.generate(strategicPrompt);
      const strategicParsed = this.llm.parseJsonResponse(strategicRaw);
      if (!strategicParsed) {
        throw new EnrichmentValidationError([
          'étage 2: réponse JSON invalide ou vide',
        ]);
      }
      strategic = validateStrategicAnalysisOutput(strategicParsed, {
        verifiedFactIds,
        ids,
      });
    }

    const parsed = toPersistableEnrichment(
      factual,
      strategic,
      verifiedCitations.map((c) => ({
        factId: c.factId,
        quote: c.quote,
        polarity: c.polarity,
      })),
    );

    return {
      parsed,
      rawAnalysis: {
        factual: { ...factual, citations: verifiedCitations },
        strategic,
      },
      hypothesisId: params.hypothesisId,
      verifiedCount: verifiedCitations.length,
      rejectedCount,
    };
  }

  private async saveEnrichment(params: {
    item: any;
    parsed: PersistableEnrichmentOutput;
    rawAnalysis?: unknown;
    projectId: string;
    planId: string | null;
    hypothesisId: string | null;
  }) {
    const { item, parsed, rawAnalysis, projectId, planId, hypothesisId } =
      params;

    const existing = await this.prisma.enrichedItem.findUnique({
      where: { processed_item_id: item.id },
    });
    // E7 — l'ancienne hypothèse est capturée AVANT l'upsert qui écrase
    // `EnrichedItem.hypothesis_id`. Aucune preuve historique n'est déplacée ni
    // supprimée : le recalcul se contente de relire les preuves rattachées.
    const previousHypothesisId = existing?.hypothesis_id ?? null;
    const nextVersion = existing ? existing.analysis_version + 1 : 1;

    // Conserver l'ancienne analyse avant écrasement (aucune donnée perdue).
    if (existing) {
      await this.prisma.enrichedItemVersion.upsert({
        where: {
          processed_item_id_analysis_version: {
            processed_item_id: existing.processed_item_id,
            analysis_version: existing.analysis_version,
          },
        },
        create: {
          processed_item_id: existing.processed_item_id,
          project_id: existing.project_id,
          hypothesis_id: existing.hypothesis_id,
          analysis_version: existing.analysis_version,
          payload: JSON.parse(JSON.stringify(existing)),
        },
        update: {},
      });
    }

    const data = {
      processed_item_id: item.id,
      project_id: projectId,
      collection_plan_id: planId,
      hypothesis_id: hypothesisId,
      answer: parsed.answer,
      summary: parsed.summary,
      entities: parsed.entities,
      topics: parsed.topics,
      sentiment: parsed.sentiment,
      relevance_score: parsed.relevance_score,
      hypothesis_impact: parsed.hypothesis_impact,
      confidence_score: parsed.confidence_score,
      // Deux étages validés (faits + citations vérifiées + analyse) stockés
      // pour audit. Aucune sortie non validée n'arrive ici.
      raw_response: (rawAnalysis ?? parsed) as any,
      model_used: this.llm.primaryModel,
      prompt_version: TWO_STAGE_PROMPT_VERSION,
      analysis_version: nextVersion,
    };

    const saved = await this.prisma.enrichedItem.upsert({
      where: { processed_item_id: item.id },
      create: data,
      update: data,
    });

    if (hypothesisId) {
      await this.saveEvidence(saved, item, parsed, nextVersion);

      // B2 — étiquetage P9 automatique APRÈS persistance des Evidence.
      // Non bloquant : aucune erreur de tagging ne peut altérer QCV, Insight
      // ni l'EnrichedItem déjà enregistré. Aucune auto-validation.
      if (this.evidenceTaggingBridge) {
        try {
          const persisted = await this.prisma.evidence.findMany({
            where: {
              project_id: projectId,
              enriched_item_id: saved.id,
              analysis_version: nextVersion,
            },
            select: { id: true },
          });
          if (persisted.length > 0) {
            await this.evidenceTaggingBridge.tagPersistedEvidence(
              projectId,
              persisted.map((row) => row.id),
            );
          }
        } catch (error) {
          this.logger.warn(
            `[P9] étiquetage automatique échoué pour ${saved.id} : ${describeConnectorError(error, { projectId })}`,
          );
        }
      }
    }

    // E7 — véritable réaffectation : l'élément appartenait à une autre
    // hypothèse. L'ancienne évaluation est recalculée sans utiliser la nouvelle
    // version (l'élément n'est plus rattaché à l'ancienne hypothèse), et la
    // nouvelle l'est par l'appelant après retour (une seule fois par côté).
    if (
      previousHypothesisId &&
      previousHypothesisId !== (hypothesisId ?? null)
    ) {
      await this.updateHypothesisEvaluation(previousHypothesisId, projectId);
    }

    return saved;
  }

  private async saveEvidence(
    enriched: any,
    item: any,
    parsed: PersistableEnrichmentOutput,
    analysisVersion: number,
  ) {
    const content = item.content_clean || item.content_excerpt || '';
    const candidates = parsed.evidence.slice(0, 8);

    // La sortie est déjà validée : la note est un nombre fini dans [0, 1].
    const relevance = parsed.relevance_score;
    const sourceUrl = item.article_url || item.source_url || null;
    // Fiabilité lue dans le registre (override projet → global → UNKNOWN).
    const source = await this.sources.resolveForUrl(
      sourceUrl,
      enriched.project_id,
    );
    const reliability = source.score;
    const independenceKey =
      this.domainOf(sourceUrl) || item.source_name || null;
    const evidenceLevel = detectEvidenceLevel({
      sourceCategory: source.category,
      isOfficial: source.is_official,
      sourceUrl,
      content,
    });

    // T-5.10 — index de paragraphes (stocké s'il est cohérent, sinon recalcul).
    // Il sert à localiser chaque citation vérifiée sans réécrire le document.
    const paragraphIndex = getDocumentParagraphs(content, item.metadata).index;

    const rows: any[] = [];
    let rejected = 0;
    for (const candidate of candidates) {
      const quote = findExactQuote(content, String(candidate?.quote || ''));
      if (!quote) {
        rejected++;
        continue;
      }
      // Offsets absolus de la citation (aucune page inventée : null si inconnue).
      const location = paragraphIndex
        ? locateQuoteInParagraphs(content, quote, paragraphIndex.paragraphs)
        : null;
      const claim =
        String(candidate?.claim || '').trim().slice(0, 2000) || quote;
      rows.push({
        enriched_item_id: enriched.id,
        hypothesis_id: enriched.hypothesis_id,
        project_id: enriched.project_id,
        analysis_version: analysisVersion,
        claim,
        quote,
        quote_hash: createHash('sha256').update(quote).digest('hex'),
        polarity: this.normalizePolarity(candidate?.polarity),
        weight: reliability * relevance,
        reliability,
        reliability_grade: source.grade,
        relevance,
        verified: true,
        evidence_level: evidenceLevel.level,
        level_rationale: evidenceLevel.rationale,
        source_url: sourceUrl,
        independence_key: independenceKey,
        source_registry_id: source.registry_id,
        registry_version: source.version,
        source_category: source.category,
        is_official: source.is_official,
        reliability_evaluated_at: source.evaluated_at || new Date(),
        ...(location
          ? {
              paragraph_index: location.paragraphIndex,
              char_start: location.charStart,
              char_end: location.charEnd,
              page_number: location.pageNumber,
            }
          : {}),
      });
    }

    if (rows.length > 0) {
      await this.prisma.evidence.createMany({
        data: rows,
        skipDuplicates: true,
      });
    }
    if (rejected > 0) {
      this.logger.warn(
        `Item ${item.id}: ${rejected} citation(s) rejetée(s) — introuvable(s) dans le texte`,
      );
    }
    return { accepted: rows.length, rejected };
  }

  /**
   * Clé d'indépendance par élément enrichi selon la règle commune. Calculée à
   * la lecture : les preuves stockées ne sont pas modifiées.
   */
  private async documentGroupKeys(evidence: { enriched_item_id: string }[]) {
    const keys = new Map<string, string>();
    const ids = [...new Set(evidence.map((ev) => ev.enriched_item_id))];
    if (!ids.length) return keys;
    const enriched =
      (await this.prisma.enrichedItem.findMany({
        where: { id: { in: ids } },
        select: { id: true, processed_item_id: true },
      })) ?? [];
    const documents =
      (await this.prisma.processedItem?.findMany({
        where: { id: { in: enriched.map((e) => e.processed_item_id) } },
        select: {
          id: true,
          article_url: true,
          source_url: true,
          source_name: true,
          title: true,
          content_clean: true,
          content_excerpt: true,
        },
      })) ?? [];
    const { groupOf } = groupIndependentDocuments(
      documents.map((d) => ({
        id: d.id,
        articleUrl: d.article_url,
        sourceUrl: d.source_url,
        sourceName: d.source_name,
        title: d.title,
        content: d.content_clean || d.content_excerpt,
      })),
    );
    for (const item of enriched) {
      const group = groupOf.get(item.processed_item_id);
      if (group) keys.set(item.id, `grp:${group}`);
    }
    return keys;
  }

  private async updateHypothesisEvaluation(
    hypothesisId: string,
    projectId: string,
  ) {
    const enriched = await this.prisma.enrichedItem.findMany({
      where: { hypothesis_id: hypothesisId, project_id: projectId },
    });

    // Ne retenir que la version la plus récente de chaque analyse.
    const latestByEnrichedId = new Map<string, number>();
    for (const item of enriched) {
      latestByEnrichedId.set(item.id, item.analysis_version || 1);
    }
    const maxAnalysisVersion = enriched.reduce(
      (max, item) => Math.max(max, item.analysis_version || 1),
      1,
    );

    const allEvidence = await this.prisma.evidence.findMany({
      where: { hypothesis_id: hypothesisId, project_id: projectId, verified: true },
    });
    const evidence = allEvidence.filter(
      (ev) =>
        latestByEnrichedId.get(ev.enriched_item_id) === ev.analysis_version,
    );

    const qcvConfig = await this.sources.getQcvConfig(projectId);

    const documentGroups = await this.documentGroupKeys(evidence);

    // Le calcul est isolé dans une fonction pure (voir qcv-status.ts) afin
    // d'être testé sans base et sans créer de fausses preuves.
    const outcome = evaluateQcv(
      evidence.map((ev) => ({
        polarity: ev.polarity,
        weight: Number(ev.weight) || 0,
        relevance: ev.relevance,
        independence_key: documentGroups.get(ev.enriched_item_id) ?? ev.independence_key,
        quote_hash: ev.quote_hash,
        is_official: ev.is_official,
        reliability_grade: ev.reliability_grade,
      })),
      qcvConfig,
    );
    const support_count = outcome.supportCount;
    const against_count = outcome.againstCount;
    const neutral_count = outcome.neutralCount;
    const evidence_count = outcome.evidenceCount;
    const independentCount = outcome.independentCount;
    const weightedScore = outcome.weightedScore;
    const status = outcome.status;
    const statusReason = outcome.statusReason;
    const avgConf =
      enriched.reduce((acc, e) => acc + (e.confidence_score || 0), 0) /
      (enriched.length || 1);

    // `confidence` conserve la confiance moyenne du LLM pour audit interne.
    // Elle n'entre jamais dans le statut QCV et n'est plus affichée comme un
    // niveau de soutien (E1).

    const data = {
      status,
      confidence: avgConf,
      evidence_count,
      support_count,
      against_count,
      neutral_count,
      weighted_score: weightedScore,
      status_reason: statusReason,
      verified_evidence_count: evidence_count,
      exploitable_evidence_count: outcome.exploitableCount,
      excluded_low_relevance_count: outcome.excludedLowRelevance,
      independent_evidence_count: independentCount,
      analysis_version: maxAnalysisVersion,
      last_evaluated: new Date(),
    };

    await this.prisma.hypothesisEvaluation.upsert({
      where: { hypothesis_id: hypothesisId },
      create: { hypothesis_id: hypothesisId, project_id: projectId, ...data },
      update: data,
    });
  }
}
