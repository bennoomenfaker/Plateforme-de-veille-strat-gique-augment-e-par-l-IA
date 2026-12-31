import { explainCriticality } from './risk-math';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActionItemStatus,
  DecisionPriority,
  Prisma,
  RecommendationStatus,
  RiskValidationStatus,
} from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import {
  computeCriticality,
  IMPACT_SCALE,
  normalizeRiskThresholds,
  PROBABILITY_SCALE,
  type RiskThresholds,
} from './risk-math';
import { assessRiskConfidence, type RiskConfidence } from './risk-confidence';
import { canConfirmFact, canDecide } from '../source-registry/admiralty';
import { ahpImpact, DEFAULT_AHP_WEIGHTS, type AHPImpactScores, type AHPWeights } from './strategic-methods.service';

const VALID_VALIDATION_STATUSES: readonly RiskValidationStatus[] = [
  'PROPOSED',
  'VALIDATED',
  'REJECTED',
];

const VALID_REC_STATUSES: readonly RecommendationStatus[] = [
  'PROPOSED',
  'VALIDATED',
  'REJECTED',
  'IN_PROGRESS',
  'COMPLETED',
];

const VALID_PRIORITIES: readonly DecisionPriority[] = [
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
];

const VALID_ACTION_STATUSES: readonly ActionItemStatus[] = [
  'TODO',
  'IN_PROGRESS',
  'COMPLETED',
  'BLOCKED',
  'CANCELLED',
];

export interface CreateRiskInput {
  title: string;
  description: string;
  origin?: string;
  probability: number;
  probability_justification: string;
  impact: number;
  impact_dimensions?: AHPImpactScores;
  impact_justification: string;
  time_horizon?: string;
  consequences?: string;
  preventive_measures?: string;
  corrective_measures?: string;
  proposed_owner?: string;
  source_insight_id?: string;
  source_weak_signal_id?: string;
  evidence_ids?: string[];
  hypothesis_ids?: string[];
}

export interface UpdateRiskInput extends Partial<CreateRiskInput> {
  change_reason?: string;
}

export interface CreateRecommendationInput {
  title: string;
  strategic_finding: string;
  interpretation?: string;
  objective?: string;
  proposed_action: string;
  priority?: DecisionPriority;
  time_horizon?: string;
  proposed_owner?: string;
  resources_needed?: string;
  kpi?: string;
  expected_outcome?: string;
  inaction_risk?: string;
  origin?: string;
  source_risk_id?: string;
  source_insight_id?: string;
  evidence_ids?: string[];
  hypothesis_ids?: string[];
}

@Injectable()
export class DecisionService {
  constructor(private readonly prisma: PrismaService) {}

  private async computeRiskConfidence(
    projectId: string,
    evidenceIds: readonly string[],
  ): Promise<RiskConfidence> {
    if (!evidenceIds.length) return assessRiskConfidence([]);
    const evidences = await this.prisma.evidence.findMany({
      where: { project_id: projectId, id: { in: [...new Set(evidenceIds)] } },
      select: {
        verified: true,
        reliability_grade: true,
        independence_key: true,
        polarity: true,
      },
    });
    return assessRiskConfidence(evidences);
  }

  private confidenceFields(confidence: RiskConfidence) {
    return {
      information_confidence_level: confidence.level,
      information_confidence_rationale: confidence.rationale,
      independent_source_count: confidence.independent_source_count,
      confidence_rules_version: confidence.rules_version,
    };
  }

