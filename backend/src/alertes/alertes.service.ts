import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../auth-mail/mail.service';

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
    }

    return { created: createdAlerts.length, alerts: createdAlerts };
  }

  async validateAlert(alertId: string, projectId: string, validated: boolean) {
    return this.prisma.alert.updateMany({
      where: { id: alertId, projectId },
      data: { is_validated: validated },
    });
  }
}
