import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { LlmProviderService } from './llm-provider.service';
import {
  buildEnrichmentPrompt,
  ENRICHMENT_PROMPT_VERSION,
} from './prompt-templates/enrichment.prompt';
import { SourceRegistryService } from '../source-registry/source-registry.service';
import { evaluateQcv } from './qcv-status';
import {
  EnrichmentOutput,
  validateEnrichmentOutput,
} from './enrichment-schema';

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
    // Si une hypothèse est ciblée, restreindre le périmètre à ses plans de collecte.
    let planIds: string[] = [];
    if (hypothesisId) {
      const plans = await this.prisma.collectionPlan.findMany({
        where: { hypothesis_id: hypothesisId },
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
      },
    });

    let processed = 0,
      skipped = 0,
      failed = 0;

    const updateJob = () =>
      this.prisma.aiEnrichmentJob.update({
        where: { id: job.id },
        data: { processed, skipped, failed },
      });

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
            let question = 'Quelle est la pertinence de cet article ?';
            let hypothesis = '';
            let perimeters: string[] = [];
            let resolvedHypothesisId: string | null = hypothesisId || null;

            if (planId) {
              const plan = await this.prisma.collectionPlan.findUnique({
                where: { id: planId },
                include: {
                  hypothesis: {
                    include: {
                      hypothesis_perimeters: {
                        include: { perimeter: true },
                      },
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
              if (plan) {
                question = plan.question;
                hypothesis = plan.hypothesis?.content || '';
                const hypothesisPerimeters =
                  plan.hypothesis?.hypothesis_perimeters
                    ?.map((hp) => hp.perimeter?.name || '')
                    .filter(Boolean) || [];
                const projectPerimeters =
                  plan.hypothesis?.axis?.objective?.project?.perimeters
                    ?.map((p) => p.name || '')
                    .filter(Boolean) || [];
                perimeters = Array.from(
                  new Set([...hypothesisPerimeters, ...projectPerimeters]),
                );
                resolvedHypothesisId =
                  plan.hypothesis_id || resolvedHypothesisId;
              }
            }

            const prompt = buildEnrichmentPrompt({
              question,
              hypothesis,
              perimeters,
              content: item.content_clean || item.content_excerpt || '',
              title: item.title || '',
            });

            const raw = await this.llm.generate(prompt);
            const parsed = this.llm.parseJsonResponse(raw);
            if (!parsed) {
              await this.prisma.enrichmentAttempt.update({
                where: { id: attempt.id },
                data: {
                  status: 'FAILED_PERMANENT',
                  error: 'Réponse LLM non exploitable (JSON invalide)',
                },
              });
              failed++;
              continue;
            }

            // Validation stricte : aucune analyse partielle/mal typée n'est
            // stockée. Une sortie invalide est tracée et l'item échoue.
            let validated: EnrichmentOutput;
            try {
              validated = validateEnrichmentOutput(parsed);
            } catch (validationError) {
              const message =
                validationError instanceof Error
                  ? validationError.message
                  : String(validationError);
              await this.prisma.enrichmentAttempt.update({
                where: { id: attempt.id },
                data: {
                  status: 'FAILED_PERMANENT',
                  error: message.slice(0, 4000),
                },
              });
              this.logger.error(
                `Sortie LLM invalide pour l'item ${item.id}: ${message}`,
              );
              failed++;
              continue;
            }

            const saved = await this.saveEnrichment({
              item,
              parsed: validated,
              projectId,
              planId: planId || null,
              hypothesisId: resolvedHypothesisId,
            });

            await this.prisma.enrichmentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: 'SUCCESS',
                analysis_version: saved?.analysis_version ?? null,
                error: null,
              },
            });

            if (resolvedHypothesisId) {
              await this.updateHypothesisEvaluation(
                resolvedHypothesisId,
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

    const hypothesisPerimeters =
      plan.hypothesis?.hypothesis_perimeters
        ?.map((hp) => hp.perimeter?.name || '')
        .filter(Boolean) || [];
    const projectPerimeters =
      plan.hypothesis?.axis?.objective?.project?.perimeters
        ?.map((p) => p.name || '')
        .filter(Boolean) || [];
    const perimeters = Array.from(
      new Set([...hypothesisPerimeters, ...projectPerimeters]),
    );

    const job = await this.prisma.aiEnrichmentJob.create({
      data: { plan_id: planId, status: 'RUNNING', started_at: new Date() },
    });

    const rawItems = await this.prisma.rawItem.findMany({
      where: { collection_plan_id: planId },
      include: { processed_item: true },
    });

    let processed = 0,
      skipped = 0,
      failed = 0;

    for (const raw of rawItems) {
      if (!raw.processed_item) {
        skipped++;
        continue;
      }
      const item = raw.processed_item;

      try {
        const existing = await this.prisma.enrichedItem.findUnique({
          where: { processed_item_id: item.id },
        });
        if (existing) {
          skipped++;
          continue;
        }

        const prompt = buildEnrichmentPrompt({
          question: plan.question,
          hypothesis: plan.hypothesis?.content || '',
          perimeters,
          content: item.content_clean || item.content_excerpt || '',
          title: item.title || '',
        });

        const rawResp = await this.llm.generate(prompt);
        const parsed = this.llm.parseJsonResponse(rawResp);
        if (!parsed) {
          failed++;
          continue;
        }

        let validated: EnrichmentOutput;
        try {
          validated = validateEnrichmentOutput(parsed);
        } catch (validationError) {
          this.logger.error(
            `Sortie LLM invalide pour l'item ${item.id}: ${
              validationError instanceof Error
                ? validationError.message
                : String(validationError)
            }`,
          );
          failed++;
          continue;
        }

        await this.saveEnrichment({
          item,
          parsed: validated,
          projectId: item.project_id,
          planId,
          hypothesisId: plan.hypothesis_id || null,
        });

        if (plan.hypothesis_id) {
          await this.updateHypothesisEvaluation(
            plan.hypothesis_id,
            item.project_id,
          );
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

  private normalizeForMatch(value: string): string {
    return (value || '')
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /**
   * Retrouve la citation exacte dans le texte source.
   * Retourne le fragment original (espaces conservés) ou null si la citation
   * a été reformulée, traduite ou inventée. C'est le garde-fou anti-hallucination.
   */
  private findExactQuote(content: string, quote: string): string | null {
    const raw = (quote || '').trim().replace(/^["'«»\s]+|["'«»\s]+$/g, '');
    if (raw.length < 15 || raw.length > 600) return null;
    if (!content) return null;

    const tokens = raw
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (tokens.length < 3) return null;

    const normalizedContent = content.replace(/[’‘]/g, "'");
    const re = new RegExp(tokens.join('\\s+'), 'i');
    const match = re.exec(normalizedContent);
    if (!match) return null;

    // Vérification supplémentaire : la citation doit être réellement contiguë
    const found = match[0];
    if (!this.normalizeForMatch(normalizedContent).includes(this.normalizeForMatch(found))) {
      return null;
    }
    return found.trim();
  }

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

  private async saveEnrichment(params: {
    item: any;
    parsed: EnrichmentOutput;
    projectId: string;
    planId: string | null;
    hypothesisId: string | null;
  }) {
    const { item, parsed, projectId, planId, hypothesisId } = params;

    const existing = await this.prisma.enrichedItem.findUnique({
      where: { processed_item_id: item.id },
    });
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
      // Sortie validée (structure JSON simple) stockée pour audit.
      raw_response: parsed as any,
      model_used: this.llm.primaryModel,
      prompt_version: ENRICHMENT_PROMPT_VERSION,
      analysis_version: nextVersion,
    };

    const saved = await this.prisma.enrichedItem.upsert({
      where: { processed_item_id: item.id },
      create: data,
      update: data,
    });

    if (hypothesisId) {
      await this.saveEvidence(saved, item, parsed, nextVersion);
    }

    return saved;
  }

  private async saveEvidence(
    enriched: any,
    item: any,
    parsed: EnrichmentOutput,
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

    const rows: any[] = [];
    let rejected = 0;
    for (const candidate of candidates) {
      const quote = this.findExactQuote(content, String(candidate?.quote || ''));
      if (!quote) {
        rejected++;
        continue;
      }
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
        source_url: sourceUrl,
        independence_key: independenceKey,
        source_registry_id: source.registry_id,
        registry_version: source.version,
        source_category: source.category,
        is_official: source.is_official,
        reliability_evaluated_at: source.evaluated_at || new Date(),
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

  private async updateHypothesisEvaluation(
    hypothesisId: string,
    projectId: string,
  ) {
    const enriched = await this.prisma.enrichedItem.findMany({
      where: { hypothesis_id: hypothesisId },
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
      where: { hypothesis_id: hypothesisId, verified: true },
    });
    const evidence = allEvidence.filter(
      (ev) =>
        latestByEnrichedId.get(ev.enriched_item_id) === ev.analysis_version,
    );

    const qcvConfig = await this.sources.getQcvConfig(projectId);

    // Le calcul est isolé dans une fonction pure (voir qcv-status.ts) afin
    // d'être testé sans base et sans créer de fausses preuves.
    const outcome = evaluateQcv(
      evidence.map((ev) => ({
        polarity: ev.polarity,
        weight: Number(ev.weight) || 0,
        relevance: ev.relevance,
        independence_key: ev.independence_key,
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