  // -------------------------------------------------------------------------
  // Validation d'isolation des relations liées (preuves / hypothèses / insights)
  // -------------------------------------------------------------------------
  private async validateLinkedRefs(
    projectId: string,
    refs: {
      evidence_ids?: string[];
      hypothesis_ids?: string[];
      source_insight_id?: string;
      source_weak_signal_id?: string;
      source_risk_id?: string;
    },
  ) {
    if (refs.evidence_ids && refs.evidence_ids.length > 0) {
      const unique = [...new Set(refs.evidence_ids.filter(Boolean))];
      const found = await this.prisma.evidence.findMany({
        where: { project_id: projectId, id: { in: unique } },
        select: { id: true, verified: true },
      });
      if (found.length !== unique.length) {
        throw new BadRequestException(
          'Une ou plusieurs preuves référencées n’appartiennent pas à ce projet.',
        );
      }
      // Lot 2 (phase analyse) : une preuve non vérifiée (citation non
      // retrouvée mot pour mot dans le document) ne peut soutenir ni un
      // risque ni une recommandation. Même règle que le corpus du
      // CrossDocumentService, qui ne lit que les preuves vérifiées.
      const unverified = found.filter((row) => !row.verified);
      if (unverified.length > 0) {
        throw new BadRequestException(
          'Une ou plusieurs preuves référencées ne sont pas vérifiées : une citation non vérifiée ne peut pas soutenir une conclusion stratégique.',
        );
      }
    }

    if (refs.hypothesis_ids && refs.hypothesis_ids.length > 0) {
      const unique = [...new Set(refs.hypothesis_ids.filter(Boolean))];
      const found = await this.prisma.projectHypothesis.findMany({
        where: {
          id: { in: unique },
          axis: { objective: { project_id: projectId } },
        },
        select: { id: true },
      });
      if (found.length !== unique.length) {
        throw new BadRequestException(
          'Une ou plusieurs hypothèses référencées n’appartiennent pas à ce projet.',
        );
      }
    }

    // Chaque référence fournie est contrôlée indépendamment : un insight
    // valide ne doit jamais court-circuiter le contrôle du signal faible,
    // des preuves, des hypothèses ou du risque source.
    let linkedInsight: { id: string; category: string | null } | null = null;
    if (refs.source_insight_id) {
      const insight = await this.prisma.insight.findFirst({
        where: { id: refs.source_insight_id, project_id: projectId },
        select: { id: true, category: true },
      });
      if (!insight) {
        throw new BadRequestException(
          'L’insight référencé n’appartient pas à ce projet.',
        );
      }
      linkedInsight = insight;
    }

    if (refs.source_weak_signal_id) {
      const weakSignal = await this.prisma.weakSignal.findFirst({
        where: { id: refs.source_weak_signal_id, project_id: projectId },
        select: { id: true, review_status: true },
      });
      if (!weakSignal) {
        throw new BadRequestException(
          'Le signal faible référencé n’appartient pas à ce projet.',
        );
      }
      if (weakSignal.review_status === 'REJECTED') {
        throw new BadRequestException(
          'Un signal faible rejeté par un analyste ne peut pas être lié à un risque.',
        );
      }
    }

    if (refs.source_risk_id) {
      const risk = await this.prisma.risk.findFirst({
        where: { id: refs.source_risk_id, project_id: projectId },
        select: { id: true },
      });
      if (!risk) {
        throw new BadRequestException(
          'Le risque référencé n’appartient pas à ce projet.',
        );
      }
    }
    return linkedInsight;
  }

