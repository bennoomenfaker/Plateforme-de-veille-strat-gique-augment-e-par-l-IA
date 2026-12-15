import { ProcessingService } from '../processing.service';

/**
 * Le pipeline ne qualifie jamais un contenu vide.
 *
 * Le statut d'extraction vient de `metadata.pdf` ; il est distinct du statut de
 * traitement (`ProcessedItem.processing_status`) et du statut de qualification.
 */
describe('ProcessingService — documents PDF', () => {
  let prisma: any;
  let qualification: any;
  let service: ProcessingService;

  const rawItem = (overrides: Record<string, any> = {}) => ({
    id: 'raw-1',
    project_id: 'project-A',
    collection_plan_id: 'plan-1',
    source_type: 'UPLOAD',
    source_name: 'Upload utilisateur',
    source_url: null,
    article_url: null,
    title: 'Rapport annuel',
    content_raw: null,
    file_path: 'documents/rapport.pdf',
    published_at: new Date('2026-12-01'),
    metadata: null,
    ...overrides,
  });

  beforeEach(() => {
    prisma = {
      rawItem: { findMany: jest.fn() },
      processingJob: {
        create: jest.fn().mockResolvedValue({ id: 'job-1' }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      processedItem: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'processed-1' }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback(prisma),
    );
    qualification = {
      qualifyDocument: jest.fn().mockResolvedValue({
        result: { decision: 'PERTINENT' },
        created: true,
      }),
    };
    service = new ProcessingService(prisma, qualification as any);
  });

  it('ignore un PDF sans couche texte et ne lance aucune qualification', async () => {
    prisma.rawItem.findMany.mockResolvedValue([
      rawItem({
        metadata: { pdf: { status: 'SKIPPED', reason: 'no_text_layer', ocrRequired: true } },
      }),
    ]);

    const result = await service.processByPlan('plan-1');

    expect(result.skipped).toBe(1);
    const created = prisma.processedItem.updateMany.mock.calls[0][0].data;
    expect(created.processing_status).toBe('SKIPPED');
    expect(created.error_message).toBe('content_quality:NO_TEXT_LAYER');
    // Aucun texte de document : seul le titre est conservé pour l'audit.
    expect(created.content_clean).toBe('Rapport annuel');
    expect(created.metadata.content_quality.excludedFromQualification).toBe(true);
    expect(qualification.qualifyDocument).not.toHaveBeenCalled();
  });

  it('ignore un PDF corrompu', async () => {
    prisma.rawItem.findMany.mockResolvedValue([
      rawItem({ metadata: { pdf: { status: 'FAILED', reason: 'corrupt' } } }),
    ]);

    await service.processByPlan('plan-1');

    const created = prisma.processedItem.updateMany.mock.calls[0][0].data;
    expect(created.processing_status).toBe('SKIPPED');
    expect(created.error_message).toBe('content_quality:EXTRACTION_FAILED');
    expect(qualification.qualifyDocument).not.toHaveBeenCalled();
  });

  it('traite et qualifie un PDF dont le texte est exploitable', async () => {
    const text =
      'Le rapport annuel presente la croissance du chiffre d affaires et les ' +
      'perspectives du secteur pour le prochain exercice.';
    prisma.rawItem.findMany.mockResolvedValue([
      rawItem({
        content_raw: text,
        metadata: { pdf: { status: 'DONE', totalPages: 2, totalCharacters: text.length } },
      }),
    ]);

    const result = await service.processByPlan('plan-1');

    expect(result.processed).toBe(1);
    const created = prisma.processedItem.updateMany.mock.calls[0][0].data;
    expect(created.processing_status).toBe('DONE');
    expect(created.content_clean).toContain('chiffre d affaires');
    expect(created.metadata.content_quality.status).toBe('OK');
    expect(created.metadata.truncated_in_processed).toBe(false);
    expect(qualification.qualifyDocument).toHaveBeenCalledWith(
      'project-A',
      'processed-1',
      'COLLECTION',
    );
  });

  it('signale la troncature de traitement sans perdre le nombre de caractères', async () => {
    const longText = 'mot '.repeat(15_000); // 60 000 caractères
    prisma.rawItem.findMany.mockResolvedValue([
      rawItem({
        content_raw: longText,
        metadata: { pdf: { status: 'DONE', totalPages: 40 } },
      }),
    ]);

    await service.processByPlan('plan-1');

    const created = prisma.processedItem.updateMany.mock.calls[0][0].data;
    expect(created.content_clean.length).toBe(50_000);
    expect(created.metadata.truncated_in_processed).toBe(true);
    expect(created.metadata.source_char_count).toBeGreaterThan(50_000);
    // Les offsets de pagination restent ceux du texte original.
    expect(created.metadata.pdf).toBeUndefined();
  });
});
