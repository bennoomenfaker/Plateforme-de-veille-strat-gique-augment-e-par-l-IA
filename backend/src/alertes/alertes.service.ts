import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../auth-mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EmailDispatchService } from '../notifications/email-dispatch.service';

/**
 * P0.5 — seuils et indicateurs actuels des alertes, documentés explicitement.
 *
 * Important : ces règles n'utilisent PAS le QCV (`HypothesisEvaluation`).
 * - `relevance_score` : score de pertinence documentaire produit par
 *   l'enrichissement (un seul score par document, copié sur les preuves).
 * - `hypothesis_impact` : jugement LLM par document (SUPPORTED/CONTRADICTED/…),
 *   ce n'est pas une conclusion QCV agrégée sur les preuves vérifiées.
 *
 * Ces deux indicateurs seront remplacés par les indicateurs validés de la
 * future architecture analytique (pertinence par cible, CRAAP, signaux,
 * criticité P×I). En attendant, les seuils restent en dur et inchangés.
 */
export const ALERT_THRESHOLDS = {
  HIGH_SCORE: 0.8,
  RELEVANT_SUPPORTED: 0.6,
} as const;

export const ALERT_INDICATORS = {
  HIGH_SCORE: 'relevance_score (pertinence documentaire, non QCV)',
  CONTRADICTED: 'hypothesis_impact (jugement LLM par document, non QCV)',
  RELEVANT_SUPPORTED: 'relevance_score + hypothesis_impact (non QCV)',
} as const;

@Injectable()
export class AlertesService {
  private readonly logger = new Logger(AlertesService.name);

  constructor(
    private prisma: PrismaService,
    private mailService: MailService,
    private notifications?: NotificationsService,
    private emailDispatch?: EmailDispatchService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async handleScheduledAlerts() {
    this.logger.log('Verification automatique des alertes...');
    await this.checkAllAlerts();
  }

  async checkAllAlerts(): Promise<{ created: number }> {
    const projects = await this.prisma.project.findMany({
      where: { isActive: true, is_deleted: false },
      select: {
        id: true,
        nom: true,
        owner_user_id: true,
        organisation_id: true,
      },
    });

    let created = 0;
    for (const project of projects) {
      const count = await this.checkProjectAlerts(project);
      created += count;
    }
    this.logger.log(`Alertes créées: ${created}`);
    return { created };
  }

  private async getProjectUserId(project: any): Promise<string | null> {
    if (project.owner_user_id) return project.owner_user_id;
    if (project.organisation_id) {
      const owner = await this.prisma.membreOrganisation.findFirst({
        where: {
          organisation_id: project.organisation_id,
          role: 'PROPRIETAIRE',
          statut: 'ACTIF',
        },
        select: { user_id: true },
      });
      return owner?.user_id ?? null;
    }
    return null;
  }

  private async checkProjectAlerts(project: any): Promise<number> {
    const userId = await this.getProjectUserId(project);
    if (!userId) return 0;

    const since = new Date(Date.now() - 24 * 3600000);
    const recentItems = await this.prisma.enrichedItem.findMany({
      where: { project_id: project.id, enriched_at: { gte: since } },
    });

    let created = 0;

    for (const item of recentItems) {
      // Alerte score documentaire élevé (>= 0.8) — indicateur non QCV.
      if ((item.relevance_score ?? 0) >= ALERT_THRESHOLDS.HIGH_SCORE) {
        const key = `high_score:${item.id}`;
        const exists = await this.prisma.alert.findFirst({
          where: { projectId: project.id, message: { contains: key } },
        });
        if (!exists) {
          await this.prisma.alert.create({
            data: {
              message: `Score de pertinence documentaire élevé (${Math.round((item.relevance_score ?? 0) * 100)}%) détecté — indicateur : ${ALERT_INDICATORS.HIGH_SCORE} [${key}]`,
              projectId: project.id,
              userId,
            },
          });
          created++;

          // Envoi email pour alerte critique
          try {
            const user = await this.prisma.user.findUnique({
              where: { id: userId },
              select: { email: true },
            });
            if (user?.email) {
              const score = Math.round((item.relevance_score ?? 0) * 100);
              await this.mailService.sendAlertEmail(
                user.email,
                project.nom,
                score,
              );
            }
          } catch (err) {
            this.logger.error(
              `Échec envoi email alerte critique: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }

      // Alerte impact d'hypothèse contredit — jugement LLM par document,
      // explicitement présenté comme non QCV.
      if (item.hypothesis_impact === 'CONTRADICTED') {
        const key = `contradicted:${item.id}`;
        const exists = await this.prisma.alert.findFirst({
          where: { projectId: project.id, message: { contains: key } },
        });
        if (!exists) {
          await this.prisma.alert.create({
            data: {
              message: `Impact d'hypothèse contredit dans un article récent — indicateur : ${ALERT_INDICATORS.CONTRADICTED} [${key}]`,
              projectId: project.id,
              userId,
            },
          });
          created++;
        }
      }

      // Alerte nouveau contenu pertinent (>= 0.6) + impact SUPPORTED.
      if (
        (item.relevance_score ?? 0) >= ALERT_THRESHOLDS.RELEVANT_SUPPORTED &&
        item.hypothesis_impact === 'SUPPORTED'
      ) {
        const key = `relevant:${item.id}`;
        const exists = await this.prisma.alert.findFirst({
          where: { projectId: project.id, message: { contains: key } },
        });
        if (!exists) {
          await this.prisma.alert.create({
            data: {
              message: `Nouveau contenu pertinent supportant une hypothèse — indicateur : ${ALERT_INDICATORS.RELEVANT_SUPPORTED} [${key}]`,
              projectId: project.id,
              userId,
            },
          });
          created++;
        }
      }
    }

    return created;
  }

