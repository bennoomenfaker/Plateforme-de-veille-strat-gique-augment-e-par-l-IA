import { InsightEngineController } from '../insight-engine.controller';

describe('InsightEngineController — diffusion des signaux faibles', () => {
  const projectId = 'project-1';
  const userId = 'user-1';
  const signals = [{ name: 'Hydrogène', score: 0.62 }];

  function buildController() {
    const order: string[] = [];
    const weakSignal = {
      detectWeakSignals: jest.fn().mockImplementation(async () => {
        order.push('detect');
        return signals;
      }),
    };
    const alertes = {
      evaluateStrategicAlerts: jest.fn().mockImplementation(async () => {
        order.push('evaluate');
        return { created: 1, alerts: [{ id: 'alert-1' }] };
      }),
    };
    const orgAccess = {
      assertProjectWrite: jest.fn().mockResolvedValue({ canWrite: true }),
    };
    const controller = new InsightEngineController(
      {} as any,
      {} as any,
      {} as any,
      weakSignal as any,
      {} as any,
      {} as any,
      {} as any,
      orgAccess as any,
      alertes as any,
      {} as any,
      {} as any,
    );
    return { controller, weakSignal, alertes, orgAccess, order };
  }

  it('évalue les alertes après persistance et conserve la réponse des candidats', async () => {
    const { controller, weakSignal, alertes, orgAccess, order } =
      buildController();

    const result = await controller.detectWeakSignals(projectId, {
      user: { userId },
    });

    expect(orgAccess.assertProjectWrite).toHaveBeenCalledWith(
      projectId,
      userId,
    );
    expect(weakSignal.detectWeakSignals).toHaveBeenCalledWith(projectId);
    expect(alertes.evaluateStrategicAlerts).toHaveBeenCalledWith(
      projectId,
      userId,
    );
    expect(order).toEqual(['detect', 'evaluate']);
    expect(result).toBe(signals);
  });

  it('ne détecte ni ne diffuse si le contrôle d’écriture refuse l’accès', async () => {
    const { controller, weakSignal, alertes, orgAccess } = buildController();
    const denied = new Error('forbidden');
    orgAccess.assertProjectWrite.mockRejectedValue(denied);

    await expect(
      controller.detectWeakSignals(projectId, { user: { userId } }),
    ).rejects.toBe(denied);

    expect(weakSignal.detectWeakSignals).not.toHaveBeenCalled();
    expect(alertes.evaluateStrategicAlerts).not.toHaveBeenCalled();
  });
});