  private async getProjectThresholds(projectId: string): Promise<RiskThresholds> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { risk_thresholds: true },
    });
    if (!project) throw new NotFoundException('Projet introuvable.');
    return normalizeRiskThresholds(project.risk_thresholds);
  }

  // -------------------------------------------------------------------------
  // RISQUES & MATRICE DE CRITICITÉ 5×5
  // -------------------------------------------------------------------------

  async updateRiskThresholds(projectId: string, thresholds: Partial<RiskThresholds>) {
    const lowMax = Number(thresholds.lowMax);
    const moderateMax = Number(thresholds.moderateMax);
    const highMax = Number(thresholds.highMax);

    if (
      !Number.isInteger(lowMax) ||
      !Number.isInteger(moderateMax) ||
      !Number.isInteger(highMax) ||
      lowMax < 1 ||
      lowMax >= moderateMax ||
      moderateMax >= highMax ||
      highMax >= 25
    ) {
      throw new BadRequestException(
        'Seuils invalides : attendu 1 <= lowMax < moderateMax < highMax < 25.',
      );
    }

    const stored: RiskThresholds = { lowMax, moderateMax, highMax, criticalMax: 25 };

    await this.prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: projectId },
        data: { risk_thresholds: stored as unknown as Prisma.InputJsonValue },
      });

      // Recalcule le niveau de chaque risque existant du projet selon les nouveaux seuils.
      const risks = await tx.risk.findMany({ where: { project_id: projectId } });
      for (const risk of risks) {
        const calc = computeCriticality(risk.probability, risk.impact, stored);
        if (calc.level !== risk.level || calc.criticality !== risk.criticality) {
          await tx.risk.update({
            where: { id: risk.id },
            data: { criticality: calc.criticality, level: calc.level },
          });
        }
      }
    });

    return { thresholds: stored };
  }

  async createRisk(
    projectId: string,
    actorUserId: string,
    input: CreateRiskInput,
  ) {
    if (!input.title?.trim()) {
      throw new BadRequestException('L’intitulé du risque est obligatoire.');
    }
    if (!input.description?.trim()) {
      throw new BadRequestException('La description du risque est obligatoire.');
    }
    if (
      !input.probability_justification?.trim() ||
      input.probability_justification.trim().length < 5
    ) {
      throw new BadRequestException(
        'La justification de la probabilité est obligatoire (au moins 5 caractères).',
      );
    }
    if (
      !input.impact_justification?.trim() ||
      input.impact_justification.trim().length < 5
    ) {
      throw new BadRequestException(
        'La justification de l’impact est obligatoire (au moins 5 caractères).',
      );
    }

    const linkedInsight = await this.validateLinkedRefs(projectId, {
      evidence_ids: input.evidence_ids,
      hypothesis_ids: input.hypothesis_ids,
      source_insight_id: input.source_insight_id,
      source_weak_signal_id: input.source_weak_signal_id,
    });
    // Ne jamais transformer automatiquement une opportunité en risque.
    if (linkedInsight?.category === 'OPPORTUNITY') {
      throw new BadRequestException(
        'Une opportunité ne peut pas être convertie directement en risque : les opportunités sont suivies séparément.',
      );
    }

    const thresholds = await this.getProjectThresholds(projectId);
    const projectWeightsRow = await this.prisma.project.findUnique({ where: { id: projectId }, select: { ahp_weights: true } });
    const ahpWeights = (projectWeightsRow?.ahp_weights as AHPWeights | null) ?? DEFAULT_AHP_WEIGHTS;
    const weightedImpact = input.impact_dimensions ? ahpImpact(input.impact_dimensions, ahpWeights) : null;
    const effectiveImpact = weightedImpact === null ? Number(input.impact) : Math.max(1, Math.min(5, Math.round(weightedImpact)));
    const confidence = await this.computeRiskConfidence(projectId, input.evidence_ids ?? []);
    const { criticality, level } = computeCriticality(
      input.probability,
      effectiveImpact,
      thresholds,
    );

    return this.prisma.$transaction(async (tx) => {
      const risk = await tx.risk.create({
        data: {
          project_id: projectId,
          title: input.title.trim(),
          description: input.description.trim(),
          origin: input.origin?.trim() || 'ANALYST',
          probability: Number(input.probability),
          probability_justification: input.probability_justification.trim(),
          impact: effectiveImpact,
          impact_justification: input.impact_justification.trim(),
          criticality,
          level,
          impact_dimensions: input.impact_dimensions ? (input.impact_dimensions as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
          weighted_impact: weightedImpact,
          ...this.confidenceFields(confidence),
          time_horizon: input.time_horizon?.trim() || null,
          consequences: input.consequences?.trim() || null,
          preventive_measures: input.preventive_measures?.trim() || null,
          corrective_measures: input.corrective_measures?.trim() || null,
          proposed_owner: input.proposed_owner?.trim() || null,
          validation_status: 'PROPOSED',
          source_insight_id: input.source_insight_id || null,
          source_weak_signal_id: input.source_weak_signal_id || null,
          evidence_ids: [...new Set(input.evidence_ids ?? [])],
          hypothesis_ids: [...new Set(input.hypothesis_ids ?? [])],
          created_by_user_id: actorUserId,
        },
      });

      await tx.riskHistory.create({
        data: {
          risk_id: risk.id,
          project_id: projectId,
          probability: risk.probability,
          impact: risk.impact,
          criticality: risk.criticality,
          level: risk.level,
          validation_status: risk.validation_status,
          change_reason: 'Création initiale du risque',
          changed_by_user_id: actorUserId,
        },
      });

      return risk;
    });
  }

  async listRisks(
    projectId: string,
    filters: { level?: string; validation_status?: string } = {},
  ) {
    const where: Prisma.RiskWhereInput = {
      project_id: projectId,
      ...(filters.level ? { level: filters.level as any } : {}),
      ...(filters.validation_status
        ? { validation_status: filters.validation_status as RiskValidationStatus }
        : {}),
    };
    const risks = await this.prisma.risk.findMany({
      where,
      orderBy: [{ criticality: 'desc' }, { updated_at: 'desc' }],
      include: {
        history: { orderBy: { created_at: 'desc' }, take: 5 },
        _count: { select: { recommendations: true } },
      },
    });
    return risks.map((risk) => ({
      ...risk,
      information_confidence: {
        level: risk.information_confidence_level,
        rationale: risk.information_confidence_rationale,
        independent_source_count: risk.independent_source_count,
        rules_version: risk.confidence_rules_version,
      },
    }));
  }

  async getRiskDetail(projectId: string, riskId: string) {
    const risk = await this.prisma.risk.findFirst({
      where: { id: riskId, project_id: projectId },
      include: {
        history: { orderBy: { created_at: 'desc' } },
        recommendations: { orderBy: { created_at: 'desc' } },
        sourceWeakSignal: {
          select: {
            id: true,
            entity_name: true,
            entity_type: true,
            score: true,
            review_status: true,
            explanation: true,
            documents: {
              select: { processed_item_id: true, window: true },
              orderBy: { first_linked_at: 'asc' },
            },
          },
        },
      },
    });
    if (!risk) throw new NotFoundException('Risque introuvable pour ce projet.');

    const [evidences, hypotheses] = await Promise.all([
      risk.evidence_ids.length
        ? this.prisma.evidence.findMany({
            where: { project_id: projectId, id: { in: risk.evidence_ids } },
            select: {
              id: true,
              claim: true,
              quote: true,
              polarity: true,
              reliability_grade: true,
              independence_key: true,
              verified: true,
              relevance: true,
              source_url: true,
            },
          })
        : [],
      risk.hypothesis_ids.length
        ? this.prisma.projectHypothesis.findMany({
            where: {
              id: { in: risk.hypothesis_ids },
              axis: { objective: { project_id: projectId } },
            },
            select: { id: true, content: true, statut: true },
          })
        : [],
    ]);

    const information_confidence = assessRiskConfidence(
      evidences.map((evidence) => ({
        verified: evidence.verified,
        reliability_grade: evidence.reliability_grade,
        independence_key: evidence.independence_key,
        polarity: evidence.polarity,
      })),
    );

    const criticality_explanation = explainCriticality(risk.probability, risk.impact, (risk as any).project?.risk_thresholds ?? undefined);
    return { ...risk, evidences, hypotheses, information_confidence, criticality_explanation };
  }

  async updateRisk(
    projectId: string,
    riskId: string,
    actorUserId: string,
    input: UpdateRiskInput,
  ) {
    const existing = await this.prisma.risk.findFirst({
      where: { id: riskId, project_id: projectId },
    });
    if (!existing) throw new NotFoundException('Risque introuvable pour ce projet.');

    if (
      input.evidence_ids ||
      input.hypothesis_ids ||
      input.source_insight_id ||
      input.source_weak_signal_id
    ) {
      const linkedInsight = await this.validateLinkedRefs(projectId, {
        evidence_ids: input.evidence_ids,
        hypothesis_ids: input.hypothesis_ids,
        source_insight_id: input.source_insight_id,
        source_weak_signal_id: input.source_weak_signal_id,
      });
      if (linkedInsight?.category === 'OPPORTUNITY') {
        throw new BadRequestException(
          'Une opportunité ne peut pas être convertie directement en risque.',
        );
      }
    }

    const nextProb = input.probability ?? existing.probability;
    let nextImpact = input.impact ?? existing.impact;
    let weightedImpact: number | null = existing.weighted_impact;
    let impactDimensions: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput = existing.impact_dimensions as Prisma.InputJsonValue ?? Prisma.JsonNull;
    if (input.impact_dimensions) {
      const projectWeightsRow = await this.prisma.project.findUnique({ where: { id: projectId }, select: { ahp_weights: true } });
      const weights = (projectWeightsRow?.ahp_weights as AHPWeights | null) ?? DEFAULT_AHP_WEIGHTS;
      weightedImpact = ahpImpact(input.impact_dimensions, weights);
      nextImpact = Math.max(1, Math.min(5, Math.round(weightedImpact)));
      impactDimensions = input.impact_dimensions as unknown as Prisma.InputJsonValue;
    }
    const nextProbJust =
      input.probability_justification?.trim() ??
      existing.probability_justification;
    const nextImpactJust =
      input.impact_justification?.trim() ?? existing.impact_justification;

    if (nextProbJust.length < 5) {
      throw new BadRequestException(
        'La justification de la probabilité est obligatoire.',
      );
    }
    if (nextImpactJust.length < 5) {
      throw new BadRequestException(
        'La justification de l’impact est obligatoire.',
      );
    }

    const thresholds = await this.getProjectThresholds(projectId);
    const confidence = await this.computeRiskConfidence(
      projectId,
      input.evidence_ids ?? existing.evidence_ids,
    );
    const { criticality, level } = computeCriticality(
      nextProb,
      nextImpact,
      thresholds,
    );

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.risk.update({
        where: { id: existing.id },
        data: {
          title: input.title?.trim() ?? existing.title,
          description: input.description?.trim() ?? existing.description,
          origin: input.origin?.trim() ?? existing.origin,
          probability: Number(nextProb),
          probability_justification: nextProbJust,
          impact: Number(nextImpact),
          impact_dimensions: impactDimensions,
          weighted_impact: weightedImpact,
          impact_justification: nextImpactJust,
          criticality,
          level,
          ...this.confidenceFields(confidence),
          time_horizon:
            input.time_horizon !== undefined
              ? input.time_horizon?.trim() || null
              : existing.time_horizon,
          consequences:
            input.consequences !== undefined
              ? input.consequences?.trim() || null
              : existing.consequences,
          preventive_measures:
            input.preventive_measures !== undefined
              ? input.preventive_measures?.trim() || null
              : existing.preventive_measures,
          corrective_measures:
            input.corrective_measures !== undefined
              ? input.corrective_measures?.trim() || null
              : existing.corrective_measures,
          proposed_owner:
            input.proposed_owner !== undefined
              ? input.proposed_owner?.trim() || null
              : existing.proposed_owner,
          evidence_ids: input.evidence_ids
            ? [...new Set(input.evidence_ids)]
            : existing.evidence_ids,
          hypothesis_ids: input.hypothesis_ids
            ? [...new Set(input.hypothesis_ids)]
            : existing.hypothesis_ids,
          source_weak_signal_id:
            input.source_weak_signal_id !== undefined
              ? input.source_weak_signal_id || null
              : existing.source_weak_signal_id,
        },
      });

      await tx.riskHistory.create({
        data: {
          risk_id: updated.id,
          project_id: projectId,
          probability: updated.probability,
          impact: updated.impact,
          criticality: updated.criticality,
          level: updated.level,
          validation_status: updated.validation_status,
          change_reason: input.change_reason?.trim() || 'Mise à jour du risque',
          changed_by_user_id: actorUserId,
        },
      });

      return updated;
    });
  }

  async validateRisk(
    projectId: string,
    riskId: string,
    actorUserId: string,
    status: string,
    comment?: string,
  ) {
    if (!VALID_VALIDATION_STATUSES.includes(status as RiskValidationStatus)) {
      throw new BadRequestException(
        'Statut invalide : attendu PROPOSED, VALIDATED ou REJECTED.',
      );
    }

    const existing = await this.prisma.risk.findFirst({
      where: { id: riskId, project_id: projectId },
    });
    if (!existing) throw new NotFoundException('Risque introuvable pour ce projet.');

    if (status === 'VALIDATED' && ['HIGH', 'CRITICAL'].includes(existing.level)) {
      const evidence = existing.evidence_ids.length
        ? await this.prisma.evidence.findMany({
            where: { project_id: projectId, id: { in: existing.evidence_ids }, verified: true },
            select: { evidence_level: true, independence_key: true, source_url: true },
          })
        : [];
      const proofCheck = canDecide(evidence.map((row) => ({
        level: row.evidence_level,
        verified: true,
        group: row.independence_key,
      })), 'STRATEGIC');
      if (!proofCheck.allowed) throw new BadRequestException(proofCheck.reason);

      const sourceNames = [...new Set(evidence.map((row) => row.independence_key).filter((key): key is string => !!key))];
      const ratings = await this.prisma.sourceReliability.findMany({
        where: { project_id: projectId, source_name: { in: sourceNames } },
        select: { source_name: true, reliability: true, credibility: true },
      });
      const ratedSources = canConfirmFact(ratings.map((rating) => ({
        group: rating.source_name,
        reliability: rating.reliability as 'A' | 'B' | 'C' | 'D' | 'E' | 'F',
        credibility: rating.credibility as 1 | 2 | 3 | 4 | 5 | 6,
      })));
      if (!ratedSources.confirmed) {
        throw new BadRequestException('Risque élevé ou critique : évaluez au moins deux sources indépendantes (Amirauté A–F × crédibilité 1–6, score composite ≥ 0,48) avant validation.');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.risk.update({
        where: { id: existing.id },
        data: {
          validation_status: status as RiskValidationStatus,
          validated_by_user_id: actorUserId,
          validated_at: new Date(),
          validation_comment: comment?.trim() || null,
        },
      });

      await tx.riskHistory.create({
        data: {
          risk_id: updated.id,
          project_id: projectId,
          probability: updated.probability,
          impact: updated.impact,
          criticality: updated.criticality,
          level: updated.level,
          validation_status: updated.validation_status,
          change_reason: comment?.trim() || `Statut passé à ${status}`,
          changed_by_user_id: actorUserId,
        },
      });

      return updated;
    });
  }

  async deleteRisk(projectId: string, riskId: string) {
    const existing = await this.prisma.risk.findFirst({
      where: { id: riskId, project_id: projectId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Risque introuvable pour ce projet.');
    await this.prisma.risk.delete({ where: { id: existing.id } });
    return { deleted: true, id: existing.id };
  }

  /** Agrégation complète pour la matrice interactive 5×5. */
  async getRiskMatrix(projectId: string) {
    const [thresholds, risks, opportunities, threats] = await Promise.all([
      this.getProjectThresholds(projectId),
      this.prisma.risk.findMany({
        where: { project_id: projectId },
        orderBy: [{ criticality: 'desc' }, { updated_at: 'desc' }],
      }),
      this.prisma.insight.findMany({
        where: {
          project_id: projectId,
          type: 'STRATEGIC',
          category: 'OPPORTUNITY',
        },
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          origin: true,
          evidence_count: true,
          metadata: true,
          hypothesisEvaluationLinks: {
            select: {
              hypothesis_evaluation_id: true,
              evaluation: { select: { hypothesis_id: true } },
            },
          },
          created_at: true,
        },
      }),
      // Lot 5 (étape G du brief analyse) : les menaces sont exposées
      // séparément des risques P×I, comme les opportunités. Une menace
      // identifiée (insight) n'est jamais une criticité de risque.
      this.prisma.insight.findMany({
        where: {
          project_id: projectId,
          type: 'STRATEGIC',
          category: 'THREAT',
        },
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          origin: true,
          evidence_count: true,
          metadata: true,
          hypothesisEvaluationLinks: {
            select: {
              hypothesis_evaluation_id: true,
              evaluation: { select: { hypothesis_id: true } },
            },
          },
          created_at: true,
        },
      }),
    ]);

    const cells: Array<{
      probability: number;
      impact: number;
      criticality: number;
      level: string;
      count: number;
      risks: Array<{
        id: string;
        title: string;
        validation_status: string;
        criticality: number;
        level: string;
        time_horizon: string | null;
        proposed_owner: string | null;
      }>;
    }> = [];

    for (let p = 5; p >= 1; p--) {
      for (let i = 1; i <= 5; i++) {
        const calc = computeCriticality(p, i, thresholds);
        const matching = risks.filter(
          (r) => r.probability === p && r.impact === i,
        );
        cells.push({
          probability: p,
          impact: i,
          criticality: calc.criticality,
          level: calc.level,
          count: matching.length,
          risks: matching.map((r) => ({
            id: r.id,
            title: r.title,
            validation_status: r.validation_status,
            criticality: r.criticality,
            level: r.level,
            time_horizon: r.time_horizon,
            proposed_owner: r.proposed_owner,
          })),
        });
      }
    }

    const by_level = {
      LOW: risks.filter((r) => r.level === 'LOW').length,
      MODERATE: risks.filter((r) => r.level === 'MODERATE').length,
      HIGH: risks.filter((r) => r.level === 'HIGH').length,
      CRITICAL: risks.filter((r) => r.level === 'CRITICAL').length,
    };

    const by_status = {
      PROPOSED: risks.filter((r) => r.validation_status === 'PROPOSED').length,
      VALIDATED: risks.filter((r) => r.validation_status === 'VALIDATED').length,
      REJECTED: risks.filter((r) => r.validation_status === 'REJECTED').length,
    };

    // Lot 5 : classification déterministe identifiée vs hypothèse.
    // VALIDATED (validation humaine) = identifiée ; PROPOSED = hypothèse
    // en attente d'arbitrage ; REJECTED = écartée. Aucun acteur n'est
    // inventé : seuls les liens hypothèse existants sont exposés.
    const directionOf = (row: any) => {
      const hypothesisIds = [
        ...new Set<string>(
          (row.hypothesisEvaluationLinks ?? [])
            .map((l: any) => l?.evaluation?.hypothesis_id)
            .filter(Boolean),
        ),
      ];
      const level =
        row.status === 'VALIDATED'
          ? 'IDENTIFIED'
          : row.status === 'REJECTED'
            ? 'REJECTED'
            : 'HYPOTHESIS';
      return { ...row, direction_level: level, hypothesis_ids: hypothesisIds };
    };
    const oppDirections = opportunities.map(directionOf);
    const threatDirections = threats.map(directionOf);
    const countLevel = (rows: any[], level: string) =>
      rows.filter((r) => r.direction_level === level).length;
    const strategicDirections = {
      opportunities: {
        identified: countLevel(oppDirections, 'IDENTIFIED'),
        hypothesis: countLevel(oppDirections, 'HYPOTHESIS'),
        rejected: countLevel(oppDirections, 'REJECTED'),
        items: oppDirections,
      },
      threats: {
        identified: countLevel(threatDirections, 'IDENTIFIED'),
        hypothesis: countLevel(threatDirections, 'HYPOTHESIS'),
        rejected: countLevel(threatDirections, 'REJECTED'),
        items: threatDirections,
      },
      note: 'Une même évolution peut figurer à la fois en opportunité et en menace selon les hypothèses concernées ; les deux lectures sont conservées séparément et jamais fusionnées en criticité.',
    };

    return {
      project_id: projectId,
      thresholds,
      scales: {
        probability: PROBABILITY_SCALE,
        impact: IMPACT_SCALE,
      },
      summary: {
        total_risks: risks.length,
        by_level,
        by_status,
        opportunities_count: opportunities.length,
        threats_count: threats.length,
      },
      cells,
      opportunities_separate: opportunities,
      threats_separate: threats,
      strategic_directions: strategicDirections,
    };
  }

  // -------------------------------------------------------------------------
  // RECOMMANDATIONS STRATÉGIQUES
  // -------------------------------------------------------------------------

  async createRecommendation(
    projectId: string,
    actorUserId: string,
    input: CreateRecommendationInput,
  ) {
    if (!input.title?.trim()) {
      throw new BadRequestException('L’intitulé de la recommandation est obligatoire.');
    }
    if (!input.strategic_finding?.trim()) {
      throw new BadRequestException('Le constat stratégique est obligatoire.');
    }
    if (!input.proposed_action?.trim()) {
      throw new BadRequestException('L’action proposée est obligatoire.');
    }
    if (input.priority && !VALID_PRIORITIES.includes(input.priority)) {
      throw new BadRequestException('Priorité invalide.');
    }

    await this.validateLinkedRefs(projectId, {
      evidence_ids: input.evidence_ids,
      hypothesis_ids: input.hypothesis_ids,
      source_insight_id: input.source_insight_id,
      source_risk_id: input.source_risk_id,
    });

    return this.prisma.recommendation.create({
      data: {
        project_id: projectId,
        title: input.title.trim(),
        strategic_finding: input.strategic_finding.trim(),
        interpretation: input.interpretation?.trim() || null,
        objective: input.objective?.trim() || null,
        proposed_action: input.proposed_action.trim(),
        priority: input.priority ?? 'MEDIUM',
        time_horizon: input.time_horizon?.trim() || null,
        proposed_owner: input.proposed_owner?.trim() || null,
        resources_needed: input.resources_needed?.trim() || null,
        kpi: input.kpi?.trim() || null,
        expected_outcome: input.expected_outcome?.trim() || null,
        inaction_risk: input.inaction_risk?.trim() || null,
        status: 'PROPOSED',
        origin: input.origin?.trim() || 'ANALYST',
        source_risk_id: input.source_risk_id || null,
        source_insight_id: input.source_insight_id || null,
        evidence_ids: [...new Set(input.evidence_ids ?? [])],
        hypothesis_ids: [...new Set(input.hypothesis_ids ?? [])],
        created_by_user_id: actorUserId,
      },
    });
  }

  async listRecommendations(projectId: string, status?: string) {
    const where: Prisma.RecommendationWhereInput = {
      project_id: projectId,
      ...(status ? { status: status as RecommendationStatus } : {}),
    };
    return this.prisma.recommendation.findMany({
      where,
      orderBy: [{ created_at: 'desc' }],
      include: {
        source_risk: {
          select: { id: true, title: true, criticality: true, level: true },
        },
        _count: { select: { actionItems: true } },
      },
    });
  }

  async updateRecommendationStatus(
    projectId: string,
    recId: string,
    actorUserId: string,
    status: string,
    comment?: string,
  ) {
    if (!VALID_REC_STATUSES.includes(status as RecommendationStatus)) {
      throw new BadRequestException(
        'Statut invalide : attendu PROPOSED, VALIDATED, REJECTED, IN_PROGRESS ou COMPLETED.',
      );
    }

    const existing = await this.prisma.recommendation.findFirst({
      where: { id: recId, project_id: projectId },
    });
    if (!existing) {
      throw new NotFoundException('Recommandation introuvable pour ce projet.');
    }

    return this.prisma.recommendation.update({
      where: { id: existing.id },
      data: {
        status: status as RecommendationStatus,
        validated_by_user_id: actorUserId,
        validated_at: new Date(),
        validation_comment: comment?.trim() || existing.validation_comment,
      },
    });
  }

  async deleteRecommendation(projectId: string, recId: string) {
    const existing = await this.prisma.recommendation.findFirst({
      where: { id: recId, project_id: projectId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Recommandation introuvable pour ce projet.');
    }
    await this.prisma.recommendation.delete({ where: { id: existing.id } });
    return { deleted: true, id: existing.id };
  }

  // -------------------------------------------------------------------------
  // PLANS D'ACTION & ACTIONS
  // -------------------------------------------------------------------------

  async createActionPlan(
    projectId: string,
    actorUserId: string,
    input: { title: string; description?: string },
  ) {
    if (!input.title?.trim()) {
      throw new BadRequestException('Le titre du plan d’action est obligatoire.');
    }
    return this.prisma.actionPlan.create({
      data: {
        project_id: projectId,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        status: 'ACTIVE',
        created_by_user_id: actorUserId,
      },
      include: { items: true },
    });
  }

  async listActionPlans(projectId: string) {
    const plans = await this.prisma.actionPlan.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
      include: {
        items: {
          orderBy: [{ due_date: 'asc' }, { created_at: 'asc' }],
          include: {
            recommendation: {
              select: { id: true, title: true, status: true },
            },
          },
        },
      },
    });

    return plans.map((plan) => {
      const total = plan.items.length;
      const completed = plan.items.filter((i) => i.status === 'COMPLETED').length;
      const inProgress = plan.items.filter((i) => i.status === 'IN_PROGRESS').length;
      const blocked = plan.items.filter((i) => i.status === 'BLOCKED').length;
      return {
        ...plan,
        progress: {
          total,
          completed,
          in_progress: inProgress,
          blocked,
          completion_percent: total > 0 ? Math.round((completed / total) * 100) : 0,
        },
      };
    });
  }

  async addActionItem(
    projectId: string,
    planId: string,
    input: {
      title: string;
      description?: string;
      recommendation_id?: string;
      owner_name?: string;
      due_date?: string;
      priority?: DecisionPriority;
      kpi?: string;
      expected_outcome?: string;
    },
  ) {
    const plan = await this.prisma.actionPlan.findFirst({
      where: { id: planId, project_id: projectId },
      select: { id: true },
    });
    if (!plan) throw new NotFoundException('Plan d’action introuvable pour ce projet.');
    if (!input.title?.trim()) {
      throw new BadRequestException('L’intitulé de l’action est obligatoire.');
    }

    if (input.recommendation_id) {
      const rec = await this.prisma.recommendation.findFirst({
        where: { id: input.recommendation_id, project_id: projectId },
        select: { id: true },
      });
      if (!rec) {
        throw new BadRequestException(
          'La recommandation référencée n’appartient pas à ce projet.',
        );
      }
    }

    const dueDate = input.due_date ? new Date(input.due_date) : null;
    if (dueDate && Number.isNaN(dueDate.getTime())) {
      throw new BadRequestException('Échéance invalide.');
    }

    return this.prisma.actionItem.create({
      data: {
        action_plan_id: plan.id,
        project_id: projectId,
        recommendation_id: input.recommendation_id || null,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        owner_name: input.owner_name?.trim() || null,
        due_date: dueDate,
        priority:
          input.priority && VALID_PRIORITIES.includes(input.priority)
            ? input.priority
            : 'MEDIUM',
        status: 'TODO',
        kpi: input.kpi?.trim() || null,
        expected_outcome: input.expected_outcome?.trim() || null,
      },
    });
  }

  async updateActionItem(
    projectId: string,
    itemId: string,
    input: {
      status?: string;
      owner_name?: string;
      due_date?: string;
      priority?: string;
      kpi?: string;
      expected_outcome?: string;
      completion_note?: string;
    },
  ) {
    const existing = await this.prisma.actionItem.findFirst({
      where: { id: itemId, project_id: projectId },
    });
    if (!existing) throw new NotFoundException('Action introuvable pour ce projet.');

    if (
      input.status &&
      !VALID_ACTION_STATUSES.includes(input.status as ActionItemStatus)
    ) {
      throw new BadRequestException('Statut d’action invalide.');
    }
    if (
      input.priority &&
      !VALID_PRIORITIES.includes(input.priority as DecisionPriority)
    ) {
      throw new BadRequestException('Priorité invalide.');
    }

    const nextStatus = (input.status as ActionItemStatus) ?? existing.status;

    return this.prisma.actionItem.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        owner_name:
          input.owner_name !== undefined
            ? input.owner_name?.trim() || null
            : existing.owner_name,
        due_date:
          input.due_date !== undefined
            ? input.due_date
              ? new Date(input.due_date)
              : null
            : existing.due_date,
        priority: (input.priority as DecisionPriority) ?? existing.priority,
        kpi: input.kpi !== undefined ? input.kpi?.trim() || null : existing.kpi,
        expected_outcome:
          input.expected_outcome !== undefined
            ? input.expected_outcome?.trim() || null
            : existing.expected_outcome,
        completion_note:
          input.completion_note !== undefined
            ? input.completion_note?.trim() || null
            : existing.completion_note,
        completed_at:
          nextStatus === 'COMPLETED'
            ? existing.completed_at ?? new Date()
            : null,
      },
    });
  }

  async deleteActionItem(projectId: string, itemId: string) {
    const existing = await this.prisma.actionItem.findFirst({
      where: { id: itemId, project_id: projectId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Action introuvable pour ce projet.');
    await this.prisma.actionItem.delete({ where: { id: existing.id } });
    return { deleted: true, id: existing.id };
  }

  /** Lot 8 : lecture transversale des journaux humains déjà persistés. */
  /** CH-6 : prévisualisation P×I avec seuils fournis (ou ceux du projet), sans persistance. */
  async previewCriticality(projectId: string, body: any) {
    const probability = Number(body?.probability);
    const impact = Number(body?.impact);
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { risk_thresholds: true } });
    const thresholds = body?.thresholds ?? (project as any)?.risk_thresholds ?? undefined;
    return explainCriticality(probability, impact, thresholds);
  }

  async getValidationHistory(projectId: string, requestedLimit = 100) {
    const limit = Math.min(200, Math.max(1, Math.trunc(requestedLimit) || 100));
    const [qualificationReviews, craapReviews, riskHistory] = await Promise.all([
      this.prisma.documentQualificationReview.findMany({
        where: { project_id: projectId },
        orderBy: { created_at: 'desc' },
        take: limit,
        select: {
          id: true,
          processed_item_id: true,
          decision: true,
          comment: true,
          created_at: true,
        },
      }),
      this.prisma.craapEvaluationReview.findMany({
        where: { project_id: projectId },
        orderBy: { created_at: 'desc' },
        take: limit,
        select: {
          id: true,
          processed_item_id: true,
          action: true,
          comment: true,
          created_at: true,
        },
      }),
      this.prisma.riskHistory.findMany({
        where: { project_id: projectId },
        orderBy: { created_at: 'desc' },
        take: limit,
        select: {
          id: true,
          risk_id: true,
          validation_status: true,
          change_reason: true,
          created_at: true,
        },
      }),
    ]);

    const events = [
      ...qualificationReviews.map((row) => ({
        id: row.id,
        domain: 'QUALIFICATION' as const,
        item_id: row.processed_item_id,
        action: row.decision,
        note: row.comment,
        created_at: row.created_at,
      })),
      ...craapReviews.map((row) => ({
        id: row.id,
        domain: 'CRAAP' as const,
        item_id: row.processed_item_id,
        action: row.action,
        note: row.comment,
        created_at: row.created_at,
      })),
      ...riskHistory.map((row) => ({
        id: row.id,
        domain: 'RISK' as const,
        item_id: row.risk_id,
        action: row.validation_status,
        note: row.change_reason,
        created_at: row.created_at,
      })),
    ].sort((left, right) => right.created_at.getTime() - left.created_at.getTime());

    return {
      limit,
      events,
      sources: {
        QUALIFICATION: qualificationReviews.length,
        CRAAP: craapReviews.length,
        RISK: riskHistory.length,
      },
      not_covered: [
        'Les transitions de recommandations ne disposent pas encore d’un journal append-only dédié.',
        'Les décisions d’insights ne sont pas agrégées dans cette chronologie.',
      ],
    };
  }
}
