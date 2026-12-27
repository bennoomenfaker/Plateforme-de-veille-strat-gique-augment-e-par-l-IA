import { createHash } from 'crypto';
import { Prisma } from '../../../generated/prisma';
import { CollectionManager } from '../collection.manager';
import { KeywordFilter } from '../filters/keyword.filter';
import { fakeDocumentExtractor } from '../../pdf-extraction/__tests__/fake-extractor';
import { EtlService } from '../../etl/etl.service';

/**
 * Classification des erreurs de déduplication et scoping du hash legacy.
 * Tests unitaires (Prisma simulé) : aucun accès base, aucune donnée écrite.
 */

function p2002(target: unknown = ['project_id', 'hash']): Error {
  const err: any = Object.create(Prisma.PrismaClientKnownRequestError.prototype);
  err.code = 'P2002';
  err.message = 'Unique constraint failed';
  err.meta = { target };
  return err;
}

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

const planFixture = (overrides: any = {}) => ({
  id: 'plan-1',
  frequency: 'DAILY',
  sources: [
    {
      id: 'source-1',
      source_label: 'RSS test',
      source_type: 'RSS',
      source_url: 'https://example.test/feed',
    },
  ],
  keywords: [],
  hypothesis: {
    hypothesis_perimeters: [],
    axis: {
      objective: {
        content: '',
        project: {
          id: 'proj-1',
          keywords: [],
          perimeters: [],
          organisation: { members: [] },
        },
      },
    },
  },
  ...overrides,
});

function buildManager(prismaOverrides: any = {}) {
  const prisma: any = {
    project: { findUnique: jest.fn() },
    rawData: { upsert: jest.fn() },
    collectionPlan: { findUnique: jest.fn(), update: jest.fn() },
    collectionJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    rawItem: { create: jest.fn() },
    ...prismaOverrides,
  };
  const rss = { fetch: jest.fn() };
  const manager = new CollectionManager(
    prisma,
    rss as any,
    {} as any,
    {} as any,
    // Routeur WEB : les tests de déduplication n'exercent pas le connecteur.
    {
      startRun: jest.fn(),
      fetchWebSource: jest.fn().mockResolvedValue({ items: [], provenance: null }),
    } as any,
    new KeywordFilter(),
    { assertProjectWrite: jest.fn().mockResolvedValue(undefined) } as any,
    fakeDocumentExtractor(),
    { delete: jest.fn().mockResolvedValue(undefined) } as any,
    // Aucun connecteur réseau n'est exercé par ces cas de déduplication.
    {
      run: jest.fn(async (_url: string, fn: () => unknown) => fn()),
      httpAgent: jest.fn(),
      httpsAgent: jest.fn(),
    } as any,
  );
  return { manager, prisma, rss };
}

