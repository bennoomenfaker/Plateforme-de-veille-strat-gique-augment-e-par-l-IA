import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export function bayesianUpdate(prior: number, likelihoodIfTrue: number, likelihoodIfFalse: number) {
  for (const value of [prior, likelihoodIfTrue, likelihoodIfFalse]) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new BadRequestException('Les probabilités doivent être comprises entre 0 et 1.');
  }
  const denominator = likelihoodIfTrue * prior + likelihoodIfFalse * (1 - prior);
  if (denominator <= 0) throw new BadRequestException('Vraisemblances incompatibles avec le prior.');
  const posterior = likelihoodIfTrue * prior / denominator;
  const bayesFactor = likelihoodIfFalse === 0 ? Number.POSITIVE_INFINITY : likelihoodIfTrue / likelihoodIfFalse;
  return { posterior, bayesFactor };
}

/** Paramétrisation explicite (non calibrée) reliant la polarité et la qualité de preuve aux vraisemblances. */
export function estimateLikelihood(strength: number, polarity: string) {
  const q = Math.max(0, Math.min(1, strength));
  const evidenceSignal = 0.5 + 0.45 * q;
  const weakSignal = 0.5 - 0.35 * q;
  if (polarity === 'SUPPORT') return { ifTrue: evidenceSignal, ifFalse: weakSignal };
  if (polarity === 'CONTRADICT') return { ifTrue: weakSignal, ifFalse: evidenceSignal };
  return { ifTrue: 0.5, ifFalse: 0.5 };
}

@Injectable()
export class BayesianUpdateService {
  constructor(private readonly prisma: PrismaService) {}

  async update(projectId: string, hypothesisId: string) {
    const hypothesis = await this.prisma.projectHypothesis.findFirst({
      where: { id: hypothesisId, axis: { objective: { project_id: projectId } } },
      select: { id: true },
    });
    if (!hypothesis) throw new NotFoundException('Hypothèse introuvable dans ce projet.');
    const [evidences, history] = await Promise.all([
      this.prisma.evidence.findMany({ where: { project_id: projectId, hypothesis_id: hypothesisId, verified: true }, orderBy: { created_at: 'asc' }, select: { id: true, polarity: true, reliability: true, relevance: true } }),
      this.prisma.bayesianHistory.findMany({ where: { project_id: projectId, hypothesis_id: hypothesisId }, orderBy: { created_at: 'asc' } }),
    ]);
    const alreadyUsed = new Set(history.map((entry) => entry.evidence_id));
    let probability = history.at(-1)?.posterior ?? 0.5;
    const added = [];
    for (const evidence of evidences) {
      if (alreadyUsed.has(evidence.id)) continue;
      const likelihood = estimateLikelihood(evidence.reliability * evidence.relevance, evidence.polarity);
      const prior = probability;
      const result = bayesianUpdate(prior, likelihood.ifTrue, likelihood.ifFalse);
      probability = result.posterior;
      added.push(await this.prisma.bayesianHistory.create({ data: {
        project_id: projectId,
        hypothesis_id: hypothesisId,
        evidence_id: evidence.id,
        prior,
        posterior: result.posterior,
        bayes_factor: result.bayesFactor,
        interpretation: result.bayesFactor > 1 ? 'Preuve orientée en faveur de l’hypothèse' : result.bayesFactor < 1 ? 'Preuve orientée contre l’hypothèse' : 'Preuve neutre',
      } }));
    }
    return { probability, history: [...history, ...added], newEvidenceCount: added.length, calibration: 'PARAMÉTRISATION NON CALIBRÉE' };
  }

  async getHistory(projectId: string, hypothesisId: string) {
    return this.prisma.bayesianHistory.findMany({ where: { project_id: projectId, hypothesis_id: hypothesisId }, orderBy: { created_at: 'asc' } });
  }
}
