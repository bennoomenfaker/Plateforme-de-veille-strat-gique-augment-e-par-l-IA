import { HealthController } from '../health.controller';

describe('CH-9 — healthchecks', () => {
  it('live ne dépend d’aucun service externe', () => {
    const c = new HealthController({} as any, {} as any);
    expect(c.live()).toMatchObject({ ok: true, status: 'live' });
  });

  it('ready vert quand base et stockage répondent', async () => {
    const prisma: any = { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
    const storage: any = { healthCheck: jest.fn().mockResolvedValue({ ok: true, provider: 'local' }) };
    const c = new HealthController(prisma, storage);
    const out: any = await c.ready();
    expect(out.ok).toBe(true);
    expect(out.checks).toMatchObject({ database: 'up', storage: 'up', storage_provider: 'local' });
  });

  it('ready dégradé (sans lever) quand la base est injoignable', async () => {
    const prisma: any = { $queryRaw: jest.fn().mockRejectedValue(new Error('down')) };
    const storage: any = { healthCheck: jest.fn().mockResolvedValue({ ok: true, provider: 'minio' }) };
    const c = new HealthController(prisma, storage);
    const out: any = await c.ready();
    expect(out.ok).toBe(false);
    expect(out.checks.database).toBe('down');
    expect(out.checks.storage).toBe('up');
  });
});
