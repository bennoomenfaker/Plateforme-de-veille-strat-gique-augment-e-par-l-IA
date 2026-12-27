import { AiEnrichmentService } from './ai-enrichment.service';

function buildService(opts: {
  evaluation: any;
  evidences: any[];
  minRelevance?: number;
}) {
  const prisma: any = {
    hypothesisEvaluation: {
      findUnique: jest.fn().mockResolvedValue(opts.evaluation),
    },
    enrichedItem: { findMany: jest.fn().mockResolvedValue([]) },
    evidence: {
      findMany: jest.fn().mockResolvedValue(opts.evidences),
    },
  };
  const sources: any = {
    getQcvConfig: jest
      .fn()
      .mockResolvedValue({ minRelevance: opts.minRelevance ?? 0.5 }),
  };
  const service = new AiEnrichmentService(prisma, {} as any, sources, {} as any);
  return { service, prisma };
}

const ev = (over: any) => ({
  id: 'e1',
  claim: 'claim',
  quote: 'quote',
  polarity: 'SUPPORT',
  reliability_grade: 'B',
  relevance: 0.9,
  weight: 0.8,
  source_url: 'https://a.example/1',
  independence_key: 'a.example',
  quote_hash: 'h1',
  is_official: false,
  analysis_version: 1,
  verified: true,
  created_at: new Date('2026-01-01'),
  ...over,
});

describe('Lot 4 — getHypothesisEvaluationDetail (étape E : hypothèses + QCV)', () => {
  it('groupe les preuves exploitables par polarité y compris NEUTRAL, expose lacunes et historique par version', async () => {
    const { service } = buildService({
      evaluation: {
        id: 'eval1',
        hypothesis_id: 'h1',
        project_id: 'p1',
        status: 'PARTIALLY_SUPPORTED',
        status_reason: 'MIXED',
        weighted_score: 0.2,
        independent_evidence_count: 3,
        analysis_version: 2,
      },
      evidences: [
        ev({ id: 'e1', polarity: 'SUPPORT', analysis_version: 1 }),
        ev({
          id: 'e2',
          polarity: 'CONTRADICT',
          independence_key: 'b.example',
          quote_hash: 'h2',
          analysis_version: 2,
        }),
        ev({
          id: 'e3',
          polarity: 'NEUTRAL',
          independence_key: 'c.example',
          quote_hash: 'h3',
          analysis_version: 2,
        }),
        ev({
          id: 'e4',
          polarity: 'SUPPORT',
          relevance: 0.1,
          independence_key: 'd.example',
          quote_hash: 'h4',
          analysis_version: 2,
        }),
      ],
    });

    const detail: any = await service.getHypothesisEvaluationDetail('p1', 'h1');

    expect(detail.evaluation.status).toBe('PARTIALLY_SUPPORTED');
    expect(detail.verified_evidence_count).toBe(4);
    expect(detail.exploitable_evidence_count).toBe(3);
    expect(detail.excluded_low_relevance_count).toBe(1);
    expect(detail.evidence_by_polarity.SUPPORT).toHaveLength(1);
    expect(detail.evidence_by_polarity.CONTRADICT).toHaveLength(1);
    expect(detail.evidence_by_polarity.NEUTRAL).toHaveLength(1);
    expect(detail.gaps.join(' ')).toMatch(/Contradiction active/);
    // Historique reconstruit : une entrée par version, triée asc.
    expect(detail.history.map((h: any) => h.analysis_version)).toEqual([1, 2]);
    expect(detail.history[0].support_count).toBe(1);
    expect(detail.history[1].evidence_count).toBe(3);
    expect(detail.history[1].excluded_low_relevance_count).toBe(1);
    expect(detail.history_note).toMatch(/source de vérité/);
  });

  it('signale l’absence de preuves et la corroboration insuffisante', async () => {
    const { service } = buildService({
      evaluation: {
        id: 'eval2',
        hypothesis_id: 'h2',
        project_id: 'p1',
        status: 'OPEN',
        status_reason: 'NO_EVIDENCE',
        weighted_score: null,
        independent_evidence_count: 0,
        analysis_version: 1,
      },
      evidences: [],
    });

    const detail: any = await service.getHypothesisEvaluationDetail('p1', 'h2');
    expect(detail.evidence_by_polarity).toEqual({
      SUPPORT: [],
      CONTRADICT: [],
      NEUTRAL: [],
    });
    expect(detail.gaps.join(' ')).toMatch(/Aucune preuve vérifiée/);
    expect(detail.gaps.join(' ')).toMatch(/Corroboration insuffisante/);
    expect(detail.history).toEqual([]);
  });

  it('refuse une évaluation appartenant à un autre projet (isolation)', async () => {
    const { service } = buildService({
      evaluation: {
        id: 'eval3',
        hypothesis_id: 'h3',
        project_id: 'autre-projet',
        status: 'OPEN',
        independent_evidence_count: 0,
      },
      evidences: [],
    });
    await expect(
      service.getHypothesisEvaluationDetail('p1', 'h3'),
    ).rejects.toThrow(/introuvable pour ce projet/);
  });
});
