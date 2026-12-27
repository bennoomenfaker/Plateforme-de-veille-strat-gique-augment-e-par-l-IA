import { DigestService } from '../digest.service';

function makeService(opts: { prefs?: any[]; alertsByProject?: Record<string, any[]> } = {}) {
  const sent: any[] = [];
  const prisma: any = {
    userNotificationPreference: {
      findMany: jest.fn().mockResolvedValue(opts.prefs ?? []),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ email: 'u@example.test' }) },
    project: {
      findMany: jest.fn().mockResolvedValue([{ id: 'p1' }]),
      findUnique: jest.fn().mockResolvedValue({ nom: 'Projet Test' }),
    },
    alert: {
      findMany: jest.fn().mockImplementation(({ where }: any) =>
        Promise.resolve(opts.alertsByProject?.[where.projectId] ?? []),
      ),
    },
  };
  const notifications: any = { getPreferences: jest.fn(), shouldNotify: jest.fn() };
  const emailDispatch: any = {
    dispatchStrategicAlert: jest.fn().mockImplementation((input: any) => {
      sent.push(input);
      return Promise.resolve({ status: 'SENT_TO_PROVIDER' });
    }),
  };
  const service = new DigestService(prisma, notifications, emailDispatch);
  return { service, prisma, emailDispatch, sent };
}

describe('DigestService — Phase 4 Lot 5', () => {
  it('calcule les fenêtres quotidienne (1 j) et hebdomadaire (7 j)', () => {
    const { service } = makeService();
    const now = new Date('2026-12-27T07:00:00.000Z');
    expect(service.periodStart('DAILY', now).toISOString()).toBe('2026-12-26T07:00:00.000Z');
    expect(service.periodStart('WEEKLY', now).toISOString()).toBe('2026-12-20T07:00:00.000Z');
    expect(service.periodKey('DAILY', now)).toBe('2026-12-27');
  });

  it('n’envoie rien quand aucun utilisateur n’a activé le digest', async () => {
    const { service, emailDispatch } = makeService({ prefs: [] });
    const res = await service.sendDigests('DAILY');
    expect(res).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(emailDispatch.dispatchStrategicAlert).not.toHaveBeenCalled();
  });

  it('n’envoie pas de synthèse vide (aucune alerte sur la période)', async () => {
    const { service, emailDispatch } = makeService({
      prefs: [{ userId: 'u1', digestEnabled: true, frequency: 'DAILY', projectIds: ['p1'] }],
      alertsByProject: { p1: [] },
    });
    const res = await service.sendDigests('DAILY');
    expect(res.sent).toBe(0);
    expect(emailDispatch.dispatchStrategicAlert).not.toHaveBeenCalled();
  });

  it('envoie une synthèse réelle avec dedup_key par période', async () => {
    const alerts = [
      { id: 'a1', message: 'Signal faible X', title: null, severity: 'HIGH', alert_type: 'WEAK_SIGNAL', status: 'VALIDATED', createdAt: new Date() },
      { id: 'a2', message: 'Risque critique Y', title: null, severity: 'CRITICAL', alert_type: 'RISK_CRITICAL', status: 'DETECTED', createdAt: new Date() },
    ];
    const { service, sent } = makeService({
      prefs: [{ userId: 'u1', digestEnabled: true, frequency: 'DAILY', projectIds: ['p1'] }],
      alertsByProject: { p1: alerts },
    });
    const res = await service.sendDigests('DAILY', new Date('2026-12-27T07:00:00.000Z'));
    expect(res.sent).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].dedupKey).toBe('digest:DAILY:2026-12-27:p1:u1');
    expect(sent[0].summary).toContain('Signal faible X');
    expect(sent[0].alertType).toBe('DIGEST');
  });
});
