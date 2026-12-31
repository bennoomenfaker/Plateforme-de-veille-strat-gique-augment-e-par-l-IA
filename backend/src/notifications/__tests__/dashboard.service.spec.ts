import { DashboardService } from '../dashboard.service';

function makeService() {
  const prisma: any = {
    alert: {
      groupBy: jest.fn().mockImplementation(({ by }: any) => {
        if (by.includes('severity')) return Promise.resolve([{ severity: 'HIGH', _count: { _all: 2 } }, { severity: 'CRITICAL', _count: { _all: 1 } }]);
        if (by.includes('status')) return Promise.resolve([{ status: 'DETECTED', _count: { _all: 3 } }, { status: 'IN_PROGRESS', _count: { _all: 1 } }]);
        return Promise.resolve([{ alert_type: 'WEAK_SIGNAL', _count: { _all: 4 } }]);
      }),
      count: jest.fn().mockImplementation(({ where }: any) => {
        if (where.isRead === false) return Promise.resolve(5);
        if (where.status === 'PENDING_REVIEW') return Promise.resolve(2);
        return Promise.resolve(0);
      }),
    },
    risk: {
      groupBy: jest.fn().mockResolvedValue([{ validation_status: 'PROPOSED', _count: { _all: 3 } }]),
      count: jest.fn().mockResolvedValue(1),
    },
    insight: {
      groupBy: jest.fn().mockResolvedValue([{ status: 'VALIDATED', _count: { _all: 2 } }]),
    },
    notification: { count: jest.fn().mockResolvedValue(7) },
    deliveryHistory: { count: jest.fn().mockResolvedValue(1) },
    userNotificationPreference: { findUnique: jest.fn().mockResolvedValue(null) },
    weakSignal: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    trendPoint: { count: jest.fn().mockResolvedValue(0) },
    documentQualificationReview: { count: jest.fn().mockResolvedValue(0) },
    processedItem: { count: jest.fn().mockResolvedValue(0) },
    documentQualification: { groupBy: jest.fn().mockResolvedValue([]) },
    evidence: { count: jest.fn().mockResolvedValue(0) },
    craapEvaluation: { aggregate: jest.fn().mockResolvedValue({ _avg: {}, _count: { _all: 0 } }) },
    actionItem: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    recommendation: { groupBy: jest.fn().mockResolvedValue([]) },
    strategicReport: { count: jest.fn().mockResolvedValue(0) },
  };
  return { service: new DashboardService(prisma), prisma };
}

describe('DashboardService — Phase 4 Lot 6', () => {
  it('dérive le rôle depuis les permissions existantes', () => {
    const { service } = makeService();
    expect(service.deriveRole({ orgRole: null, projectOwnerId: 'u1', userId: 'u1' })).toBe('RESPONSABLE_VEILLE');
    expect(service.deriveRole({ orgRole: 'PROPRIETAIRE', userId: 'u2' })).toBe('DIRECTION');
    expect(service.deriveRole({ orgRole: 'MANAGER', userId: 'u2' })).toBe('RESPONSABLE_VEILLE');
    expect(service.deriveRole({ orgRole: 'EQUIPE_VEILLE', userId: 'u2' })).toBe('ANALYSTE');
    expect(service.deriveRole({ orgRole: 'LECTEUR', userId: 'u2' })).toBe('LECTEUR');
    expect(service.deriveRole({ orgRole: null, userId: 'u2' })).toBe('LECTEUR');
  });

  it('agrège les alertes/risques/insights réels par groupBy SQL', async () => {
    const { service, prisma } = makeService();
    const dash: any = await service.getProjectDashboard('p1', 'ANALYSTE');
    expect(dash.alerts.bySeverity).toEqual({ HIGH: 2, CRITICAL: 1 });
    expect(dash.alerts.byStatus).toEqual({ DETECTED: 3, IN_PROGRESS: 1 });
    expect(dash.alerts.unread).toBe(5);
    expect(dash.alerts.pendingValidation).toBe(2);
    expect(dash.risks.critical).toBe(1);
    expect(dash.insights.byStatus).toEqual({ VALIDATED: 2 });
    // L'analyste voit sa charge, pas la section priorité direction.
    expect(dash.workload).toEqual({ detected: 3, inProgress: 1, acknowledged: 0 });
    expect(dash.priority).toBeUndefined();
    expect(prisma.alert.groupBy).toHaveBeenCalled();
  });

  it('expose la priorité pour la direction et le responsable', async () => {
    const { service } = makeService();
    const dash: any = await service.getProjectDashboard('p1', 'DIRECTION');
    expect(dash.priority).toEqual({
      criticalRisks: 1,
      highAlerts: 2,
      pendingValidation: 2,
      failedDeliveries: 1,
      validatedRisks: 0,
      totalRisks: 3,
      actionsInProgress: 0,
      overdueActions: 0,
    });
  });

  it('vue utilisateur : compteurs réels et préférences non configurées explicites', async () => {
    const { service } = makeService();
    const me: any = await service.getUserOverview('u1');
    expect(me.alerts.unread).toBe(5);
    expect(me.preferencesConfigured).toBe(false);
  });
});
