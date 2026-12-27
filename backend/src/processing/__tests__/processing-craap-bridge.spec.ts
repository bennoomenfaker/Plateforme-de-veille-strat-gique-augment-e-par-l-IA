import { ProcessingService } from '../processing.service';

/**
 * A1 — contrat du pont CRAAP dans `ProcessingService` (unitaire, sans base).
 *
 * Vérifie l'ordre (après qualification persistée), le périmètre projet et le
 * caractère non bloquant : une erreur du pont ne doit jamais perdre le
 * `ProcessedItem` déjà `DONE` ni faire échouer le lot.
 */
function buildService(options: { bridge?: any; qualify?: jest.Mock } = {}) {
  const prisma = {
    rawItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'raw-1',
          project_id: 'proj-1',
          collection_plan_id: 'plan-1',
          source_type: 'WEB',
          source_name: 'Source test',
          source_url: 'https://example.test/source',
          article_url: 'https://example.test/article',
          file_path: null,
          title: 'Document test',
          content_raw:
            '<p>Une acquisition majeure est annoncée en Tunisie dans le secteur du tourisme et de l’hôtellerie.</p>',
          published_at: new Date('2026-01-15T10:00:00.000Z'),
        },
      ]),
    },
    processingJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    processedItem: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async () => ({ id: 'pi-1' })),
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
    qualifyDocument: options.qualify ??
      jest.fn().mockResolvedValue({
        created: true,
        qualificationId: 'q-1',
        result: { decision: 'KEEP' },
      }),
  };
  const service = new ProcessingService(
    prisma as any,
    qualification as any,
    options.bridge,
  );
  return { service, prisma, qualification };
}

describe('A1 — ProcessingService → pont CRAAP (unitaire)', () => {
  it('déclenche le pont après qualification avec le bon périmètre', async () => {
    const order: string[] = [];
    const qualify = jest.fn().mockImplementation(async () => {
      order.push('qualification');
      return { created: true, qualificationId: 'q-1', result: { decision: 'KEEP' } };
    });
    const bridge = {
      evaluateAfterQualification: jest.fn().mockImplementation(async () => {
        order.push('craap');
        return { created: true, evaluationId: 'eval-1' };
      }),
    };

    const { service } = buildService({ qualify, bridge });
    const result = await service.processByPlan('plan-1');

    expect(result).toMatchObject({ processed: 1, failed: 0 });
    expect(order).toEqual(['qualification', 'craap']);
    expect(bridge.evaluateAfterQualification).toHaveBeenCalledWith(
      'proj-1',
      'pi-1',
    );
  });

  it('ne déclenche pas A1 si la qualification persistée a échoué', async () => {
    const bridge = { evaluateAfterQualification: jest.fn() };
    const qualify = jest.fn().mockRejectedValue(new Error('qualification indisponible'));
    const { service, prisma } = buildService({ qualify, bridge });

    const result = await service.processByPlan('plan-1');

    expect(result).toMatchObject({ processed: 1, failed: 0 });
    expect(bridge.evaluateAfterQualification).not.toHaveBeenCalled();
    expect(prisma.processedItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            qualification: expect.objectContaining({ status: 'FAILED' }),
          }),
        }),
      }),
    );
  });

  it('une erreur du pont ne bloque pas le document ni le lot', async () => {
    const bridge = {
      evaluateAfterQualification: jest
        .fn()
        .mockRejectedValue(new Error('RBAC propriétaire indisponible')),
    };
    const { service, prisma } = buildService({ bridge });

    const result = await service.processByPlan('plan-1');

    expect(result).toMatchObject({ processed: 1, skipped: 0, failed: 0 });
    expect(prisma.processedItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ processing_status: 'DONE' }) }),
    );
  });

  it('reste fonctionnel sans pont injecté (rétrocompatibilité des appelants)', async () => {
    const { service } = buildService();
    const result = await service.processByPlan('plan-1');
    expect(result).toMatchObject({ processed: 1, failed: 0 });
  });
});