describe('CollectionManager — déduplication et erreurs', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('legacy : le hash RawData est préfixé par le projet (A-legacy-min)', async () => {
    const { manager, prisma, rss } = buildManager();
    const item = { title: 'Titre', url: 'https://a.test/1', contentHash: 'abc' };
    rss.fetch.mockResolvedValue([item]);
    prisma.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      keywords: [],
      sources: [{ id: 'src-1', url: 'https://a.test/feed' }],
    });
    prisma.rawData.upsert.mockResolvedValue({});

    await manager.startCollection('proj-1', 'user-1');

    const args = prisma.rawData.upsert.mock.calls[0][0];
    const expected = sha256(`proj-1_abc`);
    expect(args.where.contentHash).toBe(expected);
    expect(args.create.contentHash).toBe(expected);
    expect(args.create.projectId).toBe('proj-1');
    expect(args.update).toEqual({});
  });

  it('legacy : deux projets produisent deux hash distincts pour le même contenu', async () => {
    const { manager, prisma, rss } = buildManager();
    const item = { title: 'Titre', url: 'https://a.test/1', contentHash: 'abc' };
    rss.fetch.mockResolvedValue([item]);
    prisma.rawData.upsert.mockResolvedValue({});
    prisma.project.findUnique.mockImplementation(({ where }: any) =>
      Promise.resolve({
        id: where.id,
        keywords: [],
        sources: [{ id: `src-${where.id}`, url: 'https://a.test/feed' }],
      }),
    );

    await manager.startCollection('proj-A', 'user-1');
    await manager.startCollection('proj-B', 'user-1');

    const hashA = prisma.rawData.upsert.mock.calls[0][0].create.contentHash;
    const hashB = prisma.rawData.upsert.mock.calls[1][0].create.contentHash;
    expect(hashA).toBe(sha256('proj-A_abc'));
    expect(hashB).toBe(sha256('proj-B_abc'));
    expect(hashA).not.toBe(hashB);
  });

  it('legacy : P2002 → doublon, autre erreur → échec visible', async () => {
    const { manager, prisma, rss } = buildManager();
    rss.fetch.mockResolvedValue([
      { contentHash: 'h1' },
      { contentHash: 'h2' },
    ]);
    prisma.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      keywords: [],
      sources: [{ id: 'src-1', url: 'https://a.test/feed' }],
    });
    prisma.rawData.upsert
      .mockRejectedValueOnce(p2002(['contentHash']))
      .mockRejectedValueOnce(new Error('connexion perdue'));

    const result = await manager.startCollection('proj-1', 'user-1');

    expect(result).toEqual({ collected: 0, duplicates: 1, failed: 1 });
  });

  it('plan : P2002 sur (project_id, hash) compté comme doublon, pas comme échec', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(planFixture());
    rss.fetch.mockResolvedValue([{ contentHash: 'h1', title: 'Doc' }]);
    prisma.rawItem.create.mockRejectedValue(p2002());

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.collected).toBe(0);
    expect(result.duplicates).toBe(1);
    expect(result.failed).toBe(0);
    const doneLogs = prisma.collectionJob.update.mock.calls.find(
      ([arg]: any) => arg.data.status === 'DONE',
    )[0].data.logs;
    expect(doneLogs).toMatchObject({ collected: 0, duplicates: 1, failed: 0 });
  });

  it('plan : conserve le même document provenant de deux sources distinctes', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(
      planFixture({
        sources: [
          {
            id: 'source-a',
            source_label: 'Flux A',
            source_type: 'RSS',
            source_url: 'https://a.example/feed',
          },
          {
            id: 'source-b',
            source_label: 'Flux B',
            source_type: 'RSS',
            source_url: 'https://b.example/feed',
          },
        ],
      }),
    );
    rss.fetch.mockResolvedValue([
      {
        contentHash: 'same-document-hash',
        title: 'Rapport commun',
        content: 'Contenu identique du rapport.',
        url: 'https://publisher.example/report',
      },
    ]);

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result).toMatchObject({ collected: 2, duplicates: 0, failed: 0 });
    const writes = prisma.rawItem.create.mock.calls.map(([args]: any) => args.data);
    expect(writes.map((write: any) => write.hash)).toEqual([
      sha256('source-a:same-document-hash'),
      sha256('source-b:same-document-hash'),
    ]);
    expect(writes.map((write: any) => write.metadata.source_item_hash)).toEqual([
      'same-document-hash',
      'same-document-hash',
    ]);
    expect(writes.map((write: any) => write.metadata.collection_job_id)).toEqual([
      'job-1',
      'job-1',
    ]);
  });

  it('plan : P2002 sur une autre contrainte n’est pas un doublon documentaire', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(planFixture());
    rss.fetch.mockResolvedValue([{ contentHash: 'h1', title: 'Doc' }]);
    prisma.rawItem.create.mockRejectedValue(p2002(['id']));

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.duplicates).toBe(0);
    expect(result.failed).toBe(1);
  });

  it('legacy : P2002 sur une autre contrainte n’est pas un doublon', async () => {
    const { manager, prisma, rss } = buildManager();
    rss.fetch.mockResolvedValue([{ contentHash: 'h1' }]);
    prisma.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      keywords: [],
      sources: [{ id: 'src-1', url: 'https://a.test/feed' }],
    });
    prisma.rawData.upsert.mockRejectedValue(p2002(['id']));

    const result = await manager.startCollection('proj-1', 'user-1');

    expect(result).toEqual({ collected: 0, duplicates: 0, failed: 1 });
  });

  it('plan : une panne DB marque la source FAILED et conserve l’erreur, jamais comme doublon', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(planFixture());
    rss.fetch.mockResolvedValue([{ contentHash: 'h1', title: 'Doc' }]);
    prisma.rawItem.create.mockRejectedValue(new Error('connexion perdue'));

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.collected).toBe(0);
    expect(result.duplicates).toBe(0);
    expect(result.failed).toBe(1);

    const failedUpdate = prisma.collectionJob.update.mock.calls.find(
      ([arg]: any) => arg.data.status === 'FAILED',
    )[0].data.logs;
    expect(failedUpdate).toMatchObject({ collected: 0, duplicates: 0, failed: 1 });
    expect(failedUpdate.sources[0]).toMatchObject({ errors: 1, status: 'FAILED' });
  });
});

