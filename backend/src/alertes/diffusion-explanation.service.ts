import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * CH-8 — Diffusion expliquée et évaluation méthodologique (lecture seule).
 *
 * Pour une alerte : pourquoi elle a été diffusée (sévérité + justification
 * déjà persistées dans `explanation`), quelles preuves/sources l’appuient
 * (entité source résolue en base, jamais inventée), et quelles
 * recommandations actionnables y sont liées (risque/insight source).
 *
 * L’évaluation méthodologique est strictement descriptive : couverture
 * (qualifiés/traités, alertes par statut), qualité des preuves liées
 * (vérifiées/total sur les risques du projet), limites explicites.
 * Aucune précision/recall n’est affirmée sans vérité terrain humaine :
 * quand des revues humaines existent, on expose accord/désaccord observés.
 */
@Injectable()
export class DiffusionExplanationService {
  constructor(private readonly prisma: PrismaService) {}

  async explainAlertDiffusion(projectId: string, alertId: string) {
    const alert: any = await this.prisma.alert.findFirst({
      where: { id: alertId, projectId },
      include: {
        project: { select: { nom: true } },
        notifications: { orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, type: true, status: true, createdAt: true } },
        deliveries: { orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, channel: true, status: true, attempts: true, sent_at: true, createdAt: true } },
      },
    });
    if (!alert) throw new NotFoundException('Alerte introuvable dans ce projet');

    const explanation = (alert.explanation && typeof alert.explanation === 'object') ? alert.explanation : {};
    const why: string[] = [];
    if (explanation.why) why.push(String(explanation.why));
    if (explanation.severity_rationale) why.push(String(explanation.severity_rationale));
    if (explanation.why_weak_signal) why.push(String(explanation.why_weak_signal));
    if (why.length === 0 && alert.message) why.push(alert.message);

    // Preuves/sources : résolution de l'entité source si elle est traçable.
    let sourceDetail: any = null;
    const srcType = alert.source_entity_type;
    const srcId = alert.source_entity_id;
    if (srcType && srcId) {
      if (srcType === 'Risk' || srcType === 'RISK') {
        const risk: any = await this.prisma.risk.findFirst({ where: { id: srcId, project_id: projectId }, select: { id: true, title: true, level: true, criticality: true, probability: true, impact: true, evidence_ids: true, hypothesis_ids: true, validation_status: true } });
        if (risk) {
          const evidences = risk.evidence_ids?.length ? await this.prisma.evidence.findMany({ where: { project_id: projectId, id: { in: risk.evidence_ids } }, select: { id: true, claim: true, polarity: true, verified: true, reliability_grade: true, source_url: true } }) : [];
          sourceDetail = { type: 'RISK', risk, evidences };
        }
      } else if (srcType === 'WeakSignal' || srcType === 'WEAK_SIGNAL') {
        const signal: any = await this.prisma.weakSignal.findFirst({ where: { id: srcId, project_id: projectId }, select: { id: true, entity_name: true, entity_type: true, score: true, review_status: true, explanation: true, source_count: true, mention_count: true, independent_source_count: true } });
        if (signal) sourceDetail = { type: 'WEAK_SIGNAL', signal };
      } else {
        sourceDetail = { type: srcType, id: srcId, note: 'Entité source référencée par l’alerte ; détail non résolu pour ce type.' };
      }
    }

    // Recommandations actionnables liées (via risque source ou insight source).
    let recommendations: any[] = [];
    const riskId = sourceDetail?.type === 'RISK' ? srcId : null;
    const insightId = (srcType === 'Insight' || srcType === 'INSIGHT') ? srcId : (explanation.source_insight_id ?? null);
    const recWhere: any[] = [];
    if (riskId) recWhere.push({ source_risk_id: riskId });
    if (insightId) recWhere.push({ source_insight_id: insightId });
    if (recWhere.length) {
      recommendations = await this.prisma.recommendation.findMany({
        where: { project_id: projectId, OR: recWhere },
        orderBy: [{ priority: 'desc' }, { created_at: 'desc' }],
        take: 10,
        select: { id: true, title: true, proposed_action: true, priority: true, status: true, time_horizon: true, proposed_owner: true, kpi: true, expected_outcome: true, inaction_risk: true, source_risk_id: true, source_insight_id: true },
      });
    }

    return {
      alert_id: alert.id,
      project_id: projectId,
      title: alert.title ?? null,
      severity: alert.severity ?? null,
      status: alert.status,
      alert_type: alert.alert_type ?? null,
      is_validated: alert.is_validated,
      created_at: alert.createdAt,
      why_diffused: why,
      explanation,
      source: { entity_type: srcType ?? null, entity_id: srcId ?? null, detail: sourceDetail },
      evidence_support: sourceDetail?.evidences ?? [],
      actionable_recommendations: recommendations,
      diffusion_history: {
        notifications: alert.notifications ?? [],
        deliveries: alert.deliveries ?? [],
      },
      limits: [
        'Explication descriptive des champs déjà persistés : aucun nouveau score n’est calculé ici.',
        'Une recommandation liée n’est pas une validation automatique : son statut reste PROPOSED tant qu’un analyste ne la valide pas.',
      ],
    };
  }

  async methodologicalEvaluation(projectId: string) {
    const [totalProcessed, totalQualified, alertsByStatus, risks, recommendations, reviews] = await Promise.all([
      this.prisma.processedItem.count({ where: { project_id: projectId } }),
      this.prisma.documentQualification.count({ where: { project_id: projectId, superseded_by: { none: {} } } }),
      this.prisma.alert.groupBy({ by: ['status'], where: { projectId }, _count: { _all: true } }),
      this.prisma.risk.findMany({ where: { project_id: projectId }, select: { id: true, level: true, evidence_ids: true, validation_status: true } }),
      this.prisma.recommendation.findMany({ where: { project_id: projectId }, select: { id: true, status: true, priority: true, evidence_ids: true } }),
      this.prisma.documentQualificationReview.findMany({ where: { project_id: projectId }, select: { decision: true } }),
    ]);

    // Qualité des preuves liées aux risques (vérifiées / total référencé).
    const allEvidenceIds = [...new Set(risks.flatMap((r: any) => r.evidence_ids ?? []))];
    const evidences = allEvidenceIds.length ? await this.prisma.evidence.findMany({ where: { project_id: projectId, id: { in: allEvidenceIds } }, select: { id: true, verified: true } }) : [];
    const verifiedCount = evidences.filter((e: any) => e.verified).length;

    const approved = reviews.filter((r: any) => r.decision === 'APPROVED').length;
    const rejected = reviews.filter((r: any) => r.decision === 'REJECTED').length;

    return {
      project_id: projectId,
      coverage: {
        processed_items: totalProcessed,
        qualified_current: totalQualified,
        coverage_rate: totalProcessed === 0 ? 0 : Math.round((totalQualified / totalProcessed) * 1000) / 1000,
        unqualified: Math.max(0, totalProcessed - totalQualified),
      },
      alerts: {
        by_status: Object.fromEntries(alertsByStatus.map((g: any) => [g.status, g._count._all])),
        total: alertsByStatus.reduce((s: number, g: any) => s + g._count._all, 0),
      },
      risks: {
        total: risks.length,
        by_level: risks.reduce((acc: any, r: any) => ({ ...acc, [r.level]: (acc[r.level] ?? 0) + 1 }), {}),
        with_evidence: risks.filter((r: any) => (r.evidence_ids ?? []).length > 0).length,
      },
      evidence_quality: {
        referenced: allEvidenceIds.length,
        found_in_project: evidences.length,
        verified: verifiedCount,
        verified_rate_on_referenced: allEvidenceIds.length === 0 ? 0 : Math.round((verifiedCount / allEvidenceIds.length) * 1000) / 1000,
        note: 'Qualité observée sur les preuves référencées par les risques du projet uniquement.',
      },
      recommendations: {
        total: recommendations.length,
        by_status: recommendations.reduce((acc: any, r: any) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {}),
        with_evidence: recommendations.filter((r: any) => (r.evidence_ids ?? []).length > 0).length,
      },
      human_review: {
        total_reviews: reviews.length,
        approved,
        rejected,
        note: 'Accord humain observé sur les qualifications REVIEW ; aucune précision/recall globale n’est affirmée sans vérité terrain indépendante.',
      },
      limits: [
        'Couverture = documents qualifiés parmi les documents traités du projet (pas une mesure du web).',
        'Taux de preuves vérifiées limité aux preuves référencées par les risques.',
        'Précision/pertinence véritables exigeraient un échantillon étiqueté indépendant, hors périmètre de ce calcul descriptif.',
      ],
    };
  }
}
