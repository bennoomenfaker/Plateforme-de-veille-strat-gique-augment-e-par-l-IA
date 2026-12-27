import { AiEnrichmentService } from '../ai-enrichment.service';

/**
 * B2 — contrat d'intégration P9 dans `saveEnrichment` (unitaire, sans base).
 * Le pont est appelé APRÈS `Evidence.createMany`, strictement sur les preuves
 * relues par `(project_id, enriched_item_id, analysis_version)`, et ne bloque
 * jamais la persistance de l'analyse ni la QCV.
 */
function buildService(options: { taggingError?: Error } = {}) {
  const order: string[] = [];
  const prisma: any = {
    enrichedItem: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockImplementation(async () => {
        order.push('enrichedItem');
        return { id: 'e-1', project_id: 'p-1', hypothesis_id: 'h-1', analysis_version: 1 };
      }),
    },
    evidence: {
      createMany: jest.fn().mockImplementation(async () => {
        order.push('evidence');
        return { count: 1 };
      }),
      findMany: jest.fn().mockResolvedValue([{ id: 'ev-1' }]),
    },
  };
  const llm: any = { primaryModel: 'test-model' };
  const registry: any = {
    resolveForUrl: jest.fn().mockResolvedValue({
      domain: 'legislation.tn',
      grade: 'A',
      score: 0.9,
      registry_id: 'src-1',
      version: 1,
      category: 'OFFICIAL',
      is_official: true,
      justification: 'Officiel',
      evaluated_at: new Date('2026-11-30'),
    }),
    getQcvConfig: jest.fn(),
  };
  const projectContext: any = {};
  const bridge: any = {
    tagPersistedEvidence: jest.fn().mockImplementation(async () => {
      order.push('p9');
      if (options.taggingError) throw options.taggingError;
      return { evidences: 1, proposed: 2, applied: 2, skipped: 0, rejected: 0, failed: 0 };
    }),
  };
  const service = new AiEnrichmentService(
    prisma,
    llm,
    registry,
    projectContext,
    undefined,
    bridge,
  );
  const parsed: any = {
    answer: 'Réponse',
    summary: 'Résumé',
    entities: [],
    topics: [],
    sentiment: 'NEUTRAL',
    relevance_score: 0.8,
    hypothesis_impact: 0.1,
    confidence_score: 0.9,
    evidence: [
      {
        claim: 'Nouvelle règle',
        quote: 'fixe les nouvelles règles',
        polarity: 'SUPPORT',
      },
    ],
  };
  const item = {
    id: 'item-1',
    content_clean: "Le décret fixe les nouvelles règles d'accès au marché.",
    article_url: 'https://legislation.tn/fr/decret',
    source_url: null,
    source_name: 'Portail juridique',
  };
  return { service, prisma, bridge, order, parsed, item };
}

describe('B2 — AiEnrichmentService → pont P9 (unitaire)', () => {
  it('appelle le pont après la persistance des preuves, sur le bon périmètre', async () => {
    const { service, prisma, bridge, order, parsed, item } = buildService();

    await (service as any).saveEnrichment({
      item,
      parsed,
      projectId: 'p-1',
      planId: 'plan-1',
      hypothesisId: 'h-1',
    });

    expect(order).toEqual(['enrichedItem', 'evidence', 'p9']);
    expect(prisma.evidence.findMany).toHaveBeenCalledWith({
      where: {
        project_id: 'p-1',
        enriched_item_id: 'e-1',
        analysis_version: 1,
      },
      select: { id: true },
    });
    expect(bridge.tagPersistedEvidence).toHaveBeenCalledWith('p-1', ['ev-1']);
  });

  it('une erreur du pont P9 ne fait pas échouer l’enregistrement de l’analyse', async () => {
    const { service, order, parsed, item } = buildService({
      taggingError: new Error('échec tagging'),
    });

    const saved = await (service as any).saveEnrichment({
      item,
      parsed,
      projectId: 'p-1',
      planId: 'plan-1',
      hypothesisId: 'h-1',
    });

    expect(saved.id).toBe('e-1');
    expect(order).toEqual(['enrichedItem', 'evidence', 'p9']);
  });

  it('ne déclenche aucun tagging sans hypothèse (aucune Evidence)', async () => {
    const { service, bridge, parsed, item } = buildService();
    await (service as any).saveEnrichment({
      item,
      parsed,
      projectId: 'p-1',
      planId: 'plan-1',
      hypothesisId: null,
    });
    expect(bridge.tagPersistedEvidence).not.toHaveBeenCalled();
  });
});
