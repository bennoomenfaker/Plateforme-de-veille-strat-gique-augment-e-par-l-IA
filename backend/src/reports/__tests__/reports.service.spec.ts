import { ReportsService, esc } from '../reports.service';

describe('ReportsService — decision brief & rapport exécutif', () => {
  const projectId = 'proj-1';

  function makePrisma() {
    return {
      project: {
        findUnique: jest.fn().mockResolvedValue({
          id: projectId,
          nom: 'Veille <Marché>',
          description: 'Analyse concurrentielle',
          problematique: 'Comment évolue le marché ?',
          monitoring_type: 'STRATEGIC',
          keywords: ['IA'],
          frequency: 'DAILY',
          start_date: new Date('2026-12-01T00:00:00Z'),
          objectives: [
            {
              id: 'obj-1',
              content: 'Identifier les opportunités',
              priority: 1,
              axes: [
                {
                  id: 'ax-1',
                  name: 'Réglementation',
                  description: null,
                  hypotheses: [
                    {
                      id: 'hyp-1',
                      content: 'La norme va durcir',
                      collection_plans: [{ id: 'plan-1', sources: [{ source_label: 'JO', source_type: 'RSS', source_url: 'https://example.com/rss' }] }],
                    },
                  ],
                },
              ],
            },
          ],
          perimeters: [{ id: 'p-1', name: 'Europe', type: 'GEOGRAPHIC', value: 'Europe' }],
          stakeholders: [{ id: 's-1', role: 'DECIDEUR', user: { id: 'u-1', nom: 'Alice', email: 'alice@example.com' } }],
          qualification_competitors: [{ id: 'c-1', name: 'Acme', type: 'DIRECT', website: 'https://acme.test' }],
          qualification_keywords: [{ group: 'REQUIRED' }, { group: 'CONTEXT' }, { group: 'EXCLUDED' }],
        }),
      },
      rawItem: { count: jest.fn().mockResolvedValue(20) },
      processedItem: {
        count: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(where.processing_status === 'SKIPPED' ? 4 : 16),
        ),
      },
      enrichedItem: {
        count: jest.fn().mockResolvedValue(10),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'enr-1',
            summary: 'Résumé important',
            answer: 'Réponse synthétique',
            sentiment: 'POSITIF',
            hypothesis_impact: 'SUPPORTED',
            relevance_score: 0.82,
          },
        ]),
      },
      hypothesisEvaluation: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'eval-1',
            hypothesis_id: 'hyp-1',
            status: 'CONTRADICTED',
            weighted_score: -0.4,
            status_reason: 'Preuves contraires',
            verified_evidence_count: 3,
            exploitable_evidence_count: 2,
            excluded_low_relevance_count: 1,
            independent_evidence_count: 2,
          },
        ]),
      },
      documentQualification: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'q-1', processed_item_id: 'pi-1', decision: 'KEEP', reviews: [] },
          { id: 'q-2', processed_item_id: 'pi-2', decision: 'REVIEW', reviews: [] },
          { id: 'q-3', processed_item_id: 'pi-3', decision: 'EXCLUDE', reviews: [] },
        ]),
      },
      craapEvaluation: {
        findMany: jest.fn().mockResolvedValue([
          {
            currency_status: 'ASSESSED',
            relevance_status: 'ASSESSED',
            authority_status: 'UNKNOWN',
            accuracy_status: 'UNKNOWN',
            purpose_status: 'ASSESSED',
          },
        ]),
      },
      insight: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'in-1',
            category: 'OPPORTUNITY',
            status: 'VALIDATED',
            title: 'Nouveau segment',
            description: 'Ouverture commerciale',
            evidence_count: 1,
            created_at: new Date('2026-12-20T10:00:00Z'),
            evidenceLinks: [
              {
                evidence: {
                  id: 'ev-1',
                  claim: 'Demande en hausse',
                  quote: 'La demande progresse de 25%',
                  polarity: 'SUPPORT',
                  source_url: 'https://example.com/article',
                },
              },
            ],
          },
          {
            id: 'in-2',
            category: 'THREAT',
            status: 'PROPOSED',
            title: 'Pression tarifaire',
            description: 'Concurrent aggressif',
            evidence_count: 1,
            created_at: new Date('2026-12-21T10:00:00Z'),
            evidenceLinks: [
              {
                evidence: {
                  id: 'ev-2',
                  claim: 'Baisse prix',
                  quote: 'Remise de 15%',
                  polarity: 'AGAINST',
                  source_url: 'javascript:alert(1)',
                },
              },
            ],
          },
        ]),
      },
      weakSignal: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ws-1',
            entity_name: 'Batterie solide',
            entity_type: 'TOPIC',
            score: 0.72,
            novelty_score: 0.9,
            growth_score: 0.8,
            cross_source_score: 0.6,
            frequency_score: 0.4,
            source_count: 3,
            mention_count: 4,
            explanation: 'Émergence rapide',
            first_seen_at: new Date('2026-12-10T00:00:00Z'),
            last_seen_at: new Date('2026-12-22T00:00:00Z'),
          },
        ]),
      },
      trendPoint: {
        findMany: jest.fn().mockResolvedValue([
          {
            entity_name: 'Batterie solide',
            entity_type: 'TOPIC',
            frequency: 4,
            source_count: 3,
            date: new Date('2026-12-22T00:00:00Z'),
          },
        ]),
      },
    };
  }

  it('construit un brief complet avec indicateurs séparés et recommandations déterministes', async () => {
    const service = new ReportsService(makePrisma() as any);
    const brief = await service.buildDecisionBrief(projectId);

    expect(brief.scoping.stakeholders).toHaveLength(1);
    expect(brief.scoping.competitors).toHaveLength(1);
    expect(brief.scoping.keyword_counts).toEqual({ required: 1, context: 1, excluded: 1 });
    expect(brief.pipeline.qualification_counts).toEqual({ KEEP: 1, REVIEW: 1, EXCLUDE: 1 });
    expect(brief.pipeline.pending_reviews).toBe(1);
    expect(brief.strategic.summary.by_category).toEqual({
      OPPORTUNITY: 1,
      THREAT: 1,
      RISK: 0,
      ADVANTAGE: 0,
    });
    expect(brief.weak_signals).toHaveLength(1);
    expect(brief.craap.dimensions.authority.unknown).toBe(1);
    expect(brief.recommendations.some((r) => r.category === 'REVIEW')).toBe(true);
    expect(brief.recommendations.some((r) => r.category === 'HYPOTHESIS')).toBe(true);
    expect(brief.recommendations.some((r) => r.category === 'THREAT')).toBe(true);
    expect(brief.recommendations.some((r) => r.category === 'SIGNAL')).toBe(true);
  });

  it('échappe le HTML etneutralise les liens javascript: dans le rapport généré', async () => {
    const service = new ReportsService(makePrisma() as any);
    const html = await service.generateProjectReport(projectId);

    expect(html).toContain(esc('Veille <Marché>'));
    expect(html).not.toContain('<Marché>');
    expect(html).not.toContain('javascript:alert(1)');
    expect(html).toContain('Batterie solide');
    expect(html).toContain('Nouveau segment');
    expect(html).toContain('Pression tarifaire');
  });
});
