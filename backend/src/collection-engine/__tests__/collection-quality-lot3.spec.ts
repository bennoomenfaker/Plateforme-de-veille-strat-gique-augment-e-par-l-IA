import { CollectionManager } from '../collection.manager';
import { KeywordFilter } from '../filters/keyword.filter';
import { fakeDocumentExtractor } from '../../pdf-extraction/__tests__/fake-extractor';

function buildManager() {
  const prisma: any = {
    project: { findUnique: jest.fn() },
    rawData: { upsert: jest.fn() },
    collectionPlan: { findUnique: jest.fn(), update: jest.fn() },
    collectionJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    rawItem: { create: jest.fn().mockResolvedValue({}) },
  };
  const rss = { fetch: jest.fn() };
  const manager = new CollectionManager(
    prisma,
    rss as any,
    {} as any,
    {} as any,
    {
      startRun: jest.fn(),
      fetchWebSource: jest.fn().mockResolvedValue({ items: [], provenance: null }),
    } as any,
    new KeywordFilter(),
    { assertProjectWrite: jest.fn().mockResolvedValue(undefined) } as any,
    fakeDocumentExtractor(),
    { delete: jest.fn().mockResolvedValue(undefined) } as any,
    {
      run: jest.fn(async (_url: string, fn: () => unknown) => fn()),
      httpAgent: jest.fn(),
      httpsAgent: jest.fn(),
    } as any,
  );
  return { manager, prisma, rss };
}

function planFixture(qualificationKeywords: any[]) {
  return {
    id: 'plan-1',
    frequency: 'DAILY',
    sources: [
      {
        source_label: 'RSS test',
        source_type: 'RSS',
        source_url: 'https://example.test/feed',
      },
    ],
    keywords: [
      { keyword: 'tourisme', keyword_type: 'INCLUDE' },
      { keyword: 'emploi', keyword_type: 'EXCLUDE' },
    ],
    hypothesis: {
      hypothesis_perimeters: [],
      axis: {
        objective: {
          content: '',
          project: {
            id: 'proj-1',
            keywords: [],
            perimeters: [],
            qualification_keywords: qualificationKeywords,
            organisation: { members: [] },
          },
        },
      },
    },
  };
}

describe('Lot 3 — CollectionManager dates et mots-clés projet', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('applique les groupes REQUIRED/CONTEXT/EXCLUDED et stocke les dates normalisées', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(
      planFixture([
        {
          phrase: 'énergie',
          aliases: ['renouvelable'],
          group: 'REQUIRED',
          match_mode: 'WORD',
        },
        {
          phrase: 'offre emploi',
          aliases: [],
          group: 'EXCLUDED',
          match_mode: 'WORD',
        },
      ]),
    );
    rss.fetch.mockResolvedValue([
      {
        title: 'Investissement dans l’énergie solaire',
        content: 'Un projet de grande ampleur.',
        url: 'https://example.test/a',
        contentHash: 'h-energie',
        publishedAt: new Date('2026-02-01T08:00:00.000Z'),
        publishedAtRaw: '2026-02-01T09:00:00+01:00',
      },
      {
        title: 'Tourisme et énergie : nous recrutons',
        content: 'Offre emploi dans le tourisme.',
        url: 'https://example.test/b',
        contentHash: 'h-exclu',
        publishedAt: null,
        publishedAtRaw: 'n/a',
      },
      {
        title: 'Actualité sans rapport',
        content: 'Aucun mot-clé du projet.',
        url: 'https://example.test/c',
        contentHash: 'h-hors',
        publishedAt: null,
        publishedAtRaw: null,
      },
    ]);

    const result = await manager.runCollectionPlan('plan-1', 'user-1');
    // L'exclu est écarté ; le hors mots clés est conservé et signalé.
    expect(result.collected).toBe(2);
    expect(prisma.rawItem.create).toHaveBeenCalledTimes(2);
    expect(prisma.rawItem.create.mock.calls[1][0].data.metadata.outside_keywords).toBe(true);

    const data = prisma.rawItem.create.mock.calls[0][0].data;
    expect(data.metadata.outside_keywords).toBeUndefined();
    expect(data.published_at.toISOString()).toBe('2026-02-01T08:00:00.000Z');
    expect(data.metadata.published_date).toMatchObject({
      raw: '2026-02-01T09:00:00+01:00',
      status: 'ok',
      version: 'lot3-v1',
    });
  });

  it('stocke published_at null et la trace brute quand la date manque', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(planFixture([]));
    rss.fetch.mockResolvedValue([
      {
        title: 'Tourisme : investissement',
        content: 'Un article tourisme.',
        url: 'https://example.test/no-date',
        contentHash: 'h-no-date',
        publishedAt: null,
        publishedAtRaw: null,
      },
    ]);

    const result = await manager.runCollectionPlan('plan-1', 'user-1');
    expect(result.collected).toBe(1);
    const data = prisma.rawItem.create.mock.calls[0][0].data;
    expect(data.published_at).toBeNull();
    expect(data.metadata.published_date).toEqual({
      raw: null,
      status: 'missing',
      version: 'lot3-v1',
    });
  });
});
