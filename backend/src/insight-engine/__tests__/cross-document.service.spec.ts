import { CrossDocumentService } from '../cross-document.service';

describe('CrossDocumentService — croisement multidocumentaire déterministe', () => {
  it('détecte les convergences indépendantes, préserve les contradictions et expose les incertitudes', async () => {
    const prisma = {
      project: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'p1',
          objectives: [
            {
              axes: [
                {
                  name: 'Concurrence',
                  hypotheses: [
                    { id: 'h1', content: 'Arrivée de nouveaux entrants low-cost' },
                    { id: 'h2', content: 'Évolution réglementaire européenne' },
                  ],
                },
              ],
            },
          ],
        }),
      },
      evidence: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'e1',
            enriched_item_id: 'en1',
            hypothesis_id: 'h1',
            claim: 'Entrant A annoncé',
            quote: 'La compagnie A ouvre trois liaisons.',
            polarity: 'SUPPORT',
            reliability_grade: 'B',
            relevance: 0.9,
            source_url: 'https://source-a.example/1',
            independence_key: 'source-a.example',
          },
          {
            id: 'e2',
            enriched_item_id: 'en2',
            hypothesis_id: 'h1',
            claim: 'Entrant B annoncé',
            quote: 'La compagnie B lance une offre low-cost.',
            polarity: 'SUPPORT',
            reliability_grade: 'A',
            relevance: 0.85,
            source_url: 'https://source-b.example/2',
            independence_key: 'source-b.example',
          },
          {
            id: 'e3',
            enriched_item_id: 'en3',
            hypothesis_id: 'h1',
            claim: 'Capacité stable',
            quote: 'Aucune augmentation nette des sièges.',
            polarity: 'CONTRADICT',
            reliability_grade: 'B',
            relevance: 0.75,
            source_url: 'https://source-c.example/3',
            independence_key: 'source-c.example',
          },
        ]),
      },
      hypothesisEvaluation: {
        findMany: jest.fn().mockResolvedValue([
          {
            hypothesis_id: 'h1',
            status: 'PARTIALLY_SUPPORTED',
            weighted_score: 0.35,
            exploitable_evidence_count: 3,
            status_reason: 'MIXED',
          },
        ]),
      },
      enrichedItem: {
        count: jest.fn().mockResolvedValue(3),
        findMany: jest.fn().mockResolvedValue([
          { id: 'en1', processed_item_id: 'pr1' },
          { id: 'en2', processed_item_id: 'pr2' },
          { id: 'en3', processed_item_id: 'pr3' },
        ]),
      },
      processedItem: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'pr1', title: 'Doc 1', source_name: 'Source A', published_at: new Date('2026-12-01') },
          { id: 'pr2', title: 'Doc 2', source_name: 'Source B', published_at: new Date('2026-12-02') },
          { id: 'pr3', title: 'Doc 3', source_name: 'Source C', published_at: new Date('2026-12-03') },
        ]),
      },
      insight: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const trendDetection = {
      detectTrends: jest.fn().mockResolvedValue({
        trendingUp: [{ name: 'low-cost', type: 'TOPIC', currentFreq: 4, previousFreq: 1, variationPercent: 300, sourceCount: 3 }],
        trendingDown: [],
        emerging: [],
      }),
    };
    const weakSignalService = {
      getStoredSignals: jest.fn().mockResolvedValue([]),
    };

    const service = new CrossDocumentService(
      prisma as any,
      trendDetection as any,
      weakSignalService as any,
    );
    const result = await service.analyzeProject('p1');

    expect(result.summary.verified_evidence_total).toBe(3);
    expect(result.summary.independent_sources_total).toBe(3);
    expect(result.convergences).toHaveLength(1);
    expect(result.convergences[0].independent_sources_count).toBe(2);
    expect(result.contradictions).toHaveLength(1);
    expect(result.contradictions[0].supporting_evidence).toHaveLength(2);
    expect(result.contradictions[0].contradicting_evidence).toHaveLength(1);
    // h2 has no evidence -> flagged as uncertainty
    expect(result.uncertainties.some((u) => u.hypothesis_id === 'h2')).toBe(true);
    expect(result.evolutions.trending_up[0].name).toBe('low-cost');
  });
});
