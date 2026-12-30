import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProcessingService } from '../processing/processing.service';
import { AiEnrichmentService } from '../ai-enrichment/ai-enrichment.service';
import { WeakSignalService } from '../insight-engine/weak-signal.service';
import { AlertesService } from '../alertes/alertes.service';

/**
 * CH-7 — Orchestration automatique maîtrisée du pipeline par plan :
 *   processing (collecte → prétraitement + qualification incluse)
 *   → enrichissement IA (si activé explicitement)
 *   → état final tracé.
 *
 * Garde-fous :
 *  - idempotence : `processByPlan` ne reprend que les RawItem sans
 *    ProcessedItem (ou en échec sous plafond) ; `enrichPlan` refuse un job
 *    RUNNING concurrent (ConflictException) — rejoué tel quel, jamais dupliqué ;
 *  - anti-concurrence : verrou mémoire par plan dans ce processus + refus
 *    explicite si un enrichissement est déjà RUNNING pour le projet/plan ;
 *  - retries/backoff : le retry borné reste celui du processing
 *    (PROCESSING_MAX_RETRY_ATTEMPTS) ; ici, échec LLM/API ⇒ étape marquée
 *    FAILED_RETRYABLE sans faire échouer le processing déjà persisté
 *    (fallback gracieux : les documents qualifiés restent consultables,
 *    la diffusion n’est pas déclenchée automatiquement) ;
 *  - validation humaine : l’enrichissement ne traite que les documents
 *    éligibles selon la politique de qualification (KEEP, ou REVIEW approuvé) —
 *    porté par AiEnrichmentService, inchangé ;
 *  - journalisation : chaque transition est écrite dans le log structuré
 *    retourné à l’appelant (et dans les logs des jobs sous-jacents).
 */
export interface OrchestrationStepResult {
  step: 'PROCESSING' | 'AI_ENRICHMENT' | 'ANALYSIS';
  status: 'DONE' | 'PARTIAL' | 'FAILED' | 'SKIPPED' | 'FAILED_RETRYABLE';
  detail?: string;
  result?: unknown;
}

