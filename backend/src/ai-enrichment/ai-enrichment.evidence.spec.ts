import { AiEnrichmentService } from './ai-enrichment.service';

function buildService(source: any) {
  const prisma: any = {
    evidence: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const llm: any = {};
  const registry: any = {
    resolveForUrl: jest.fn().mockResolvedValue(source),
    getQcvConfig: jest.fn(),
  };
  const projectContext: any = {};
  const service = new AiEnrichmentService(
    prisma,
    llm,
    registry,
    projectContext,
  );
  return { service, prisma, registry };
}

describe('AiEnrichmentService.saveEvidence — snapshot du registre', () => {
  const item = {
    id: 'item-1',
    content_clean:
      "Le décret n° 2026-42 fixe les nouvelles règles d'accès au marché. Les opérateurs disposent de six mois pour se conformer.",
    content_excerpt: '',
    article_url: 'https://legislation.tn/fr/decret-2026-42',
    source_url: null,
    source_name: 'Portail juridique',
  };

  it('enregistre la citation exacte avec la note et la version du registre', async () => {
    const { service, prisma } = buildService({
      domain: 'legislation.tn',
      grade: 'A',
      score: 0.9,
      registry_id: 'src-legislation',
      version: 4,
      category: 'OFFICIAL',
      is_official: true,
      justification: 'Portail officiel.',
      evaluated_at: new Date('2026-11-30'),
    });

    const result = await (service as any).saveEvidence(
      { id: 'e-1', project_id: 'p-1', hypothesis_id: 'h-1' },
      item,
      {
        relevance_score: 0.8,
        evidence: [
          {
            claim: 'Le décret fixe de nouvelles règles',
            quote: "fixe les nouvelles règles d'accès au marché",
            polarity: 'SUPPORT',
          },
        ],
      },
      2,
    );

    expect(result).toEqual({ accepted: 1, rejected: 0 });
    const rows = prisma.evidence.createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBeCloseTo(0.72);
    expect(rows[0]).toMatchObject({
      reliability: 0.9,
      reliability_grade: 'A',
      relevance: 0.8,
      source_registry_id: 'src-legislation',
      registry_version: 4,
      source_category: 'OFFICIAL',
      is_official: true,
      analysis_version: 2,
      polarity: 'SUPPORT',
      verified: true,
    });
    expect(rows[0].reliability_evaluated_at).toEqual(
      new Date('2026-11-30'),
    );
  });

  it('rejette une citation reformulée : elle n’est jamais enregistrée', async () => {
    const { service, prisma } = buildService({
      domain: 'leaders.com.tn',
      grade: 'C',
      score: 0.6,
      registry_id: 'src-leaders',
      version: 1,
      category: 'MEDIA',
      is_official: false,
      justification: 'Média.',
      evaluated_at: new Date(),
    });

    const result = await (service as any).saveEvidence(
      { id: 'e-2', project_id: 'p-1', hypothesis_id: 'h-1' },
      item,
      {
        relevance_score: 0.9,
        evidence: [
          {
            claim: 'Décret sur le marché',
            quote: 'le décret impose de nouvelles règles au marché',
            polarity: 'SUPPORT',
          },
        ],
      },
      1,
    );

    expect(result).toEqual({ accepted: 0, rejected: 1 });
    expect(prisma.evidence.createMany).not.toHaveBeenCalled();
  });
});
