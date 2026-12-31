import { BadRequestException } from '@nestjs/common';
import { CraapController } from '../craap.controller';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const EVAL_ID = '44444444-4444-4444-8444-444444444444';
const USER_ID = '55555555-5555-4555-8555-555555555555';

describe('CraapController (API REST)', () => {
  let craap: any;
  let signals: any;
  let controller: CraapController;
  const req = { user: { userId: USER_ID } };

  beforeEach(() => {
    craap = {
      listEvaluations: jest.fn().mockResolvedValue([]),
      listProjectEvaluations: jest.fn().mockResolvedValue({
        data: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
        counts: { NO_REVIEWS: 0, VALIDATED: 0, REJECTED: 0, CORRECTED: 0 },
        project_name: 'Projet test',
        monitoring_type: 'STRATEGIC',
      }),
      getLatestEvaluation: jest.fn().mockResolvedValue({ id: EVAL_ID }),
      getEffectiveEvaluation: jest.fn().mockResolvedValue({ state: 'NO_REVIEWS' }),
      getEvaluation: jest.fn().mockResolvedValue({ id: EVAL_ID }),
      listReviews: jest.fn().mockResolvedValue([]),
      createEvaluation: jest.fn().mockResolvedValue({ created: true }),
      createReview: jest.fn().mockResolvedValue({ created: true }),
      assertProjectReadAccess: jest.fn().mockResolvedValue(undefined),
    };
    signals = { computeSignals: jest.fn().mockResolvedValue({ qualificationId: null }) };
    controller = new CraapController(craap, signals, { evaluateAfterQualification: jest.fn() } as any, {} as any);
  });

  it('listEvaluations délègue au service avec l’acteur du JWT', async () => {
    await controller.listEvaluations(PROJECT_ID, ITEM_ID, req);
    expect(craap.listEvaluations).toHaveBeenCalledWith(PROJECT_ID, ITEM_ID, USER_ID);
  });

  it('listProjectEvaluations transmet page, limite et filtres au service', async () => {
    await controller.listProjectEvaluations(
      PROJECT_ID,
      req,
      '2',
      '10',
      'VALIDATED',
      'TECHNOLOGICAL',
    );
    expect(craap.listProjectEvaluations).toHaveBeenCalledWith(
      PROJECT_ID,
      USER_ID,
      {
        page: 2,
        limit: 10,
        state: 'VALIDATED',
        monitoringType: 'TECHNOLOGICAL',
      },
    );
  });

  it('listProjectEvaluations passe des filtres absents en undefined', async () => {
    await controller.listProjectEvaluations(PROJECT_ID, req);
    expect(craap.listProjectEvaluations).toHaveBeenCalledWith(
      PROJECT_ID,
      USER_ID,
      {
        page: 1,
        limit: 20,
        state: undefined,
        monitoringType: undefined,
      },
    );
  });

  it('listProjectEvaluations refuse un état ou un type de veille inconnu', async () => {
    await expect(
      controller.listProjectEvaluations(PROJECT_ID, req, '1', '20', 'BOGUS'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.listProjectEvaluations(
        PROJECT_ID,
        req,
        '1',
        '20',
        undefined,
        'BOGUS',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(craap.listProjectEvaluations).not.toHaveBeenCalled();
  });

  it('listProjectEvaluations refuse un projectId non UUID', async () => {
    await expect(
      controller.listProjectEvaluations('pas-un-uuid', req),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('getSignals vérifie l’accès lecture avant de calculer', async () => {
    await controller.getSignals(PROJECT_ID, ITEM_ID, req);
    expect(craap.assertProjectReadAccess).toHaveBeenCalledWith(PROJECT_ID, USER_ID);
    expect(signals.computeSignals).toHaveBeenCalledWith(PROJECT_ID, ITEM_ID);
  });

  it('createEvaluation force le périmètre de la route et ignore un userId client', async () => {
    await controller.createEvaluation(
      PROJECT_ID,
      ITEM_ID,
      { rulesetVersion: 'v1', userId: 'evil' },
      req,
    );
    const [payload, actor] = craap.createEvaluation.mock.calls[0];
    expect(payload.projectId).toBe(PROJECT_ID);
    expect(payload.processedItemId).toBe(ITEM_ID);
    expect(actor).toBe(USER_ID);
    // L'identité cliente reste dans le payload : le service la refuse.
    expect(payload.userId).toBe('evil');
  });

  it('createEvaluation refuse un projectId de payload incohérent', async () => {
    await expect(
      controller.createEvaluation(
        PROJECT_ID,
        ITEM_ID,
        { projectId: '99999999-9999-4999-8999-999999999999' },
        req,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(craap.createEvaluation).not.toHaveBeenCalled();
  });

  it('createReview force craapEvaluationId de la route', async () => {
    await controller.createReview(
      PROJECT_ID,
      EVAL_ID,
      { action: 'VALIDATED', idempotencyKey: 'idem-key-0001' },
      req,
    );
    const [payload, actor] = craap.createReview.mock.calls[0];
    expect(payload.projectId).toBe(PROJECT_ID);
    expect(payload.craapEvaluationId).toBe(EVAL_ID);
    expect(actor).toBe(USER_ID);
  });

  it('refuse des identifiants non UUID', async () => {
    await expect(controller.getEvaluation('p1', EVAL_ID, req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.listReviews(PROJECT_ID, 'not-a-uuid', req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('aucune route de mise à jour ou suppression', () => {
    const proto = CraapController.prototype as any;
    const methods = Object.getOwnPropertyNames(proto);
    for (const forbidden of ['update', 'delete', 'patch', 'remove']) {
      expect(methods.some((name) => name.toLowerCase().includes(forbidden))).toBe(false);
    }
  });
});