@Injectable()
export class PipelineOrchestrationService {
  private readonly logger = new Logger(PipelineOrchestrationService.name);
  private readonly runningPlans = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly processing: ProcessingService,
    private readonly aiEnrichment: AiEnrichmentService,
    private readonly weakSignals: WeakSignalService,
    private readonly alertes: AlertesService,
  ) {}

  async orchestratePlan(
    planId: string,
    options: { trigger?: string; runAiEnrichment?: boolean; runAnalysis?: boolean; userId?: string } = {},
  ): Promise<{
    plan_id: string;
    project_id: string | null;
    started_at: string;
    finished_at: string;
    steps: OrchestrationStepResult[];
    outcome: 'DONE' | 'PARTIAL' | 'FAILED' | 'SKIPPED';
    human_review_required: boolean;
    notes: string[];
  }> {
    // Verrou posé SYNCHRONEMENT dès l'entrée (avant tout await) : un second
    // appel concurrent est refusé immédiatement, sans fenêtre de course.
    if (this.runningPlans.has(planId)) {
      throw new ConflictException(`Orchestration déjà en cours pour le plan ${planId} dans ce processus.`);
    }
    this.runningPlans.add(planId);
    const plan: any = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: { hypothesis: { include: { axis: { include: { objective: { select: { project_id: true } } } } } } },
    });
    if (!plan) {
      this.runningPlans.delete(planId);
      throw new NotFoundException('Plan de collecte introuvable');
    }
    const projectId: string | null = plan.hypothesis?.axis?.objective?.project_id ?? null;

    const started = new Date();
    const steps: OrchestrationStepResult[] = [];
    const notes: string[] = [
      'Enrichissement IA uniquement si runAiEnrichment=true : jamais déclenché par défaut.',
      'Les documents REVIEW non approuvés humainement ne sont pas enrichis (politique de qualification inchangée).',
    ];
    try {
      // Étape 1 — processing (inclut la qualification déterministe).
      try {
        const result: any = await this.processing.processByPlan(planId, options.trigger ?? 'ORCHESTRATED');
        const status = result.outcome === 'FAILED' ? 'FAILED' : result.outcome === 'PARTIAL' ? 'PARTIAL' : 'DONE';
        steps.push({ step: 'PROCESSING', status, result });
        this.logger.log(JSON.stringify({ event: 'orchestration.processing', planId, projectId, outcome: result.outcome, processed: result.processed, failed: result.failed }));
      } catch (error) {
        steps.push({ step: 'PROCESSING', status: 'FAILED_RETRYABLE', detail: error instanceof Error ? error.message : String(error) });
        this.logger.warn(JSON.stringify({ event: 'orchestration.processing.failed', planId, projectId }));
      }

      // Étape 2 — enrichissement IA (optionnelle, gardée).
      if (options.runAiEnrichment) {
        try {
          const enriched = await this.aiEnrichment.enrichPlan(planId);
          steps.push({ step: 'AI_ENRICHMENT', status: 'DONE', result: enriched });
          this.logger.log(JSON.stringify({ event: 'orchestration.ai_enrichment', planId, projectId }));
        } catch (error) {
          if (error instanceof ConflictException) {
            steps.push({ step: 'AI_ENRICHMENT', status: 'SKIPPED', detail: error.message });
            notes.push('Enrichissement déjà en cours : étape ignorée (idempotence), aucun doublon lancé.');
          } else {
            steps.push({ step: 'AI_ENRICHMENT', status: 'FAILED_RETRYABLE', detail: error instanceof Error ? error.message : String(error) });
            notes.push('Indisponibilité LLM/API : fallback gracieux — le processing/qualification déjà persisté reste valide, relancer via retryFailed.');
            this.logger.warn(JSON.stringify({ event: 'orchestration.ai_enrichment.failed_retryable', planId, projectId }));
          }
        }
      } else {
        steps.push({ step: 'AI_ENRICHMENT', status: 'SKIPPED', detail: 'runAiEnrichment non activé' });
      }
      // Étape 3 — analyse (optionnelle). La chaîne s'arrête ici : risques,
      // recommandations et actions restent des décisions humaines.
      if (options.runAnalysis && projectId) {
        try {
          const detected = await this.weakSignals.detectWeakSignals(projectId);
          if (options.userId) await this.alertes.evaluateStrategicAlerts(projectId, options.userId);
          steps.push({ step: 'ANALYSIS', status: 'DONE', result: { weak_signals: detected.length } });
        } catch (error) {
          steps.push({ step: 'ANALYSIS', status: 'FAILED_RETRYABLE', detail: error instanceof Error ? error.message : String(error) });
          this.logger.warn(JSON.stringify({ event: 'orchestration.analysis.failed', planId, projectId }));
        }
      }
    } finally {
      this.runningPlans.delete(planId);
    }

    const hasFailed = steps.some((s) => s.status === 'FAILED');
    const hasRetryable = steps.some((s) => s.status === 'FAILED_RETRYABLE');
    const hasPartial = steps.some((s) => s.status === 'PARTIAL');
    const outcome = hasFailed ? 'FAILED' : hasRetryable || hasPartial ? 'PARTIAL' : steps.some((s) => s.status === 'DONE') ? 'DONE' : 'SKIPPED';

    // Point de validation humaine : reste-t-il des REVIEW en attente sur le plan ?
    let humanReviewRequired = false;
    if (projectId) {
      humanReviewRequired = (await this.prisma.documentQualification.count({
        where: { project_id: projectId, decision: 'REVIEW', superseded_by: { none: {} }, processed_item: { is: { collection_plan_id: planId } } },
      })) > 0;
    }
    if (humanReviewRequired) notes.push('Des documents REVIEW attendent une validation humaine avant enrichissement/diffusion.');

    return {
      plan_id: planId,
      project_id: projectId,
      started_at: started.toISOString(),
      finished_at: new Date().toISOString(),
      steps,
      outcome,
      human_review_required: humanReviewRequired,
      notes,
    };
  }
}
