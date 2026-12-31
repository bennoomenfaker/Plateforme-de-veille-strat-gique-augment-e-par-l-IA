import { InsightEngineController } from '../insight-engine.controller';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const INSIGHT_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '55555555-5555-4555-8555-555555555555';

describe('InsightEngineController — routes stratégiques', () => {
  let strategic: any;
  let controller: InsightEngineController;
  const req = { user: { userId: USER_ID } };

  beforeEach(() => {
    strategic = {
      generateForProject: jest.fn().mockResolvedValue({ created: 1 }),
      listStrategic: jest.fn().mockResolvedValue({ data: [], total: 0 }),
      getStrategicStats: jest.fn().mockResolvedValue({ total: 4, by_category: {}, by_status: {} }),
      getStrategicDetail: jest.fn().mockResolvedValue({ insight: {}, evidence: [] }),
      updateStatus: jest.fn().mockResolvedValue({ id: INSIGHT_ID, status: 'VALIDATED' }),
    };
    controller = new InsightEngineController(
      {} as any,
      strategic,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { evaluateStrategicAlerts: jest.fn() } as any,
      {} as any,
      {} as any,
    );
  });

  it('generateStrategic transmet le projet et l’acteur JWT', async () => {
    await controller.generateStrategic(PROJECT_ID, req);
    expect(strategic.generateForProject).toHaveBeenCalledWith(PROJECT_ID, USER_ID);
  });

  it('getStrategicInsights transmet filtres et pagination', async () => {
    await controller.getStrategicInsights(PROJECT_ID, req, 'THREAT', 'PROPOSED', '2', '10');
    expect(strategic.listStrategic).toHaveBeenCalledWith(PROJECT_ID, USER_ID, {
      category: 'THREAT', status: 'PROPOSED', page: 2, limit: 10,
    });
  });

  it('getStrategicSummary (alias bundle) transmet le projet et l’acteur JWT à getStrategicStats', async () => {
    await controller.getStrategicSummary(PROJECT_ID, req);
    expect(strategic.getStrategicStats).toHaveBeenCalledWith(PROJECT_ID, USER_ID);
  });

  it('getStrategicInsight transmet le projet, l’identifiant et l’acteur', async () => {
    await controller.getStrategicInsight(PROJECT_ID, INSIGHT_ID, req);
    expect(strategic.getStrategicDetail).toHaveBeenCalledWith(PROJECT_ID, INSIGHT_ID, USER_ID);
  });

  it('updateStrategicStatus transmet statut, note et acteur JWT', async () => {
    await controller.updateStrategicStatus(
      PROJECT_ID,
      INSIGHT_ID,
      { status: 'VALIDATED', note: 'Confirmé par 2 sources' },
      req,
    );
    expect(strategic.updateStatus).toHaveBeenCalledWith(
      PROJECT_ID,
      INSIGHT_ID,
      USER_ID,
      'VALIDATED',
      'Confirmé par 2 sources',
    );
  });
});
