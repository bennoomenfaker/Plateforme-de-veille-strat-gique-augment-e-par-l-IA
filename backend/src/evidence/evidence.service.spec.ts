import { EvidenceService } from './evidence.service';

function buildService() {
  const prisma: any = {
    evidence: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    enrichedItem: { findMany: jest.fn().mockResolvedValue([]) },
    processedItem: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const sources: any = {
    getQcvConfig: jest
      .fn()
      .mockResolvedValue({ minRelevance: 0.5, minIndependent: 3 }),
  };
  return { service: new EvidenceService(prisma, sources), prisma, sources };
}

function row(overrides: Record<string, any> = {}) {
  return {
    id: 'ev-1',
    enriched_item_id: 'item-1',
    hypothesis_id: 'h-1',
    project_id: 'p-1',
    analysis_version: 2,
    claim: 'Un fait',
    quote: 'Le fait exact',
    polarity: 'SUPPORT',
    verified: true,
    weight: 0.72,
    relevance: 0.8,
    reliability: 0.9,
    reliability_grade: 'A',
    source_category: 'OFFICIAL',
    is_official: true,
    registry_version: 4,
    source_registry_id: 'src-1',
    reliability_evaluated_at: null,
    source_url: 'https://legislation.tn',
    independence_key: 'legislation.tn',
    created_at: new Date('2026-12-01'),
    ...overrides,
  };
}

describe('EvidenceService — visibilité des preuves (E2 / E6)', () => {
  it('distingue UNKNOWN d’une note C et marque une preuve non exploitable', async () => {
    const { service, prisma } = buildService();
    prisma.evidence.findMany.mockResolvedValue([
      row({
        id: 'ev-unknown',
        reliability_grade: 'UNKNOWN',
        reliability: 0.5,
        relevance: 0.2,
        weight: 0.1,
      }),
      row({ id: 'ev-c', reliability_grade: 'C', reliability: 0.6 }),
    ]);
    prisma.evidence.count.mockResolvedValue(2);

    const result = await service.list('p-1', { page: 1, limit: 20 });

    const unknown = result.data.find((e: any) => e.id === 'ev-unknown')!;
    const known = result.data.find((e: any) => e.id === 'ev-c')!;

    expect(unknown.reliability_grade).toBe('UNKNOWN');
    expect(unknown.reliability_unknown).toBe(true);
    expect(unknown.exploitable).toBe(false);

    expect(known.reliability_grade).toBe('C');
    expect(known.reliability_unknown).toBe(false);
    expect(known.exploitable).toBe(true);
    expect(result.min_relevance).toBe(0.5);
  });

  it('expose la localisation et la provenance sans migration', async () => {
    const { service, prisma } = buildService();
    prisma.evidence.findMany.mockResolvedValue([
      row({
        id: 'ev-loc',
        paragraph_index: 2,
        char_start: 120,
        char_end: 180,
        page_number: 4,
      }),
    ]);
    prisma.evidence.count.mockResolvedValue(1);
    prisma.enrichedItem.findMany.mockResolvedValue([
      {
        id: 'item-1',
        processed_item_id: 'proc-1',
        hypothesis_id: 'h-1',
        analysis_version: 2,
        enriched_at: new Date('2026-12-01'),
      },
    ]);
    prisma.processedItem.findMany.mockResolvedValue([
      {
        id: 'proc-1',
        title: 'Rapport officiel',
        source_name: 'Portail officiel',
        source_type: 'WEB',
        source_url: 'https://exemple.tn/source',
        article_url: 'https://exemple.tn/article',
        published_at: new Date('2026-11-01'),
      },
    ]);

    const result = await service.list('p-1', {});
    expect(result.data[0]).toMatchObject({
      paragraph_index: 2,
      char_start: 120,
      char_end: 180,
      page_number: 4,
      location: {
        paragraph_index: 2,
        char_start: 120,
        char_end: 180,
        page_number: 4,
      },
      document: {
        title: 'Rapport officiel',
        source_name: 'Portail officiel',
        source_type: 'WEB',
        source_url: 'https://exemple.tn/source',
        article_url: 'https://exemple.tn/article',
      },
    });
    expect(result.data[0].document.published_at).toEqual(
      new Date('2026-11-01'),
    );
  });

  it('sépare preuves vérifiées, exploitables et exclues pour pertinence', async () => {
    const { service, prisma } = buildService();
    prisma.evidence.findMany.mockResolvedValue([
      row({ id: 'ev-1', relevance: 0.8 }),
      row({ id: 'ev-2', relevance: 0.2, weight: 0.1 }),
      row({
        id: 'ev-3',
        verified: false,
        relevance: 0.9,
        reliability_grade: 'UNKNOWN',
        independence_key: 'inconnu.tn',
      }),
    ]);

    const summary = await service.summary('p-1');

    expect(summary.total).toBe(3);
    expect(summary.verified).toBe(2);
    expect(summary.exploitable).toBe(1);
    expect(summary.excluded_low_relevance).toBe(1);
    expect(summary.unknown_reliability).toBe(1);
    expect(summary.evaluated_reliability).toBe(2);
    expect(summary.independent_sources).toBe(1);
    expect(summary.independent_sources_total).toBe(2);
    expect(summary.by_grade.UNKNOWN).toBe(1);
    expect(summary.by_grade.A).toBe(2);
  });
});
