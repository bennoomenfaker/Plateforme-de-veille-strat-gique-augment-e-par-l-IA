import { dailySeries, progressOf, ProjectCounts } from './portfolio.rules';
import { ProjectsService } from './projects.service';

const none: ProjectCounts = { objectives: 0, raw: 0, unprocessed: 0, toReview: 0, enriched: 0, signalsToReview: 0, risks: 0, pendingRisks: 0, pendingRecommendations: 0 };

function fakePrisma(projects: object[], orgs: string[]) {
  const table = () => ({ groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) });
  return {
    membreOrganisation: { findMany: jest.fn().mockResolvedValue(orgs.map((organisation_id) => ({ organisation_id }))) },
    project: { findMany: jest.fn().mockResolvedValue(projects) },
    projectObjective: table(), rawItem: table(), processedItem: table(), enrichedItem: table(), documentQualification: table(),
    weakSignal: table(), risk: table(), recommendation: table(), actionItem: table(),
  };
}

describe('Portefeuille de projets', () => {
  it('ne lit que les projets accessibles, toutes organisations comprises', async () => {
    const prisma = fakePrisma([{ id: 'p1', nom: 'A', description: null, created_at: new Date() }], ['o1', 'o2']);
    await new ProjectsService(prisma as any, {} as any).getPortfolio('u1');
    expect(prisma.project.findMany.mock.calls[0][0].where.OR).toEqual([
      { owner_user_id: 'u1', organisation_id: null },
      { organisation_id: { in: ['o1', 'o2'] } },
    ]);
    expect(prisma.actionItem.findMany.mock.calls[0][0].where.project_id).toEqual({ in: ['p1'] });
  });

  it('agrège risques et recommandations séparément et tolère les données absentes', async () => {
    const prisma = fakePrisma([{ id: 'p1', nom: 'A', description: null, created_at: new Date() }], []);
    prisma.risk.groupBy.mockResolvedValue([{ project_id: 'p1', _count: { _all: 2 } }]);
    prisma.rawItem.findMany.mockResolvedValue([{ fetched_at: null, source_type: 'RSS', metadata: null }]);
    const result = await new ProjectsService(prisma as any, {} as any).getPortfolio('u1', 999);
    expect(result.days).toBe(30);
    expect(result.totals).toMatchObject({ pending_risks: 2, pending_recommendations: 0 });
    expect(result.channels).toEqual([]);
  });

  it('s’arrête à la première étape non terminée', () => {
    expect(progressOf('p', none).stage).toBe(1);
    expect(progressOf('p', { ...none, raw: 5, unprocessed: 2, risks: 1 })).toMatchObject({ stage: 3, next: { to: '/projects/p/cockpit' } });
    expect(progressOf('p', { ...none, raw: 5, enriched: 5, pendingRisks: 1 }).next.to).toBe('/projects/p/risks');
  });

  it('sépare la période courante de la précédente', () => {
    const now = new Date('2026-03-10T12:00:00Z');
    const series = dailySeries([new Date('2026-03-10T08:00:00Z'), new Date('2026-03-02T08:00:00Z'), null], 7, now);
    expect(series.current[6]).toBe(1);
    expect(series.previous.reduce((a, b) => a + b, 0)).toBe(1);
  });
});
