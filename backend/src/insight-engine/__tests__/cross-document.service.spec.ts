import {
  CrossDocumentService,
  explainDivergences,
  type CrossDocEvidenceRef,
} from '../cross-document.service';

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
    // Lot 3 : la contradiction expose une explication déterministe des
    // divergences (ancienneté + fiabilité comparée), sans changer les compteurs.
    expect(Array.isArray(result.contradictions[0].divergence_explanations)).toBe(true);
    expect(result.contradictions[0].divergence_explanations.length).toBeGreaterThanOrEqual(2);
    expect(result.contradictions[0].divergence_explanations.join(' ')).toMatch(/Ancienneté/);
    expect(result.contradictions[0].divergence_explanations.join(' ')).toMatch(/Fiabilité comparée/);
    // h2 has no evidence -> flagged as uncertainty
    expect(result.uncertainties.some((u) => u.hypothesis_id === 'h2')).toBe(true);
    expect(result.evolutions.trending_up[0].name).toBe('low-cost');
  });
});

describe('explainDivergences — Lot 3 (analyse temporelle et explication des contradictions)', () => {
  const ref = (over: Partial<CrossDocEvidenceRef>): CrossDocEvidenceRef => ({
    id: 'x',
    claim: 'c',
    quote: 'q',
    polarity: 'SUPPORT',
    reliability_grade: 'B',
    relevance: 0.8,
    source_url: null,
    independence_key: 'source.example',
    document_title: null,
    source_name: null,
    published_at: null,
    ...over,
  });

  it('explique une divergence par l’ancienneté lorsque les camps ne se recouvrent pas', () => {
    const out = explainDivergences(
      [ref({ published_at: '2026-01-05T00:00:00.000Z', reliability_grade: 'A' })],
      [ref({ polarity: 'CONTRADICT', published_at: '2026-03-10T00:00:00.000Z', independence_key: 'other.example' })],
    );
    expect(out.join(' ')).toMatch(/les preuves favorables sont antérieures/);
    expect(out.join(' ')).toMatch(/05\/01\/2026/);
    expect(out.join(' ')).toMatch(/10\/03\/2026/);
  });

  it('signale le recouvrement temporel et le camp le plus fiable', () => {
    const out = explainDivergences(
      [
        ref({ published_at: '2026-02-01T00:00:00.000Z', reliability_grade: 'E' }),
        ref({
          id: 'y',
          published_at: '2026-02-20T00:00:00.000Z',
          reliability_grade: 'E',
          independence_key: 'second.example',
        }),
      ],
      [
        ref({
          polarity: 'CONTRADICT',
          published_at: '2026-02-10T00:00:00.000Z',
          reliability_grade: 'A',
          independence_key: 'other.example',
        }),
      ],
    );
    expect(out.join(' ')).toMatch(/se recouvrent temporellement/);
    expect(out.join(' ')).toMatch(/Le camp défavorable repose en moyenne sur des sources plus fiables/);
  });

  it('signale les sources communes aux deux polarités et les dates manquantes', () => {
    const out = explainDivergences(
      [ref({ independence_key: 'shared.example', published_at: null })],
      [ref({ polarity: 'CONTRADICT', independence_key: 'shared.example', published_at: null })],
    );
    expect(out.join(' ')).toMatch(/Sources communes : shared\.example/);
    expect(out.join(' ')).toMatch(/Dates manquantes/);
  });

  it('ne fabrique aucune explication temporelle sans dates des deux côtés', () => {
    const out = explainDivergences(
      [ref({ published_at: '2026-01-01T00:00:00.000Z' })],
      [ref({ polarity: 'CONTRADICT', independence_key: 'other.example' })],
    );
    expect(out.join(' ')).not.toMatch(/Ancienneté/);
    expect(out.join(' ')).toMatch(/Dates manquantes/);
  });
});

describe('getEvidenceGraph — Lot 7 (graphe des preuves déterministe)', () => {
  it('construit documents, sources, hypothèses, corroborations, contradictions et origines communes', async () => {
    const ev = (over: any) => ({
      claim: 'claim',
      quote: 'q',
      polarity: 'SUPPORT',
      reliability_grade: 'B',
      relevance: 0.9,
      source_url: null,
      independence_key: 'a.example',
      quote_hash: 'qh1',
      verified: true,
      created_at: new Date('2026-01-01'),
      ...over,
    });
    const prisma: any = {
      project: {
        findUnique: jest.fn().mockResolvedValue({
          objectives: [
            {
              axes: [
                {
                  name: 'Concurrence',
                  hypotheses: [{ id: 'h1', content: 'Entrants low-cost' }],
                },
              ],
            },
          ],
        }),
      },
      evidence: {
        findMany: jest.fn().mockResolvedValue([
          ev({ id: 'e1', enriched_item_id: 'en1', hypothesis_id: 'h1' }),
          ev({
            id: 'e2',
            enriched_item_id: 'en2',
            hypothesis_id: 'h1',
            independence_key: 'b.example',
            quote_hash: 'qh2',
          }),
          ev({
            id: 'e3',
            enriched_item_id: 'en3',
            hypothesis_id: 'h1',
            polarity: 'CONTRADICT',
            independence_key: 'c.example',
            quote_hash: 'qh3',
          }),
          ev({
            id: 'e4',
            enriched_item_id: 'en4',
            hypothesis_id: 'h1',
            independence_key: 'd.example',
            quote_hash: 'qh1',
          }),
        ]),
      },
      enrichedItem: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'en1', processed_item_id: 'pr1' },
          { id: 'en2', processed_item_id: 'pr2' },
          { id: 'en3', processed_item_id: 'pr3' },
          { id: 'en4', processed_item_id: 'pr4' },
        ]),
      },
      processedItem: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'pr1', title: 'Doc 1', source_name: 'Source A', published_at: new Date('2026-01-01') },
          { id: 'pr2', title: 'Doc 2', source_name: 'Source B', published_at: new Date('2026-01-02') },
          { id: 'pr3', title: 'Doc 3', source_name: 'Source C', published_at: new Date('2026-01-03') },
          { id: 'pr4', title: 'Doc 4', source_name: 'Source D', published_at: new Date('2026-01-04') },
        ]),
      },
    };
    const service = new CrossDocumentService(
      prisma,
      { detectTrends: jest.fn() } as any,
      { getStoredSignals: jest.fn() } as any,
    );

    const graph: any = await service.getEvidenceGraph('p1');
    const types = graph.nodes.map((n: any) => n.type);
    expect(types).toContain('hypothesis');
    expect(types).toContain('document');
    expect(types).toContain('source');
    expect(types).toContain('evidence');
    const edgeTypes = graph.edges.map((e: any) => e.type);
    expect(edgeTypes).toContain('corroborates');
    expect(edgeTypes).toContain('contradicts');
    expect(edgeTypes).toContain('common_origin');
    expect(graph.summary.common_origins_count).toBeGreaterThanOrEqual(1);
    expect(graph.summary.contradictions_count).toBeGreaterThanOrEqual(1);
    expect(graph.methodological_note).toMatch(/Aucun lien n’est inventé/);
  });
});
