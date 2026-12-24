import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { StrategicInsightService } from '../strategic-insight.service';

describe('StrategicInsightService.updateStatus — validation humaine', () => {
  function makeHarness(overrides: { insight?: any; denyWrite?: boolean } = {}) {
    const prisma: any = {
      insight: {
        findFirst: jest.fn().mockResolvedValue(
          overrides.insight !== undefined
            ? overrides.insight
            : { id: 'ins-1', status: 'PROPOSED', metadata: { statement: 'Opportunité X' } },
        ),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'ins-1', ...data })),
      },
    };
    const orgAccess: any = {
      assertProjectWrite: overrides.denyWrite
        ? jest.fn().mockRejectedValue(new ForbiddenException('Accès refusé'))
        : jest.fn().mockResolvedValue({}),
    };
    return { service: new StrategicInsightService(prisma, orgAccess), prisma, orgAccess };
  }

  it('valide un insight et conserve la trace dans review_history', async () => {
    const { service, prisma, orgAccess } = makeHarness();
    const res = await service.updateStatus('p-1', 'ins-1', 'user-1', 'VALIDATED', 'Preuves croisées OK');
    expect(orgAccess.assertProjectWrite).toHaveBeenCalledWith('p-1', 'user-1');
    expect(res.status).toBe('VALIDATED');
    expect((res.metadata as any).review_history).toHaveLength(1);
    expect((res.metadata as any).last_review).toMatchObject({
      from: 'PROPOSED',
      to: 'VALIDATED',
      by: 'user-1',
      note: 'Preuves croisées OK',
    });
    expect(prisma.insight.update).toHaveBeenCalledTimes(1);
  });

  it('refuse un rejet sans justification', async () => {
    const { service } = makeHarness();
    await expect(service.updateStatus('p-1', 'ins-1', 'user-1', 'REJECTED', '   ')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('accepte un rejet motivé et cumule l’historique', async () => {
    const { service } = makeHarness({
      insight: {
        id: 'ins-1',
        status: 'VALIDATED',
        metadata: { review_history: [{ from: 'PROPOSED', to: 'VALIDATED', by: 'u0', at: '2026-12-01T00:00:00Z', note: null }] },
      },
    });
    const res = await service.updateStatus('p-1', 'ins-1', 'user-2', 'REJECTED', 'Source démentie');
    expect((res.metadata as any).review_history).toHaveLength(2);
    expect(res.status).toBe('REJECTED');
  });

  it('rejette un statut inconnu, un accès interdit ou un insight hors projet', async () => {
    await expect(makeHarness().service.updateStatus('p-1', 'ins-1', 'u', 'ARCHIVED')).rejects.toThrow(
      BadRequestException,
    );
    await expect(makeHarness({ denyWrite: true }).service.updateStatus('p-1', 'ins-1', 'u', 'VALIDATED')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(makeHarness({ insight: null }).service.updateStatus('p-1', 'ins-other', 'u', 'VALIDATED')).rejects.toThrow(
      NotFoundException,
    );
  });
});
