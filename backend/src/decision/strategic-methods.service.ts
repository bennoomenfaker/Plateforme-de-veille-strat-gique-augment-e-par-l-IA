import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma';
import { LlmProviderService } from '../ai-enrichment/llm-provider.service';
import { PrismaService } from '../prisma/prisma.service';

export const AHP_DIMENSIONS = ['financial', 'legal', 'reputational', 'operational', 'strategic'] as const;
export type AHPDimension = (typeof AHP_DIMENSIONS)[number];
export type AHPWeights = Record<AHPDimension, number>;
export type AHPImpactScores = Record<AHPDimension, number>;
export const DEFAULT_AHP_WEIGHTS: AHPWeights = { financial: 0.25, legal: 0.15, reputational: 0.2, operational: 0.2, strategic: 0.2 };

export function normalizeWeights(input: Partial<AHPWeights>): AHPWeights {
  const values = AHP_DIMENSIONS.map((dimension) => Number(input[dimension]));
  if (values.some((value) => !Number.isFinite(value) || value < 0)) throw new BadRequestException('Les cinq poids doivent être des nombres positifs ou nuls.');
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) throw new BadRequestException('La somme des poids doit être supérieure à zéro.');
  return Object.fromEntries(AHP_DIMENSIONS.map((dimension) => [dimension, Number(input[dimension]) / total])) as AHPWeights;
}

export function ahpImpact(scores: AHPImpactScores, weights: AHPWeights): number {
  if (AHP_DIMENSIONS.some((dimension) => !Number.isFinite(scores[dimension]) || scores[dimension] < 1 || scores[dimension] > 5)) throw new BadRequestException('Chaque dimension d’impact doit être entre 1 et 5.');
  return AHP_DIMENSIONS.reduce((sum, dimension) => sum + scores[dimension] * weights[dimension], 0);
}

/** Les comparaisons implicites poids_i/poids_j forment une matrice réciproque cohérente par construction. */
export function ahpConsistencyRatio(_weights: AHPWeights): number { return 0; }

export interface AMDECScores { severity: number; occurrence: number; detection: number }
export function rpn(scores: AMDECScores): number {
  if ([scores.severity, scores.occurrence, scores.detection].some((value) => !Number.isInteger(value) || value < 1 || value > 10)) throw new BadRequestException('Gravité, occurrence et difficulté de détection doivent être entre 1 et 10.');
  return scores.severity * scores.occurrence * scores.detection;
}
export function sensitivityAnalysis(scores: AMDECScores) {
  const baseRpn = rpn(scores);
  return (['severity', 'occurrence', 'detection'] as const).flatMap((parameter) => [-1, 1].map((delta) => {
    const adjusted = { ...scores, [parameter]: Math.max(1, Math.min(10, scores[parameter] + delta)) };
    const nextRpn = rpn(adjusted);
    return { parameter, delta, rpn: nextRpn, changePercent: baseRpn ? Math.round(((nextRpn - baseRpn) / baseRpn) * 100) : 0 };
  }));
}

const POSTURES = ['SUPPORT', 'OPPOSITION', 'NEUTRAL'] as const;
@Injectable()
export class StrategicMethodsService {
  constructor(private readonly prisma: PrismaService, private readonly llm: LlmProviderService) {}

