import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProcessingService } from '../processing.service';

/**
 * T-5.10 — persistance et exposition de l'index de paragraphes.
 *
 * Prisma est simulé : on vérifie le contrat du service (ce qui est stocké dans
 * `metadata.paragraphs`, cohérence des offsets avec `content_clean`, recalcul
 * pour les documents déjà traités, refus des citations inventées).
 */

const HTML = [
  '<html><body>',
  '<p>Le marché tunisien de l’énergie solaire progresse de 12 % sur un an.</p>',
  '<p>Les opérateurs se préparent à de nouvelles règles de raccordement.</p>',
  '</body></html>',
].join('');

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
    title: 'Énergie solaire en Tunisie',
    content_raw: HTML,
    published_at: new Date('2026-01-15T10:00:00.000Z'),
    ...overrides,
  };
}

function buildService(options: {
  rawItems?: any[];
  processedItem?: any;
} = {}) {
  const prisma = {
    rawItem: {
      findMany: jest.fn().mockResolvedValue(options.rawItems ?? []),
    },
    processingJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    processedItem: {
      findUnique: jest.fn().mockResolvedValue(options.processedItem ?? null),
      create: jest
        .fn()
        .mockImplementation(async ({ data }: any) => ({ id: 'pi-1', ...data })),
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
    qualifyDocument: jest.fn().mockResolvedValue({
      created: true,
      qualificationId: 'q-1',
      result: { decision: 'KEEP' },
    }),
  };
  const service = new ProcessingService(prisma as any, qualification as any);
  return { service, prisma, qualification };
}

describe('T-5.10 — index de paragraphes au traitement', () => {
  it('préserve les frontières de paragraphes du HTML au lieu de tout aplatir', async () => {
    const { service, prisma } = buildService({
      rawItems: [buildRawItem()],
    });

    await service.processByPlan('plan-1');

    const data = prisma.processedItem.updateMany.mock.calls[0][0].data;
    expect(data.content_clean).toContain('\n');
    expect(data.content_clean.split(/\n\n+/).filter(Boolean)).toHaveLength(2);
    expect(data.content_clean).not.toContain('<p>');
  });

  it('stocke un index dont les offsets restituent le contenu persisté', async () => {
    const { service, prisma } = buildService({
      rawItems: [buildRawItem()],
    });

    await service.processByPlan('plan-1');

    const data = prisma.processedItem.updateMany.mock.calls[0][0].data;
    const index = data.metadata?.paragraphs;
    expect(index).toBeTruthy();
    expect(index.sourceCharCount).toBe(data.content_clean.length);
    expect(index.sourceHash).toHaveLength(64);
    expect(index.paragraphs).toHaveLength(2);

    for (const paragraph of index.paragraphs) {
      const text = data.content_clean.slice(
        paragraph.charStart,
        paragraph.charEnd,
      );
      expect(text.length).toBe(paragraph.charEnd - paragraph.charStart);
      expect(text).not.toContain('<');
      expect(paragraph.pageNumber).toBeNull();
    }
  });

  it('n’écrit aucun index pour un contenu vide (SKIPPED)', async () => {
    const { service, prisma } = buildService({
      rawItems: [
        buildRawItem({ content_raw: '', title: null, file_path: null }),
      ],
    });

    await service.processByPlan('plan-1');

    const data = prisma.processedItem.updateMany.mock.calls[0][0].data;
    expect(data.processing_status).toBe('SKIPPED');
    expect(data.metadata).toBeNull();
  });
});

describe('T-5.10 — lecture des paragraphes d’un document', () => {
  const content =
    "Le marché tunisien de l'énergie solaire progresse de 12 % sur un an.\n\nLes opérateurs se préparent à de nouvelles règles de raccordement.";

  it('réutilise l’index stocké et renvoie le texte de chaque paragraphe', async () => {
    const { segmentParagraphs } = require('../../common/paragraph-index');
    const stored = segmentParagraphs(content);
    const { service } = buildService({
      processedItem: {
        id: 'pi-1',
        project_id: 'proj-1',
        content_clean: content,
        content_excerpt: null,
        metadata: { paragraphs: stored },
      },
    });

    const result = await service.getParagraphs('pi-1');

    expect(result.computed).toBe(false);
    expect(result.stale).toBe(false);
    expect(result.paragraphs).toHaveLength(2);
    expect(result.paragraphs[0].text).toBe(
      "Le marché tunisien de l'énergie solaire progresse de 12 % sur un an.",
    );
    expect(result.source_hash).toBe(stored.sourceHash);
  });

  it('recalcule à la volée un document déjà traité sans index', async () => {
    const { service } = buildService({
      processedItem: {
        id: 'pi-legacy',
        project_id: 'proj-1',
        content_clean: content,
        content_excerpt: null,
        metadata: null,
      },
    });

    const result = await service.getParagraphs('pi-legacy');

    expect(result.computed).toBe(true);
    expect(result.stale).toBe(false);
    expect(result.paragraphs).toHaveLength(2);
    expect(result.paragraphs[1].text).toBe(
      'Les opérateurs se préparent à de nouvelles règles de raccordement.',
    );
  });

  it('lève NotFoundException pour un document inexistant', async () => {
    const { service } = buildService({ processedItem: null });
    await expect(service.getParagraphs('absent')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('T-5.10 — localisation d’une citation', () => {
  const content =
    "Le marché tunisien de l'énergie solaire progresse de 12 % sur un an.\n\nLes opérateurs se préparent à de nouvelles règles de raccordement.";

  function serviceWith(contentValue: string | null) {
    return buildService({
      processedItem: {
        id: 'pi-1',
        project_id: 'proj-1',
        content_clean: contentValue,
        content_excerpt: null,
        metadata: null,
      },
    }).service;
  }

  it('rattache une citation exacte à son paragraphe et à ses offsets', async () => {
    const service = serviceWith(content);
    const result = (await service.locateQuote(
      'pi-1',
      'progresse de 12 % sur un an',
    )) as any;

    expect(result.verified).toBe(true);
    expect(result.paragraphIndex).toBe(0);
    expect(result.quote).toBe('progresse de 12 % sur un an');
    expect(content.slice(result.charStart, result.charEnd)).toBe(
      'progresse de 12 % sur un an',
    );
  });

  it('refuse une citation inventée : verified=false, aucun offset', async () => {
    const service = serviceWith(content);
    const result = (await service.locateQuote(
      'pi-1',
      'le marché solaire explose de 40 % cette année',
    )) as any;

    expect(result.verified).toBe(false);
    expect(result.charStart).toBeUndefined();
    expect(result.quote).toBeNull();
  });

  it('refuse une citation trop courte', async () => {
    const service = serviceWith(content);
    await expect(service.locateQuote('pi-1', 'solaire')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('ne localise rien dans un document sans contenu', async () => {
    const service = serviceWith(null);
    const result = await service.locateQuote(
      'pi-1',
      'une citation qui ne peut pas exister',
    );

    expect(result.verified).toBe(false);
    expect(result.quote).toBeNull();
  });
});