describe('EtlService — non-régression du hash scopé projet', () => {
  function buildEtl(options: {
    createImpl?: (...args: any[]) => Promise<any>;
    projectId?: string;
  } = {}) {
    const projectId = options.projectId ?? 'proj-1';
    const prisma: any = {
      source: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'src-1',
            projectId,
            url: 'https://example.test/feed',
            project: { keywords: [], owner_user_id: null },
          },
        ]),
      },
      rawData: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockImplementation(options.createImpl ?? (() => Promise.resolve({}))),
      },
      userActivityLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const service = new EtlService(prisma);
    (service as any).parser = {
      parseURL: jest.fn().mockResolvedValue({
        title: 'Flux',
        items: [
          {
            title: 'Article',
            link: 'https://example.test/article',
            contentSnippet: 'Contenu',
            pubDate: new Date('2026-01-01T00:00:00.000Z'),
          },
        ],
      }),
    };
    return { service, prisma };
  }

  it('calcule le hash avec le préfixe projet (comportement conservé)', async () => {
    const { service, prisma } = buildEtl();
    const result = await service.collectByProject('proj-1');

    expect(result).toEqual({ collected: 1, skipped: 0, errors: 0 });
    const data = prisma.rawData.create.mock.calls[0][0].data;
    expect(data.contentHash).toBe(sha256('proj-1_https://example.test/article'));
    expect(prisma.rawData.findFirst).toHaveBeenCalledWith({
      where: {
        contentHash: data.contentHash,
        projectId: 'proj-1',
      },
    });
  });

  it('un hash identique dans un autre projet donne un hash différent', async () => {
    const a = buildEtl({ projectId: 'proj-A' });
    const b = buildEtl({ projectId: 'proj-B' });
    await a.service.collectByProject('proj-A');
    await b.service.collectByProject('proj-B');

    const hashA = a.prisma.rawData.create.mock.calls[0][0].data.contentHash;
    const hashB = b.prisma.rawData.create.mock.calls[0][0].data.contentHash;
    expect(hashA).not.toBe(hashB);
  });

  it('course findFirst/create : P2002 sur contentHash devient un skip, pas une erreur', async () => {
    const { service } = buildEtl({
      createImpl: () => Promise.reject(p2002(['contentHash'])),
    });
    const result = await service.collectByProject('proj-1');
    expect(result).toEqual({ collected: 0, skipped: 1, errors: 0 });
  });

  it('P2002 sur une autre contrainte n’est pas un skip : l’erreur reste visible', async () => {
    const { service } = buildEtl({
      createImpl: () => Promise.reject(p2002(['id'])),
    });
    const result = await service.collectByProject('proj-1');
    expect(result).toEqual({ collected: 0, skipped: 0, errors: 1 });
  });

  it('une vraie erreur DB reste une erreur de source', async () => {
    const { service } = buildEtl({
      createImpl: () => Promise.reject(new Error('connexion perdue')),
    });
    const result = await service.collectByProject('proj-1');
    expect(result).toEqual({ collected: 0, skipped: 0, errors: 1 });
  });
});