  async createAlert(data: any, userId: string) {
    return this.prisma.alert.create({
      data: { message: data.message, projectId: data.projectId, userId },
    });
  }

  async getMyAlerts(userId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.alert.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: { project: { select: { nom: true } } },
      }),
      this.prisma.alert.count({ where: { userId } }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getProjectAlerts(projectId: string, userId: string) {
    return this.prisma.alert.findMany({
      where: { projectId, userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async markAsRead(alertId: string, userId: string) {
    return this.prisma.alert.updateMany({
      where: { id: alertId, userId },
      data: { isRead: true },
    });
  }

  async markAllAsRead(userId: string) {
    await this.prisma.alert.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    return { message: 'Toutes les alertes marquées comme lues' };
  }

  async deleteAlert(alertId: string, userId: string) {
    await this.prisma.alert.deleteMany({
      where: { id: alertId, userId },
    });
    return { message: 'Alerte supprimée' };
  }

  async countUnread(userId: string) {
    const count = await this.prisma.alert.count({
      where: { userId, isRead: false },
    });
    return { unread: count };
  }

  /**
   * Évaluation déterministe des alertes stratégiques d'un projet.
   *
   * Ne déclenche JAMAIS une alerte directement depuis une sortie LLM brute :
   * - Risques critiques (criticality >= 15) calculés côté backend ;
   * - Hypothèses QCV contredites (preuves vérifiées + sources indépendantes) ;
   * - Insights stratégiques validés humainement (OPPORTUNITY / THREAT) ;
   * - Signaux faibles multi-sources (source_count >= 2 && score >= 0.5).
   */
  async evaluateStrategicAlerts(
    projectId: string,
    targetUserId: string,
  ): Promise<{ created: number; alerts: any[] }> {
    const [criticalRisks, contradictedHyps, validatedInsights, weakSignals] =
      await Promise.all([
        this.prisma.risk.findMany({
          where: {
            project_id: projectId,
            criticality: { gte: 15 },
            validation_status: { not: 'REJECTED' },
          },
        }),
        this.prisma.hypothesisEvaluation.findMany({
          where: { project_id: projectId, status: 'CONTRADICTED' },
        }),
        this.prisma.insight.findMany({
          where: {
            project_id: projectId,
            type: 'STRATEGIC',
            status: 'VALIDATED',
            category: { in: ['OPPORTUNITY', 'THREAT'] },
          },
        }),
        this.prisma.weakSignal.findMany({
          where: {
            project_id: projectId,
            source_count: { gte: 2 },
            score: { gte: 0.5 },
          },
        }),
      ]);

    const candidates: Array<{
      dedup_key: string;
      severity: string;
      alert_type: string;
      source_entity_type: string;
      source_entity_id: string;
      message: string;
      explanation: Record<string, unknown>;
    }> = [];

    for (const r of criticalRisks) {
      candidates.push({
        dedup_key: `risk_critical:${r.id}:c${r.criticality}`,
        severity: 'CRITICAL',
        alert_type: 'RISK_CRITICAL',
        source_entity_type: 'RISK',
        source_entity_id: r.id,
        message: `Risque critique (${r.criticality}/25 = P${r.probability}×I${r.impact}) : ${r.title}`,
        explanation: {
          why: `Criticité backend ${r.criticality}/25 (seuil critique >= 15).`,
          evolution: `Statut de validation : ${r.validation_status}.`,
          evidence_count: r.evidence_ids.length,
          hypothesis_ids: r.hypothesis_ids,
          priority: 'CRITICAL',
          suggested_action:
            r.preventive_measures ||
            'Valider le risque et associer une recommandation et un plan d’action.',
        },
      });
    }

    for (const h of contradictedHyps) {
      candidates.push({
        dedup_key: `qcv_contradicted:${h.hypothesis_id}:v${h.analysis_version}`,
        severity: 'HIGH',
        alert_type: 'HYPOTHESIS_CONTRADICTED',
        source_entity_type: 'HYPOTHESIS_EVALUATION',
        source_entity_id: h.hypothesis_id,
        message: `Hypothèse contredite (QCV ${h.weighted_score !== null ? Number(h.weighted_score).toFixed(2) : '—'}) sur ${h.independent_evidence_count} source(s) indépendante(s)`,
        explanation: {
          why: `Conclusion QCV déterministe : CONTRADICTED (${h.status_reason ?? 'preuves majoritairement défavorables'}).`,
          evolution: `${h.against_count} preuve(s) contre vs ${h.support_count} pour.`,
          evidence_count: h.exploitable_evidence_count,
          hypothesis_id: h.hypothesis_id,
          priority: 'HIGH',
          suggested_action:
            'Réexaminer l’hypothèse et évaluer si un risque ou un pivot stratégique est nécessaire.',
        },
      });
    }

    for (const ins of validatedInsights) {
      const label = ins.category === 'THREAT' ? 'Menace validée' : 'Opportunité validée';
      candidates.push({
        dedup_key: `strategic_validated:${ins.id}`,
        severity: ins.category === 'THREAT' ? 'HIGH' : 'WARNING',
        alert_type: 'STRATEGIC_INSIGHT',
        source_entity_type: 'INSIGHT',
        source_entity_id: ins.id,
        message: `${label} : ${ins.title}`,
        explanation: {
          why: `Insight stratégique validé humainement avec ${ins.evidence_count} preuve(s) vérifiée(s).`,
          evolution: ins.description,
          evidence_count: ins.evidence_count,
          priority: ins.category === 'THREAT' ? 'HIGH' : 'MEDIUM',
          suggested_action:
            ins.category === 'THREAT'
              ? 'Évaluer l’impact dans la matrice de criticité 5×5 et préparer une action préventive.'
              : 'Créer une recommandation pour capitaliser sur cette opportunité.',
        },
      });
    }

    for (const w of weakSignals) {
      candidates.push({
        dedup_key: `weak_signal:${w.id}`,
        severity: 'WARNING',
        alert_type: 'WEAK_SIGNAL',
        source_entity_type: 'WEAK_SIGNAL',
        source_entity_id: w.id,
        message: `Signal faible multi-sources : « ${w.entity_name} » (score ${w.score}, ${w.source_count} sources)`,
        explanation: {
          why: w.explanation ?? `Émergence détectée sur ${w.source_count} sources.`,
          evolution: `${w.mention_count} mentions observées depuis le ${w.first_seen_at.toISOString().slice(0, 10)}.`,
          evidence_count: w.mention_count,
          priority: 'MEDIUM',
          suggested_action:
            'Approfondir la collecte sur cette entité/thématique pour confirmer ou infirmer son importance.',
        },
      });
    }

    const createdAlerts: any[] = [];
    for (const c of candidates) {
      const existing = await this.prisma.alert.findFirst({
        where: { projectId, dedup_key: c.dedup_key },
        select: { id: true },
      });
      if (existing) continue;

      const created = await this.prisma.alert.create({
        data: {
          projectId,
          userId: targetUserId,
          message: c.message,
          severity: c.severity,
          alert_type: c.alert_type,
          source_entity_type: c.source_entity_type,
          source_entity_id: c.source_entity_id,
          explanation: c.explanation as any,
          dedup_key: c.dedup_key,
          is_validated: c.alert_type === 'STRATEGIC_INSIGHT',
        },
      });
      createdAlerts.push(created);
      // Phase 4 Lot 3 : notification interne best-effort (préférences appliquées).
      if (this.notifications) {
        try {
          await this.notifications.notifyUser({
            userId: targetUserId,
            alertId: created.id,
            projectId,
            title: c.message.slice(0, 160),
            body: typeof c.explanation?.why === 'string' ? c.explanation.why : null,
            type: c.alert_type,
            severity: c.severity,
          });
        } catch (err) {
          this.logger.error(`Notification alerte ${created.id} échouée: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      // Phase 4 Lot 4 : e-mail détaillé tracé (préférences + anti-doublon).
      if (this.emailDispatch && this.notifications) {
        try {
          const recipient: any = await this.prisma.user.findUnique({
            where: { id: targetUserId },
            select: { email: true },
          });
          if (recipient?.email) {
            const project: any = await this.prisma.project.findUnique({
              where: { id: projectId },
              select: { nom: true },
            });
            await this.emailDispatch.dispatchStrategicAlert({
              to: recipient.email,
              recipientId: targetUserId,
              projectName: project?.nom ?? 'Projet',
              projectId,
              alertId: created.id,
              title: c.message.slice(0, 160),
              alertType: c.alert_type,
              severity: c.severity,
              summary: typeof c.explanation?.why === 'string' ? c.explanation.why : null,
              whyItMatters: typeof c.explanation?.evolution === 'string' ? c.explanation.evolution : null,
              evidenceCount: typeof c.explanation?.evidence_count === 'number' ? c.explanation.evidence_count : null,
              suggestedAction: typeof c.explanation?.suggested_action === 'string' ? c.explanation.suggested_action : null,
              dedupKey: `email:${created.id}:${targetUserId}`,
            });
          }
        } catch (err) {
          this.logger.error(`E-mail alerte ${created.id} échoué: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    return { created: createdAlerts.length, alerts: createdAlerts };
  }

  async validateAlert(alertId: string, projectId: string, validated: boolean) {
    return this.prisma.alert.updateMany({
      where: { id: alertId, projectId },
      data: { is_validated: validated },
    });
  }

  // ---- Phase 4 Lot 2 : cycle de vie stratégique des alertes ----
  // États : DETECTED → PENDING_REVIEW → VALIDATED/DISMISSED → NOTIFIED →
  // ACKNOWLEDGED → IN_PROGRESS → RESOLVED → ARCHIVED. Transitions gardées :
  // une alerte RESOLVED/ARCHIVED/DISMISSED ne repart pas en arrière.
  private static readonly TERMINAL = ['RESOLVED', 'ARCHIVED', 'DISMISSED'];

  private async appendHistory(alertId: string, entry: Record<string, unknown>) {
    const alert: any = await this.prisma.alert.findUnique({
      where: { id: alertId },
      select: { explanation: true },
    });
    if (!alert) return;
    const expl: any =
      alert.explanation && typeof alert.explanation === 'object' && !Array.isArray(alert.explanation)
        ? alert.explanation
        : {};
    const history = Array.isArray(expl.history) ? expl.history : [];
    history.push({ at: new Date().toISOString(), ...entry });
    await this.prisma.alert.update({
      where: { id: alertId },
      data: { explanation: { ...expl, history } as any },
    });
  }

  async transitionAlert(
    alertId: string,
    projectId: string,
    actorUserId: string,
    action: string,
    payload: { reason?: string; assigned_to_id?: string } = {},
  ) {
    const alert: any = await this.prisma.alert.findFirst({
      where: { id: alertId, projectId },
    });
    if (!alert) throw new Error('Alerte introuvable dans ce projet');
    const current: string = alert.status ?? 'DETECTED';
    if (AlertesService.TERMINAL.includes(current)) {
      throw new Error(`Alerte déjà clôturée (statut ${current}) : transition impossible`);
    }

    const data: any = {};
    let next = current;
    switch (action) {
      case 'submit':
        next = 'PENDING_REVIEW';
        break;
      case 'validate':
        next = 'VALIDATED';
        data.is_validated = true;
        break;
      case 'dismiss':
        if (!payload.reason?.trim()) throw new Error('Un motif de rejet est requis pour écarter une alerte');
        next = 'DISMISSED';
        data.is_validated = false;
        data.dismissed_reason = payload.reason.trim();
        break;
      case 'notify':
        next = 'NOTIFIED';
        break;
      case 'acknowledge':
        next = 'ACKNOWLEDGED';
        data.acknowledged_at = new Date();
        data.acknowledged_by = actorUserId;
        break;
      case 'start':
        next = 'IN_PROGRESS';
        break;
      case 'resolve':
        next = 'RESOLVED';
        data.resolved_at = new Date();
        data.resolved_by = actorUserId;
        break;
      case 'archive':
        next = 'ARCHIVED';
        break;
      case 'assign': {
        if (!payload.assigned_to_id) throw new Error('assigned_to_id est requis');
        const member = await (this.prisma as any).membreOrganisation.findFirst({
          where: { user_id: payload.assigned_to_id, statut: 'ACTIF' },
          select: { user_id: true },
        }).catch(() => null);
        const project: any = await this.prisma.project.findUnique({
          where: { id: projectId },
          select: { owner_user_id: true, organisation_id: true },
        });
        const isOwner = project?.owner_user_id === payload.assigned_to_id;
        if (!isOwner && !member) throw new Error('Le responsable désigné ne fait pas partie du projet');
        data.assigned_to_id = payload.assigned_to_id;
        next = current === 'DETECTED' ? 'PENDING_REVIEW' : current;
        break;
      }
      default:
        throw new Error(`Action d’alerte inconnue : ${action}`);
    }
    data.status = next;
    const updated: any = await this.prisma.alert.update({
      where: { id: alertId },
      data,
    });
    await this.appendHistory(alertId, {
      action,
      from: current,
      to: next,
      by: actorUserId,
      ...(payload.reason ? { reason: payload.reason } : {}),
      ...(payload.assigned_to_id ? { assigned_to_id: payload.assigned_to_id } : {}),
    });
    return updated;
  }

  async getAlertDetail(alertId: string, projectId: string) {
    const alert: any = await this.prisma.alert.findFirst({
      where: { id: alertId, projectId },
      include: {
        project: { select: { nom: true } },
        assigned_to: { select: { id: true, nom: true, email: true } },
        notifications: { orderBy: { createdAt: 'desc' }, take: 20 },
        deliveries: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!alert) throw new Error('Alerte introuvable dans ce projet');
    return alert;
  }

  async listProjectAlertsLifecycle(
    projectId: string,
    filters: { status?: string; severity?: string; alert_type?: string; assigned_to_id?: string; page?: number; limit?: number } = {},
  ) {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const where: any = { projectId };
    if (filters.status) where.status = filters.status;
    if (filters.severity) where.severity = filters.severity;
    if (filters.alert_type) where.alert_type = filters.alert_type;
    if (filters.assigned_to_id) where.assigned_to_id = filters.assigned_to_id;
    const [data, total] = await Promise.all([
      this.prisma.alert.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          project: { select: { nom: true } },
          assigned_to: { select: { id: true, nom: true } },
          _count: { select: { notifications: true, deliveries: true } },
        },
      }),
      this.prisma.alert.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // Phase 4 Lot 4 : historique des diffusions (délègue à EmailDispatchService).
  async listDeliveries(projectId: string, page = 1, limit = 20) {
    if (this.emailDispatch) return this.emailDispatch.listDeliveries(projectId, page, limit);
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const [data, total] = await Promise.all([
      (this.prisma as any).deliveryHistory.findMany({
        where: { projectId },
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
      (this.prisma as any).deliveryHistory.count({ where: { projectId } }),
    ]);
    return { data, total, page: safePage, limit: safeLimit, totalPages: Math.ceil(total / safeLimit) };
  }
}