  async getAHP(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { ahp_weights: true } });
    if (!project) throw new NotFoundException('Projet introuvable.');
    const weights = (project.ahp_weights as AHPWeights | null) ?? DEFAULT_AHP_WEIGHTS;
    return { weights, consistencyRatio: ahpConsistencyRatio(weights), consistencyMethod: 'Matrice réciproque implicite dérivée des poids; CR=0 par construction.' };
  }

  async saveAHP(projectId: string, input: Partial<AHPWeights>) {
    const weights = normalizeWeights(input);
    await this.prisma.project.update({ where: { id: projectId }, data: { ahp_weights: weights as unknown as Prisma.InputJsonValue } });
    return { weights, consistencyRatio: ahpConsistencyRatio(weights), consistencyMethod: 'Matrice réciproque implicite dérivée des poids; CR=0 par construction.' };
  }

  async saveAMDEC(projectId: string, riskId: string, scores: AMDECScores) {
    const risk = await this.prisma.risk.findFirst({ where: { id: riskId, project_id: projectId }, select: { id: true } });
    if (!risk) throw new NotFoundException('Risque introuvable dans ce projet.');
    const score = rpn(scores);
    return this.prisma.risk.update({ where: { id: riskId }, data: { amdec_severity: scores.severity, amdec_occurrence: scores.occurrence, amdec_detection: scores.detection, amdec_rpn: score } });
  }

  async listContradictions(projectId: string) {
    const reviews = await this.prisma.contradictionReview.findMany({ where: { project_id: projectId }, orderBy: [{ status: 'asc' }, { updated_at: 'desc' }], take: 300 });
    const ids = [...new Set(reviews.flatMap((review) => [review.evidence_a_id, review.evidence_b_id]))];
    const evidence = ids.length ? await this.prisma.evidence.findMany({ where: { project_id: projectId, id: { in: ids } }, select: { id: true, claim: true, quote: true, source_url: true, independence_key: true } }) : [];
    const byId = new Map(evidence.map((row) => [row.id, row]));
    return reviews.map((review) => ({ ...review, evidence_a: byId.get(review.evidence_a_id) ?? null, evidence_b: byId.get(review.evidence_b_id) ?? null }));
  }

  async detectContradictions(projectId: string) {
    const evidence = await this.prisma.evidence.findMany({ where: { project_id: projectId, verified: true }, orderBy: { created_at: 'desc' }, take: 80, select: { id: true, hypothesis_id: true, claim: true, quote: true, polarity: true, independence_key: true, source_url: true } });
    const pairs: Array<{ a: typeof evidence[number]; b: typeof evidence[number] }> = [];
    for (let left = 0; left < evidence.length; left++) for (let right = left + 1; right < evidence.length; right++) {
      const a = evidence[left], b = evidence[right];
      if (a.hypothesis_id !== b.hypothesis_id || !a.independence_key || a.independence_key === b.independence_key) continue;
      if (a.polarity === 'NEUTRAL' && b.polarity === 'NEUTRAL') continue;
      pairs.push({ a, b });
    }
    const output = [];
    for (const { a, b } of pairs.slice(0, 50)) {
      const prompt = `Compare ces deux preuves sur le même sujet. Évalue similarité sémantique de 0 à 1 et indique la posture de chaque extrait (SUPPORT, OPPOSITION ou NEUTRAL) par rapport à l'affirmation commune. N'infère pas une contradiction à partir d'un simple désaccord d'opinion. Réponds en JSON strict: {"topic":"","similarity":0.0,"postureA":"SUPPORT|OPPOSITION|NEUTRAL","postureB":"SUPPORT|OPPOSITION|NEUTRAL","contradictory":true,"explanation":""}\nA: ${a.claim}\nExtrait A: ${a.quote}\nB: ${b.claim}\nExtrait B: ${b.quote}`;
      let parsed: any;
      try { parsed = this.llm.parseJsonResponse(await this.llm.generate(prompt)); } catch { continue; }
      if (!parsed || parsed.contradictory !== true || !POSTURES.includes(parsed.postureA) || !POSTURES.includes(parsed.postureB)) continue;
      const similarity = Number(parsed.similarity);
      if (!Number.isFinite(similarity) || similarity < 0 || similarity > 1) continue;
      const evidenceA = a.id < b.id ? a.id : b.id;
      const evidenceB = a.id < b.id ? b.id : a.id;
      const saved = await this.prisma.contradictionReview.upsert({
        where: { project_id_evidence_a_id_evidence_b_id: { project_id: projectId, evidence_a_id: evidenceA, evidence_b_id: evidenceB } },
        create: { project_id: projectId, evidence_a_id: evidenceA, evidence_b_id: evidenceB, topic: String(parsed.topic ?? 'Sujet commun').slice(0, 500), similarity, posture_a: a.id === evidenceA ? parsed.postureA : parsed.postureB, posture_b: a.id === evidenceA ? parsed.postureB : parsed.postureA, explanation: String(parsed.explanation ?? '').slice(0, 4000) },
        update: { topic: String(parsed.topic ?? 'Sujet commun').slice(0, 500), similarity, posture_a: a.id === evidenceA ? parsed.postureA : parsed.postureB, posture_b: a.id === evidenceA ? parsed.postureB : parsed.postureA, explanation: String(parsed.explanation ?? '').slice(0, 4000) },
      });
      output.push(saved);
    }
    return { detected: output.length, checkedPairs: Math.min(pairs.length, 50), results: output, note: 'Propositions IA à examiner; elles ne modifient aucun verdict ni risque.' };
  }

  async reviewContradiction(projectId: string, id: string, status: 'CONFIRMED' | 'DISMISSED', userId: string) {
    const row = await this.prisma.contradictionReview.findFirst({ where: { id, project_id: projectId }, select: { id: true } });
    if (!row) throw new NotFoundException('Contradiction à examiner introuvable.');
    if (!['CONFIRMED', 'DISMISSED'].includes(status)) throw new BadRequestException('Statut de revue invalide.');
    return this.prisma.contradictionReview.update({ where: { id }, data: { status, reviewed_by: userId, reviewed_at: new Date() } });
  }
}
