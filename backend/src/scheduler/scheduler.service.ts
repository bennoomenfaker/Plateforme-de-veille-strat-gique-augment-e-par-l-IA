import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { CollectionManager } from '../collection-engine/collection.manager';
import { ProcessingService } from '../processing/processing.service';
import {
  getCatchUpMaxAgeDays,
  getMaxRetryAttempts,
} from '../processing/processing.config';

/** Nombre maximal de plans rattrapés par tick, pour borner le travail. */
const MAX_CATCHUP_PLANS_PER_TICK = 5;

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    private prisma: PrismaService,
    private collectionManager: CollectionManager,
    private processingService: ProcessingService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async handleCron() {
    this.logger.log('Verification des plans de collecte...');
    const now = new Date();

    const plansToExecute = await this.prisma.collectionPlan.findMany({
      where: {
        is_active: true,
        frequency: { not: 'ON_DEMAND' },
        next_run_at: { lte: now },
      },
      include: {
        hypothesis: {
          include: {
            axis: {
              include: {
                objective: {
                  include: {
                    project: {
                      include: {
                        organisation: {
                          include: {
                            members: {
                              where: { role: 'PROPRIETAIRE', statut: 'ACTIF' },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (plansToExecute.length === 0) {
      this.logger.debug('Aucun plan a executer.');
      return;
    }

    this.logger.log(`${plansToExecute.length} plan(s) a executer`);

    for (const plan of plansToExecute) {
      try {
        const project = plan.hypothesis.axis.objective.project;

        // Chercher un userId valide : owner direct ou propriétaire de l'org
        let ownerId = project.owner_user_id;
        if (!ownerId && project.organisation?.members?.length > 0) {
          ownerId = project.organisation.members[0].user_id;
        }

        if (!ownerId) {
          this.logger.warn(`Plan ${plan.id} ignore : aucun owner trouvé`);
          continue;
        }

        this.logger.log(`Lancement collecte plan: ${plan.id}`);
        await this.collectionManager.runCollectionPlan(
          plan.id,
          ownerId,
          'SCHEDULED',
        );
      } catch (error) {
        this.logger.error(`Erreur plan ${plan.id}: ${error.message}`);
      }
    }
  }

  /**
   * Rattrapage `collecte → processing → qualification`.
   *
   * La collecte persiste des `RawItem`; le traitement est volontairement
   * découplé pour qu'un échec d'extraction/qualification ne fasse pas échouer
   * une collecte réussie. Ce cron reprend les `RawItem` non traités, par plan,
   * par lots bornés. Il tourne à la minute 30, soit 30 min après le cron de
   * collecte (minute 0), pour éviter toute course entre les deux.
   *
   * Aucun lien relationnel/indexé `collection_job_id` n'existe dans le schéma.
   * Le collecteur conserve toutefois l'identifiant exact du job dans
   * `RawItem.metadata.collection_job_id` pour l'audit. Le rattrapage reste
   * idempotent et s'appuie sur l'absence de `ProcessedItem` (ou son échec).
   */
  @Cron('30 * * * *')
  async handleProcessingCatchUp() {
    this.logger.log('Rattrapage processing des RawItem non traités...');
    try {
      // Réconciliation globale des jobs/réservations abandonnés (heartbeat
      // périmé), y compris pour les plans sans nouvel élément en attente.
      try {
        await this.processingService.reconcileAbandonedJobs();
      } catch (reconcileError) {
        this.logger.error(
          `Réconciliation processing impossible: ${
            reconcileError instanceof Error
              ? reconcileError.message
              : String(reconcileError)
          }`,
        );
      }

      // `collection_plan_id` est non nul dans le schéma. `findMany` avec
      // `distinct` + `take` ne convenait pas : Prisma applique `take` (5 lignes)
      // avant le `distinct` en mémoire, donc un plan avec 5 items en attente
      // bloquait les 4 autres places. De même `{ not: null }` sur une colonne
      // non nulle est refusé par Prisma. Cette requête SQL distincte + LIMIT
      // réelle borne les plans, pas les lignes.
      const since = new Date(
        Date.now() - getCatchUpMaxAgeDays() * 24 * 60 * 60 * 1000,
      );
      const maxAttempts = getMaxRetryAttempts();
      const pending = await this.prisma.$queryRaw<
        Array<{ collection_plan_id: string }>
      >`
        SELECT DISTINCT r.collection_plan_id
        FROM "RawItem" r
        JOIN "CollectionPlan" cp ON cp.id = r.collection_plan_id
        LEFT JOIN "ProcessedItem" p ON p.raw_item_id = r.id
        WHERE cp.is_active = true
          AND (cp.collection_end_date IS NULL OR cp.collection_end_date >= NOW())
          AND r.created_at >= ${since}
          AND (
            p.id IS NULL
            OR (
              p.processing_status = 'FAILED'
              AND COALESCE((p.metadata->'processing_retry'->>'attempts')::int, 0) < ${maxAttempts}
            )
          )
        LIMIT ${MAX_CATCHUP_PLANS_PER_TICK}
      `;

      if (pending.length === 0) {
        this.logger.debug('Aucun RawItem en attente de traitement.');
        return;
      }

      for (const row of pending) {
        const planId = row.collection_plan_id;
        if (!planId) continue;
        try {
          const result = await this.processingService.processByPlan(
            planId,
            'SCHEDULED',
          );
          this.logger.log(
            `Rattrapage plan ${planId} (${result.outcome}) : ` +
              `${result.processed} traités, ${result.skipped} ignorés, ` +
              `${result.failed} erreurs`,
          );
        } catch (error) {
          this.logger.error(
            `Erreur rattrapage plan ${planId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Erreur rattrapage processing: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
