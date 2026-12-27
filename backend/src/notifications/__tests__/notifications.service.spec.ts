import { NotificationsService } from '../notifications.service';

function makeService(pref: any = null, notifications: any[] = []) {
  const created: any[] = [...notifications];
  const prisma: any = {
    userNotificationPreference: {
      findUnique: jest.fn().mockResolvedValue(pref),
      upsert: jest.fn().mockImplementation(({ create, update }: any) =>
        Promise.resolve({ ...create, ...update, id: 'pref-1' }),
      ),
    },
    notification: {
      create: jest.fn().mockImplementation(({ data }: any) => {
        const row = { id: `n-${created.length + 1}`, isRead: false, ...data };
        created.push(row);
        return Promise.resolve(row);
      }),
      findMany: jest.fn().mockResolvedValue(created),
      count: jest.fn().mockImplementation(({ where }: any) =>
        Promise.resolve(created.filter((n) => n.userId === where.userId && (!where.isRead || n.isRead === where.isRead)).length),
      ),
      updateMany: jest.fn().mockImplementation(({ where, data }: any) => {
        let count = 0;
        for (const n of created) {
          if (n.id === where.id && n.userId === where.userId) {
            Object.assign(n, data);
            count++;
          }
        }
        return Promise.resolve({ count });
      }),
    },
  };
  return { service: new NotificationsService(prisma), prisma, created };
}

describe('NotificationsService — Phase 4 Lot 3', () => {
  it('retourne des préférences par défaut explicites quand aucune ligne n’existe', async () => {
    const { service } = makeService(null);
    const pref: any = await service.getPreferences('u1');
    expect(pref.isDefault).toBe(true);
    expect(pref.inAppEnabled).toBe(true);
    expect(pref.minSeverity).toBe('INFO');
  });

  it('crée une notification quand les préférences l’autorisent', async () => {
    const { service, created } = makeService(null);
    const n: any = await service.notifyUser({
      userId: 'u1',
      projectId: 'p1',
      title: 'Alerte test',
      type: 'WEAK_SIGNAL',
      severity: 'HIGH',
    });
    expect(n).toMatchObject({ userId: 'u1', title: 'Alerte test', severity: 'HIGH' });
    expect(created).toHaveLength(1);
  });

  it('ne notifie pas si inApp est désactivé', async () => {
    const { service, created } = makeService({ inAppEnabled: false, minSeverity: 'INFO' });
    const n = await service.notifyUser({ userId: 'u1', title: 'x', severity: 'CRITICAL' });
    expect(n).toBeNull();
    expect(created).toHaveLength(0);
  });

  it('respecte la sévérité minimale et les projets suivis', async () => {
    const { service } = makeService({ inAppEnabled: true, minSeverity: 'HIGH', projectIds: ['p1'] });
    expect(await service.notifyUser({ userId: 'u1', title: 'low', severity: 'LOW', projectId: 'p1' })).toBeNull();
    expect(await service.notifyUser({ userId: 'u1', title: 'autre projet', severity: 'CRITICAL', projectId: 'p2' })).toBeNull();
    expect(await service.notifyUser({ userId: 'u1', title: 'ok', severity: 'HIGH', projectId: 'p1' })).not.toBeNull();
  });

  it('marque comme lue uniquement la notification du propriétaire', async () => {
    const { service } = makeService(null, [{ id: 'n1', userId: 'u1', isRead: false }]);
    expect(await service.markRead('n1', 'u1')).toEqual({ updated: 1 });
    expect(await service.markRead('n1', 'u2')).toEqual({ updated: 0 });
  });

  it('valide les préférences (sévérité et fréquence)', async () => {
    const { service } = makeService(null);
    await expect(service.updatePreferences('u1', { minSeverity: 'BOGUS' })).rejects.toThrow(/minSeverity/);
    await expect(service.updatePreferences('u1', { frequency: 'HOURLY' })).rejects.toThrow(/frequency/);
    const ok: any = await service.updatePreferences('u1', { minSeverity: 'HIGH', frequency: 'DAILY' });
    expect(ok.minSeverity).toBe('HIGH');
  });
});
