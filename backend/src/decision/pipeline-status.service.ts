import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface PipelineStage {
  key: string;
  label: string;
  total: number;
  /** Éléments qui attendent une décision ou une intervention humaine. */
  pending: number;
  pendingLabel: string;
}

/** Vue en lecture seule de la chaîne collecte → plan d'action. */
@Injectable()
export class PipelineStatusService {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus(projectId: string) {
    const db = this.prisma;
    const project_id = projectId;
    const activeSignal = { project_id, stale_since: null };
    const openAction = { project_id, status: { notIn: ['COMPLETED' as const, 'CANCELLED' as const] } };

    const [
      collected, processed, toQualify, enriched, signals, signalsToReview, signalsWithoutRisk,
      risks, risksToValidate, risksWithoutRecommendation, recommendations, recommendationsToValidate,
      recommendationsWithoutAction, actions, lateActions, blockedActions,
    ] = await Promise.all([
      db.rawItem.count({ where: { project_id } }),
      db.processedItem.count({ where: { project_id } }),
      db.documentQualification.count({ where: { project_id, decision: 'REVIEW', superseded_by: { none: {} } } }),
      db.enrichedItem.count({ where: { project_id } }),
      db.weakSignal.count({ where: activeSignal }),
      db.weakSignal.count({ where: { ...activeSignal, review_status: { in: ['PROPOSED', 'TO_VERIFY'] } } }),
      db.weakSignal.count({ where: { ...activeSignal, review_status: 'VALIDATED', risks: { none: {} } } }),
      db.risk.count({ where: { project_id } }),
      db.risk.count({ where: { project_id, validation_status: 'PROPOSED' } }),
      db.risk.count({ where: { project_id, validation_status: 'VALIDATED', recommendations: { none: {} } } }),
      db.recommendation.count({ where: { project_id } }),
      db.recommendation.count({ where: { project_id, status: 'PROPOSED' } }),
      db.recommendation.count({ where: { project_id, status: 'VALIDATED', actionItems: { none: {} } } }),
      db.actionItem.count({ where: { project_id } }),
      db.actionItem.count({ where: { ...openAction, due_date: { lt: new Date() } } }),
      db.actionItem.count({ where: { project_id, status: 'BLOCKED' } }),
    ]);

    const stage = (key: string, label: string, total: number, pending: number, pendingLabel: string): PipelineStage =>
      ({ key, label, total, pending, pendingLabel });
    const stages = [
      stage('collecte', 'Collecte', collected, Math.max(0, collected - processed), 'non traités'),
      stage('qualification', 'Traitement', processed, toQualify, 'à qualifier'),
      stage('enrichissement', 'Enrichissement', enriched, 0, ''),
      stage('signaux', 'Signaux faibles', signals, signalsToReview, 'à examiner'),
      stage('risques', 'Risques', risks, risksToValidate, 'à valider'),
      stage('recommandations', 'Recommandations', recommendations, recommendationsToValidate, 'à valider'),
      stage('actions', 'Plan d’action', actions, lateActions + blockedActions, 'en retard ou bloquées'),
    ];

    // Ordonnées de l'amont vers l'aval. Un constat n'est pas une obligation :
    // un signal validé peut légitimement ne créer aucun risque.
    const next = [
      { when: collected === 0, stage: 'collecte', message: 'Lancer une collecte.' },
      { when: collected > processed, stage: 'collecte', message: 'Traiter les documents collectés.' },
      { when: toQualify > 0, stage: 'qualification', message: `Qualifier ${toQualify} document(s) en revue.` },
      { when: processed > 0 && enriched === 0, stage: 'enrichissement', message: 'Lancer l’enrichissement.' },
      { when: enriched > 0 && signals === 0, stage: 'signaux', message: 'Lancer la détection des signaux.' },
      { when: signalsToReview > 0, stage: 'signaux', message: `Examiner ${signalsToReview} signal(aux).` },
      { when: signalsWithoutRisk > 0, stage: 'risques', message: `Étudier ${signalsWithoutRisk} signal(aux) validé(s) sans risque associé.` },
      { when: risksToValidate > 0, stage: 'risques', message: `Valider ${risksToValidate} risque(s).` },
      { when: risksWithoutRecommendation > 0, stage: 'recommandations', message: `Proposer une recommandation pour ${risksWithoutRecommendation} risque(s) validé(s).` },
      { when: recommendationsToValidate > 0, stage: 'recommandations', message: `Valider ${recommendationsToValidate} recommandation(s).` },
      { when: recommendationsWithoutAction > 0, stage: 'actions', message: `Planifier ${recommendationsWithoutAction} recommandation(s) validée(s).` },
      { when: lateActions + blockedActions > 0, stage: 'actions', message: 'Débloquer les actions en retard ou bloquées.' },
    ]
      .filter((step) => step.when)
      .map(({ stage: key, message }) => ({ stage: key, message }));

    return { stages, next_steps: next };
  }
}
