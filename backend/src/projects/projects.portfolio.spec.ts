import { ProjectsService } from './projects.service';

describe('Portefeuille de projets', () => {
  it('ne compte que les projets accessibles à l’utilisateur', async () => {
    const empty = { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) };
    const prisma = {
      membreOrganisation: { findMany: jest.fn().mockResolvedValue([{ organisation_id: 'org-1' }]) },
      project: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', nom: 'A', description: null, created_at: new Date() }]) },
      rawItem: empty, processedItem: empty, enrichedItem: empty, weakSignal: empty, risk: empty, recommendation: empty,
    };
    const result = await new ProjectsService(prisma as any, {} as any).getPortfolio('u1');

    expect(prisma.project.findMany.mock.calls[0][0].where.OR).toEqual([
      { owner_user_id: 'u1', organisation_id: null },
      { organisation_id: { in: ['org-1'] } },
    ]);
    expect(empty.findMany.mock.calls[0][0].where.project_id).toEqual({ in: ['p1'] });
    expect(result.totals.projects).toBe(1);
    expect(result.projects[0].stage).toBe(1);
  });
});
