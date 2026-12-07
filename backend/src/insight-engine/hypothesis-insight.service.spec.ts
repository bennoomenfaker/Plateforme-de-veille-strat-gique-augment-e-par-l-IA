import { HypothesisInsightService } from './hypothesis-insight.service';

function buildService(evals: any[], recent: any[] = []) {
  const prisma: any = {
    project: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'p-1',
        objectives: [
          {
            content: 'Objectif',
            axes: [
              {
                name: 'Axe',
                hypotheses: [
                  { id: 'h-1', content: 'Hypothèse testée' },
                  { id: 'h-2', content: 'Hypothèse vide' },
                ],
              },
            ],
          },
        ],
      }),
    },
    hypothesisEvaluation: { findMany: jest.fn().mockResolvedValue(evals) },
    enrichedItem: { findMany: jest.fn().mockResolvedValue(recent) },
  };
  return new HypothesisInsightService(prisma);
}

describe('HypothesisInsightService — la confiance LLM n’est pas un soutien', () => {
  it('ne présente jamais la confiance LLM comme conclusion', async () => {
    const service = buildService([
      {
        hypothesis_id: 'h-1',
        status: 'NEEDS_MORE_RESEARCH',
        status_reason: 'LOW_RELEVANCE_ONLY',
        weighted_score: null,
        confidence: 0.99,
        evidence_count: 4,
        verified_evidence_count: 4,
        exploitable_evidence_count: 0,
        excluded_low_relevance_count: 4,
        independent_evidence_count: 0,
        support_count: 0,
        against_count: 0,
        neutral_count: 0,
      },
    ]);

    const [result] = await service.analyzeHypotheses('p-1');

    expect(result.status).toBe('NEEDS_MORE_RESEARCH');
    expect(result.statusReason).toBe('LOW_RELEVANCE_ONLY');
    expect(result.exploitableEvidenceCount).toBe(0);
    expect(result.excludedLowRelevanceCount).toBe(4);
    expect(result.insight).not.toMatch(/confiance/i);
    expect(result.insight).not.toMatch(/%/);
    expect(result.insight).toContain('4 exclue(s)');
  });

  it('décrit une hypothèse soutenue par ses preuves exploitables', async () => {
    const service = buildService([
      {
        hypothesis_id: 'h-1',
        status: 'SUPPORTED',
        status_reason: 'SUPPORTED',
        weighted_score: 0.42,
        confidence: 0.1,
        evidence_count: 5,
        verified_evidence_count: 5,
        exploitable_evidence_count: 3,
        excluded_low_relevance_count: 2,
        independent_evidence_count: 2,
        support_count: 3,
        against_count: 0,
        neutral_count: 0,
      },
    ]);

    const [result] = await service.analyzeHypotheses('p-1');

    expect(result.weightedScore).toBe(0.42);
    expect(result.insight).toContain('3 preuve(s) exploitable(s)');
    expect(result.insight).toContain('2 source(s) indépendante(s)');
    expect(result.insight).not.toMatch(/confiance/i);
  });
});
