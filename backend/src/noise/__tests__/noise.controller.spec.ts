import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { NoiseController } from '../noise.controller';
import { NoiseService } from '../noise.service';
import { OrgAccessService } from '../../common/org-access.service';

/**
 * T-6.2 — contrat du contrôleur `GET /projects/:projectId/noise-stats`.
 *
 * Ces tests ne touchent ni la base ni le réseau : ils vérifient le scoping
 * (contrôle d'accès projet avant toute lecture), la validation des paramètres
 * et la délégation au service.
 */
describe('T-6.2 — NoiseController', () => {
  const projectId = 'projet-t62';
  const userId = 'user-t62';

  function build() {
    const getStats = jest.fn().mockResolvedValue({ documents_seen: 0 });
    const assertProjectRead = jest.fn().mockResolvedValue(undefined);
    const controller = new NoiseController(
      { getStats } as unknown as NoiseService,
      { assertProjectRead } as unknown as OrgAccessService,
    );
    return { controller, getStats, assertProjectRead };
  }

  it('vérifie l’accès projet puis délègue la requête validée', async () => {
    const { controller, getStats, assertProjectRead } = build();

    const result = await controller.stats(
      projectId,
      { user: { userId } },
      { plan_id: 'lot-1', from: '2026-01-01', to: '2026-02-01' },
    );

    expect(assertProjectRead).toHaveBeenCalledWith(projectId, userId);
    expect(getStats).toHaveBeenCalledWith(projectId, {
      plan_id: 'lot-1',
      from: new Date('2026-01-01').toISOString(),
      to: new Date('2026-02-01').toISOString(),
    });
    expect(result).toEqual({ documents_seen: 0 });
  });

  it('refuse une période inversée sans interroger le service', async () => {
    const { controller, getStats, assertProjectRead } = build();

    await expect(
      controller.stats(
        projectId,
        { user: { userId } },
        { from: '2026-03-01', to: '2026-02-01' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(assertProjectRead).toHaveBeenCalledTimes(1);
    expect(getStats).not.toHaveBeenCalled();
  });

  it('refuse une date non ISO sans interroger le service', async () => {
    const { controller, getStats } = build();

    await expect(
      controller.stats(projectId, { user: { userId } }, { from: 'hier' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(getStats).not.toHaveBeenCalled();
  });

  it('propage le refus d’accès et ne lit aucune donnée', async () => {
    const { controller, getStats, assertProjectRead } = build();
    assertProjectRead.mockRejectedValueOnce(new ForbiddenException());

    await expect(
      controller.stats(projectId, { user: { userId } }, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(getStats).not.toHaveBeenCalled();
  });
});
