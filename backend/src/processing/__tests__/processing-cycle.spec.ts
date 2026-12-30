import { ProcessingService } from '../processing.service';

/**
 * Lot 1 — cycle automatique (tests unitaires, Prisma simulé).
 *
 * Vérifie le contrat du service : pas de job vide, contrôle d'un job RUNNING
 * récent, reprise des FAILED avec compteur plafonné, résultats DONE / PARTIAL /
 * FAILED.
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
      '<p>Une acquisition majeure est annoncée en Tunisie dans le secteur touristique.</p>',
    published_at: new Date('2026-01-15T10:00:00.000Z'),
    created_at: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function buildService(options: {
  rawItems?: any[];
  findUnique?: jest.Mock;
  create?: jest.Mock;
  update?: jest.Mock;
  findFirst?: jest.Mock;
} = {}) {
  const prisma = {
    rawItem: {
      findMany: jest.fn().mockResolvedValue(options.rawItems ?? []),
      count: jest.fn().mockResolvedValue(0),
    },
    processingJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: options.findFirst ?? jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    processedItem: {
      findUnique:
        options.findUnique ?? jest.fn().mockResolvedValue(null),
      create:
        options.create ??
        jest.fn().mockImplementation(async ({ data }: any) => ({
          id: 'pi-1',
          ...data,
        })),
      update:
        options.update ??
        jest.fn().mockImplementation(async ({ data }: any) => ({
          id: 'pi-1',
          ...data,
        })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(0),
  };
  prisma.$transaction.mockImplementation(async (callback: any) =>
    callback(prisma),
  );
  const qualification = {
    qualifyDocument: jest.fn().mockResolvedValue({
      created: true,
      qualificationId: 'q-1',
      result: { decision: 'KEEP' },
    }),
  };
  const service = new ProcessingService(prisma as any, qualification as any);
  return { service, prisma, qualification };
}

describe('Lot 1 — cycle automatique (unitaire)', () => {
  it('ne crée aucun ProcessingJob quand aucun élément n’est à traiter', async () => {
    const { service, prisma } = buildService({ rawItems: [] });

    const result = await service.processByPlan('plan-1');

    expect(result).toEqual({
      processed: 0,
      skipped: 0,
      failed: 0,
      total: 0,
      outcome: 'SKIPPED',
    });
    expect(prisma.processingJob.create).not.toHaveBeenCalled();
  });

  it('n’empile pas un job quand un job RUNNING récent existe', async () => {
    const { service, prisma } = buildService({
      rawItems: [buildRawItem()],
      findFirst: jest.fn().mockResolvedValue({ id: 'job-running' }),
    });

    const result = await service.processByPlan('plan-1');

    expect(result.outcome).toBe('SKIPPED');
    expect(prisma.processingJob.create).not.toHaveBeenCalled();
  });

  it('réconcilie les jobs abandonnés dans une transaction verrouillée avant de créer le job', async () => {
    const { service, prisma } = buildService({
      rawItems: [buildRawItem()],
    });

    await service.processByPlan('plan-1');

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.$executeRaw).toHaveBeenCalled();
    expect(prisma.processingJob.create).toHaveBeenCalledTimes(1);
  });

  it('reprend un ProcessedItem FAILED sous le plafond en mettant à jour la même ligne', async () => {
    const failedItem = {
      id: 'pi-failed',
      raw_item_id: 'raw-1',
      processing_status: 'FAILED',
      metadata: {
        processing_retry: {
          attempts: 1,
          max_attempts: 3,
          exhausted: false,
          last_error: 'temporary error',
          last_attempt_at: '2026-12-01T00:00:00.000Z',
        },
      },
    };
    const { service, prisma, qualification } = buildService({
      rawItems: [buildRawItem()],
      findUnique: jest.fn().mockResolvedValue(failedItem),
    });
    prisma.$queryRaw.mockResolvedValue([
      {
        id: 'pi-failed',
        metadata: {
          processing_retry: {
            attempts: 2,
            max_attempts: 3,
            exhausted: false,
            last_error: 'temporary error',
            last_attempt_at: '2026-12-01T00:00:00.000Z',
          },
        },
      },
    ]);

    const result = await service.processByPlan('plan-1');

    expect(result.outcome).toBe('DONE');
    expect(result.processed).toBe(1);
    expect(prisma.processedItem.create).not.toHaveBeenCalled();
    expect(qualification.qualifyDocument).toHaveBeenCalledWith(
      'proj-1',
      'pi-failed',
      'COLLECTION',
    );
    const doneUpdate = prisma.processedItem.updateMany.mock.calls.find(
      (call: any[]) => call[0].data.processing_status === 'DONE',
    );
    expect(doneUpdate).toBeTruthy();
    expect(doneUpdate![0].where).toEqual({
      id: 'pi-failed',
      processing_status: 'RUNNING',
    });
    expect(doneUpdate![0].data.error_message).toBeNull();
  });

  it('ne reprend pas un FAILED ayant atteint le plafond de tentatives', async () => {
    const exhaustedItem = {
      id: 'pi-failed',
      raw_item_id: 'raw-1',
      processing_status: 'FAILED',
      metadata: {
        processing_retry: {
          attempts: 3,
          max_attempts: 3,
          exhausted: true,
          last_error: 'permanent error',
          last_attempt_at: '2026-12-01T00:00:00.000Z',
        },
      },
    };
    const { service, prisma } = buildService({
      rawItems: [
        buildRawItem({ processed_item: exhaustedItem }),
      ],
      findUnique: jest.fn().mockResolvedValue(exhaustedItem),
    });

    const result = await service.processByPlan('plan-1');

    expect(result.outcome).toBe('SKIPPED');
    expect(prisma.processingJob.create).not.toHaveBeenCalled();
    expect(prisma.processedItem.update).not.toHaveBeenCalled();
    expect(prisma.processedItem.updateMany).not.toHaveBeenCalled();
  });

  it('incrémente le compteur de tentatives quand une reprise échoue encore', async () => {
    const failedItem = {
      id: 'pi-failed',
      raw_item_id: 'raw-1',
      processing_status: 'FAILED',
      metadata: {
        processing_retry: {
          attempts: 1,
          max_attempts: 3,
          exhausted: false,
          last_error: 'first error',
          last_attempt_at: '2026-12-01T00:00:00.000Z',
        },
      },
    };
    const { service, prisma } = buildService({
      rawItems: [buildRawItem()],
      findUnique: jest.fn().mockResolvedValue(failedItem),
    });
    prisma.$queryRaw.mockResolvedValue([
      {
        id: 'pi-failed',
        metadata: {
          processing_retry: {
            attempts: 2,
            max_attempts: 3,
            exhausted: false,
            last_error: 'first error',
            last_attempt_at: '2026-12-01T00:00:00.000Z',
          },
        },
      },
    ]);
    prisma.processedItem.updateMany
      .mockRejectedValueOnce(new Error('DB indisponible'))
      .mockResolvedValue({ count: 1 });

    const result = await service.processByPlan('plan-1');

    expect(result.outcome).toBe('FAILED');
    expect(result.failed).toBe(1);
    const failureUpdate = prisma.processedItem.updateMany.mock.calls[1][0];
    expect(failureUpdate.where).toEqual({
      id: 'pi-failed',
      processing_status: 'RUNNING',
    });
    expect(failureUpdate.data.processing_status).toBe('FAILED');
    expect(failureUpdate.data.metadata.processing_retry.attempts).toBe(2);
    expect(failureUpdate.data.metadata.processing_retry.exhausted).toBe(false);
  });

  it('marque un lot partiel avec outcome PARTIAL sans masquer l’échec', async () => {
    const { service, prisma } = buildService({
      rawItems: [buildRawItem({ id: 'raw-1' }), buildRawItem({ id: 'raw-2' })],
    });
    prisma.processedItem.updateMany
      .mockRejectedValueOnce(new Error('échec temporaire'))
      .mockResolvedValue({ count: 1 });

    const result = await service.processByPlan('plan-1');

    expect(result).toEqual({
      processed: 1,
      skipped: 0,
      failed: 1,
      total: 2,
      outcome: 'PARTIAL',
    });
    const jobUpdate = prisma.processingJob.updateMany.mock.calls.find(
      (call: any[]) => call[0].data.status === 'DONE',
    );
    expect(jobUpdate).toBeTruthy();
    expect(jobUpdate![0].data.logs).toMatchObject({ outcome: 'PARTIAL' });
    expect(jobUpdate![0].data.error).toContain('PARTIAL');
    expect(jobUpdate![0].data.failed).toBe(1);
  });

  it('marque le job FAILED quand tous les éléments échouent', async () => {
    const { service, prisma } = buildService({
      rawItems: [buildRawItem()],
    });
    prisma.processedItem.updateMany.mockRejectedValue(
      new Error('DB en panne'),
    );

    const result = await service.processByPlan('plan-1');

    expect(result).toEqual({
      processed: 0,
      skipped: 0,
      failed: 1,
      total: 1,
      outcome: 'FAILED',
    });
    const jobUpdate = prisma.processingJob.updateMany.mock.calls.find(
      (call: any[]) => call[0].data.status === 'FAILED',
    );
    expect(jobUpdate).toBeTruthy();
    expect(jobUpdate![0].data.logs).toMatchObject({ outcome: 'FAILED' });
  });

  it('getStats distingue pending, DONE, SKIPPED et FAILED', async () => {
    const { service, prisma } = buildService();
    prisma.rawItem.count
      .mockResolvedValueOnce(4) // total_raw
      .mockResolvedValueOnce(1); // pending
    prisma.processedItem.count
      .mockResolvedValueOnce(1) // done
      .mockResolvedValueOnce(1) // skipped
      .mockResolvedValueOnce(1) // failed
      .mockResolvedValueOnce(1); // running

    const stats = await service.getStats('proj-1');

    expect(stats).toMatchObject({
      total_raw: 4,
      pending: 1,
      done: 1,
      skipped: 1,
      failed: 1,
      running: 1,
      total_processed: 1,
      completion_rate: 25,
    });
  });
});
