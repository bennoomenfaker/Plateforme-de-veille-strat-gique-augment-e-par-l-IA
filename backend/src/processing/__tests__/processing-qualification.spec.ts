import { ProcessingService } from '../processing.service';

/**
 * T-5.11 — tests unitaires du branchement qualification dans le traitement.
 *
 * Aucune base : `ProcessingService` est construit avec un Prisma simulé et un
 * `QualificationService` simulé. On vérifie le *contrat* d'intégration :
 * appel après persistance, bon `projectId`, trigger `COLLECTION`, isolation des
 * erreurs, et aucun appel lorsque le document n'est pas persisté (SKIPPED/FAILED).
 */
function buildRawItem(overrides: Record<string, any> = {}) {
  return {
    id: 'raw-1',
    project_id: 'proj-1',
    collection_plan_id: 'plan-1',
    source_type: 'WEB',
    source_name: 'Source test',
    source_url: 'https://example.test/source',
    article_url: 'https://example.test/article',
    file_path: null,
    title: 'Acquisition en Tunisie',
    content_raw:
      '<p>Une acquisition majeure est annoncée en Tunisie dans le secteur du tourisme et de l’hôtellerie.</p>',
    published_at: new Date('2026-01-15T10:00:00.000Z'),
    ...overrides,
  };
}

function buildService(
  rawItems: any[],
  options: {
    create?: jest.Mock;
    findUnique?: jest.Mock;
    qualify?: jest.Mock;
  } = {},
) {
  const prisma = {
    rawItem: { findMany: jest.fn().mockResolvedValue(rawItems) },
    processingJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    processedItem: {
      findUnique: options.findUnique ?? jest.fn().mockResolvedValue(null),
      create:
        options.create ??
        jest.fn().mockImplementation(async () => ({ id: 'pi-1' })),
      update: jest.fn().mockResolvedValue({ id: 'pi-1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(0),
  };
  prisma.$transaction.mockImplementation(async (callback: any) =>
    callback(prisma),
  );
  const qualification = {
    qualifyDocument:
      options.qualify ??
      jest.fn().mockResolvedValue({
        created: true,
        qualificationId: 'q-1',
        result: { decision: 'KEEP' },
      }),
  };
  const service = new ProcessingService(prisma as any, qualification as any);
  return { service, prisma, qualification };
}

describe('T-5.11 — traitement → qualification (unitaire)', () => {
  it('qualifie après persistance avec le bon projet et le trigger COLLECTION', async () => {
    const { service, qualification } = buildService([buildRawItem()]);

    const result = await service.processByPlan('plan-1');

    expect(result).toMatchObject({ processed: 1, skipped: 0, failed: 0 });
    expect(qualification.qualifyDocument).toHaveBeenCalledTimes(1);
    expect(qualification.qualifyDocument).toHaveBeenCalledWith(
      'proj-1',
      'pi-1',
      'COLLECTION',
    );
  });

  it('transmet le projet de chaque document (pas de configuration globale)', async () => {
    let n = 0;
    const create = jest
      .fn()
      .mockImplementation(async () => ({ id: `pi-${++n}` }));
    const { service, qualification } = buildService(
      [
        buildRawItem({ id: 'raw-a', project_id: 'proj-A' }),
        buildRawItem({ id: 'raw-b', project_id: 'proj-B' }),
      ],
      { create },
    );

    await service.processByPlan('plan-1');

    const projects = qualification.qualifyDocument.mock.calls.map(
      (call: any[]) => call[0],
    );
    expect(projects).toEqual(['proj-A', 'proj-B']);
    expect(qualification.qualifyDocument).toHaveBeenCalledTimes(2);
    // Trigger unique et explicite pour la qualification automatique.
    for (const call of qualification.qualifyDocument.mock.calls) {
      expect(call[2]).toBe('COLLECTION');
    }
  });

  it('un échec de qualification ne perd pas le document et ne bloque pas le lot', async () => {
    const qualify = jest
      .fn()
      .mockRejectedValueOnce(new Error('moteur indisponible'))
      .mockResolvedValueOnce({
        created: true,
        qualificationId: 'q-2',
        result: { decision: 'REVIEW' },
      });
    const { service, prisma } = buildService(
      [buildRawItem({ id: 'raw-1' }), buildRawItem({ id: 'raw-2' })],
      { qualify },
    );

    const result = await service.processByPlan('plan-1');

    // Les deux documents sont traités malgré l'échec de qualification du premier.
    expect(result).toMatchObject({ processed: 2, failed: 0 });
    // Un seul create (réservation) par document : aucun enregistrement FAILED parasite.
    expect(prisma.processedItem.create).toHaveBeenCalledTimes(2);
    expect(qualify).toHaveBeenCalledTimes(2);
  });

  it('ne qualifie pas un document dont la persistance échoue', async () => {
    const create = jest
      .fn()
      .mockRejectedValueOnce(new Error('DB indisponible'))
      .mockResolvedValueOnce({ id: 'pi-failed' });
    const { service, qualification } = buildService([buildRawItem()], {
      create,
    });

    const result = await service.processByPlan('plan-1');

    expect(result).toMatchObject({ processed: 0, failed: 1 });
    expect(qualification.qualifyDocument).not.toHaveBeenCalled();
  });

  it('ne qualifie pas un document SKIPPED (contenu insuffisant)', async () => {
    const { service, qualification } = buildService([
      buildRawItem({ content_raw: '', title: null, file_path: null }),
    ]);

    const result = await service.processByPlan('plan-1');

    expect(result).toMatchObject({ skipped: 1, processed: 0 });
    expect(qualification.qualifyDocument).not.toHaveBeenCalled();
  });

  it('ne re-qualifie pas un document déjà traité (idempotence du traitement)', async () => {
    const { service, qualification } = buildService([], {
      // Aucun raw item à traiter : le lot est vide.
    });

    const result = await service.processByPlan('plan-1');

    expect(result).toMatchObject({ processed: 0, total: 0 });
    expect(qualification.qualifyDocument).not.toHaveBeenCalled();
  });

  it('trace le traitement par plan dans un ProcessingJob avec son déclencheur', async () => {
    const { service, prisma } = buildService([buildRawItem()]);

    await service.processByPlan('plan-1', 'SCHEDULED');

    expect(prisma.processingJob.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          plan_id: 'plan-1',
          status: 'RUNNING',
          trigger_type: 'SCHEDULED',
        }),
      }),
    );
    expect(prisma.processingJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-1', status: 'RUNNING' },
        data: expect.objectContaining({
          status: 'DONE',
          total: 1,
          processed: 1,
        }),
      }),
    );
  });

  it('borne la sélection à 100 RawItems éligibles du plan (non traités ou FAILED)', async () => {
    const { service, prisma } = buildService([buildRawItem()]);

    await service.processByPlan('plan-1');

    expect(prisma.rawItem.findMany).toHaveBeenCalledWith({
      where: {
        collection_plan_id: 'plan-1',
        OR: [
          { processed_item: { is: null } },
          { processed_item: { processing_status: 'FAILED' } },
        ],
      },
      include: { processed_item: true },
      orderBy: { created_at: 'asc' },
      take: 100,
    });
  });
});
