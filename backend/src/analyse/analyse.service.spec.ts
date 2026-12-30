import { AnalyseService } from './analyse.service';

function makePrisma(overrides: Record<string, any> = {}) {
  return {
    rawItem: {
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
      ...overrides.rawItem,
    },
    processedItem: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.processedItem,
    },
    enrichedItem: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.enrichedItem,
    },
    hypothesisEvaluation: {
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.hypothesisEvaluation,
    },
    project: {
      findUnique: jest.fn().mockResolvedValue({ objectives: [], perimeters: [] }),
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.project,
    },
    membreOrganisation: {
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.membreOrganisation,
    },
    evidence: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.evidence,
    },
    weakSignal: {
      count: jest.fn().mockResolvedValue(0),
      ...overrides.weakSignal,
    },
    insight: {
      groupBy: jest.fn().mockResolvedValue([]),
      ...overrides.insight,
    },
    risk: {
      groupBy: jest.fn().mockResolvedValue([]),
      ...overrides.risk,
    },
    recommendation: {
      groupBy: jest.fn().mockResolvedValue([]),
      ...overrides.recommendation,
    },
    actionItem: {
      groupBy: jest.fn().mockResolvedValue([]),
      ...overrides.actionItem,
    },
    documentQualification: {
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.documentQualification,
    },
  };
}

describe('AnalyseService — correctifs isolation & indicateurs', () => {
  it('analyseProject filtre enrichedItem par project_id (aucune fuite inter-projets)', async () => {
    const prisma = makePrisma({
      enrichedItem: {
        findMany: jest.fn().mockResolvedValue([{ processed_item_id: 'pi-1' }]),
      },
      processedItem: {
        count: jest.fn().mockResolvedValue(2),
      },
    });
    const service = new AnalyseService(prisma as any);

    const res = await service.analyseProject('proj-A');
    expect(prisma.enrichedItem.findMany).toHaveBeenCalledWith({
      where: { project_id: 'proj-A' },
      select: { processed_item_id: true },
    });
    expect(prisma.processedItem.count).toHaveBeenCalledWith({
      where: {
        project_id: 'proj-A',
        processing_status: 'DONE',
        id: { notIn: ['pi-1'] },
      },
    });
    expect(res.pending_enrichment).toBe(2);
  });

  it('getStats renvoie avg_relevance = null sans score, et inclut relevance_score = 0', async () => {
    const prismaEmpty = makePrisma({
      enrichedItem: { findMany: jest.fn().mockResolvedValue([]) },
    });
    const emptyStats = await new AnalyseService(prismaEmpty as any).getStats('p1');
    expect(emptyStats.avg_relevance).toBeNull();

    const prismaMixed = makePrisma({
      enrichedItem: {
        findMany: jest.fn().mockResolvedValue([
          { sentiment: 'POSITIF', hypothesis_impact: 'SUPPORTED', relevance_score: 0 },
          { sentiment: 'NEUTRE', hypothesis_impact: null, relevance_score: 0.8 },
          { sentiment: 'NEGATIF', hypothesis_impact: 'CONTRADICTED', relevance_score: null },
        ]),
      },
    });
    const mixedStats = await new AnalyseService(prismaMixed as any).getStats('p1');
    expect(mixedStats.avg_relevance).toBe(0.4);
  });

  it('getProjectDashboard agrège timeline par jour calendaire et renvoie null sans relevance', async () => {
    const prisma = makePrisma({
      rawItem: {
        count: jest.fn().mockResolvedValue(3),
        groupBy: jest.fn().mockResolvedValue([
          { fetched_at: new Date('2026-12-20T08:00:00Z'), _count: { id: 1 } },
          { fetched_at: new Date('2026-12-20T15:30:00Z'), _count: { id: 2 } },
          { fetched_at: new Date('2026-12-21T09:00:00Z'), _count: { id: 4 } },
        ]),
      },
      enrichedItem: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
    });
    const dash = await new AnalyseService(prisma as any).getProjectDashboard('p1');
    expect(dash.overview.avg_relevance).toBeNull();
    expect(dash.timeline).toEqual([
      { date: '2026-12-20', count: 3 },
      { date: '2026-12-21', count: 4 },
    ]);
  });

  it('le nuage compte les documents distincts et conserve la distinction thème/entité', async () => {
    const prisma = makePrisma({
      enrichedItem: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'e1', processed_item_id: 'p1', enriched_at: new Date(), entities: ['Hydrogène', 'hydrogène', 'Hélium'], topics: [' Transition  énergétique '] },
          { id: 'e2', processed_item_id: 'p2', enriched_at: new Date(), entities: ['HYDROGÈNE'], topics: ['Transition énergétique'] },
        ]),
      },
      processedItem: { findMany: jest.fn().mockResolvedValue([]) },
    });
    const dashboard = await (new AnalyseService(prisma as any) as any).computeDashboardData(
      ['p1'], new Date(0), new Date(),
    );
    expect(dashboard.wordCloud).toEqual(expect.arrayContaining([
      { text: 'Hydrogène', type: 'ENTITY', value: 2 },
      { text: 'Transition énergétique', type: 'TOPIC', value: 2 },
      { text: 'Hélium', type: 'ENTITY', value: 1 },
    ]));
    expect(dashboard.wordCloud.filter((term: any) => term.text.toLocaleLowerCase() === 'hydrogène')).toHaveLength(1);
  });

  it('getUserDashboard dédoublonne les identifiants de projet', async () => {
    const prisma = makePrisma({
      project: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ id: 'p-1' }])
          .mockResolvedValueOnce([{ id: 'p-1' }, { id: 'p-2' }]),
      },
      membreOrganisation: {
        findMany: jest.fn().mockResolvedValue([{ organisation_id: 'org-1' }]),
      },
      enrichedItem: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    });
    await new AnalyseService(prisma as any).getUserDashboard('user-1', '30d');
    const call = prisma.enrichedItem.findMany.mock.calls[0][0];
    expect(call.where.project_id.in).toEqual(['p-1', 'p-2']);
  });
});
