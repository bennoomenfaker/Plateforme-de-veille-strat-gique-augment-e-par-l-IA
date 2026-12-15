import { ProcessingService } from '../processing.service';

function rawItem(overrides: Record<string, any> = {}) {
  return {
    id: 'raw-1',
    project_id: 'proj-1',
    collection_plan_id: 'plan-1',
    source_type: 'WEB',
    source_name: 'Source test',
    source_url: 'https://example.test/source',
    article_url: 'https://example.test/article',
    file_path: null,
    title: 'Investissement touristique en Tunisie',
    content_raw:
      "<p>Le gouvernement a annoncé un nouvel investissement dans le secteur touristique. "
      + "Cette décision est prise avec les partenaires et sera appliquée dans les prochains mois.</p>"
      + "<script>ignored()</script>",
    published_at: new Date('2026-01-15T10:00:00.000Z'),
    created_at: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function buildService(raw: any) {
  const prisma = {
    rawItem: {
      findMany: jest.fn().mockResolvedValue([raw]),
      count: jest.fn().mockResolvedValue(1),
    },
    processingJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    processedItem: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({
        id: 'pi-1',
        ...data,
      })),
      update: jest.fn().mockImplementation(async ({ data }: any) => ({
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

describe('Lot 3 — traçabilité du traitement', () => {
  it('enregistre le nettoyage et la détection de langue dans metadata', async () => {
    const raw = rawItem();
    const { service, prisma } = buildService(raw);

    const result = await service.processByPlan('plan-1');
    expect(result.processed).toBe(1);

    const doneCall = prisma.processedItem.updateMany.mock.calls.find(
      (call: any[]) => call[0].data.processing_status === 'DONE',
    );
    expect(doneCall).toBeTruthy();
    const data = doneCall![0].data;
    expect(data.language).toBe('fr');
    expect(data.content_clean).not.toContain('<p>');
    expect(data.content_clean).not.toContain('ignored()');
    expect(data.metadata.transformation).toMatchObject({
      version: 'lot3-v1',
      input_kind: 'html',
      input_chars: raw.content_raw.length,
      cleaned_chars: data.content_clean.length,
      truncated: false,
    });
    expect(data.metadata.transformation.removed_chars).toBeGreaterThan(0);
    expect(data.metadata.language_detection).toMatchObject({
      language: 'fr',
      version: 'lot3-v1',
    });
    expect(data.metadata.language_detection.confidence).toBeGreaterThan(0);
    expect(data.metadata.content_quality.status).toBe('OK');
    expect(data.metadata.advertisement).toBeDefined();
    // Le contenu original reste intact dans RawItem (non modifié ici).
    expect(raw.content_raw).toContain('<p>');
    expect(prisma.rawItem).not.toHaveProperty('update');
  });

  it('conserve metadata null pour un contenu EMPTY (comportement existant)', async () => {
    const raw = rawItem({
      title: null,
      content_raw: '<html><body>   </body></html>',
    });
    const { service, prisma } = buildService(raw);

    const result = await service.processByPlan('plan-1');
    expect(result.skipped).toBe(1);
    const skippedCall = prisma.processedItem.updateMany.mock.calls.find(
      (call: any[]) => call[0].data.processing_status === 'SKIPPED',
    );
    expect(skippedCall).toBeTruthy();
    expect(skippedCall![0].data.metadata).toBeNull();
    expect(skippedCall![0].data.error_message).toBe('content_quality:EMPTY');
  });
});
