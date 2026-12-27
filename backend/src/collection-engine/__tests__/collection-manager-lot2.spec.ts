import axios from 'axios';
import { CollectionManager } from '../collection.manager';
import { KeywordFilter } from '../filters/keyword.filter';
import { fakeDocumentExtractor } from '../../pdf-extraction/__tests__/fake-extractor';
import { EMPTY_SYNC_STATE } from '../connectors/sync-state';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

/**
 * Lot 2 — fiabilisation des connecteurs dans CollectionManager.
 * Prisma simulé : aucun accès base. axios mocké au niveau module :
 * la pagination API et le 304 RSS sont exercés sans réseau.
 */

function planFixture(sourceOverrides: any = {}) {
  return {
    id: 'plan-1',
    frequency: 'DAILY',
    sources: [
      {
        id: 'source-api',
        source_label: 'API test',
        source_type: 'API',
        source_url: 'https://api.example.test/items',
        metadata: {
          api_pagination: {
            mode: 'PAGE',
            pageParam: 'page',
            pageSize: 2,
            sizeParam: 'per_page',
            maxPages: 5,
            maxItems: 100,
          },
        },
        ...sourceOverrides,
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
            qualification_keywords: [],
            qualification_config: null,
            organisation: { members: [] },
          },
        },
      },
    },
  };
}

function buildManager(prismaOverrides: any = {}) {
  const prisma: any = {
    collectionPlan: {
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    collectionJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    collectionPlanSource: { update: jest.fn().mockResolvedValue({}) },
    rawItem: { create: jest.fn().mockResolvedValue({}) },
    ...prismaOverrides,
  };
  const rss = { fetchWithState: jest.fn(), fetch: jest.fn() };
  const manager = new CollectionManager(
    prisma,
    rss as any,
    {} as any,
    {} as any,
    {
      startRun: jest.fn(),
      fetchWebSource: jest
        .fn()
        .mockResolvedValue({ items: [], provenance: null }),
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

function lastJobLogs(prisma: any) {
  const calls = prisma.collectionJob.update.mock.calls;
  const last = calls[calls.length - 1][0];
  return last.data.logs;
}

function persistedSyncState(prisma: any) {
  const calls = prisma.collectionPlanSource.update.mock.calls;
  if (!calls.length) return null;
  return calls[calls.length - 1][0].data.metadata.sync_state;
}

describe('CollectionManager Lot 2 — pagination API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('parcourt les pages PAGE jusqu’à épuisement, sans doublon d’appel', async () => {
    const { manager, prisma } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(planFixture());
    (mockedAxios.request as jest.Mock).mockImplementation(async (cfg: any) => {
      const page = Number(new URL(cfg.url).searchParams.get('page'));
      if (page === 1)
        return { data: { items: [{ id: 1, title: 'A' }, { id: 2, title: 'B' }] } };
      if (page === 2) return { data: { items: [{ id: 3, title: 'C' }] } };
      return { data: { items: [] } };
    });

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.collected).toBe(3);
    expect(mockedAxios.request).toHaveBeenCalledTimes(2);
    const urls = (mockedAxios.request as jest.Mock).mock.calls.map(
      (c: any[]) => c[0].url,
    );
    expect(urls[0]).toContain('page=1');
    expect(urls[1]).toContain('page=2');

    const logs = lastJobLogs(prisma);
    expect(logs.sources[0].status).toBe('DONE');
    expect(logs.sources[0].fetched).toBe(3);
    expect(logs.sources[0].pagination.mode).toBe('PAGE');

    const state = persistedSyncState(prisma);
    expect(state.last_outcome).toBe('SUCCESS');
    expect(state.api_page).toBe(2);
    expect(state.last_items_count).toBe(3);
    expect(state.consecutive_failures).toBe(0);
  });

  it('reprise : repart de api_page persisté quand resume=true', async () => {
    const { manager, prisma } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(
      planFixture({
        metadata: {
          api_pagination: {
            mode: 'PAGE',
            pageSize: 2,
            maxPages: 3,
            resume: true,
          },
          sync_state: { ...EMPTY_SYNC_STATE, api_page: 4 },
        },
      }),
    );
    (mockedAxios.request as jest.Mock).mockResolvedValue({
      data: { items: [{ id: 9, title: 'Z' }] },
    });

    await manager.runCollectionPlan('plan-1', 'user-1');

    const url = (mockedAxios.request as jest.Mock).mock.calls[0][0].url;
    expect(url).toContain('page=4');
    expect(persistedSyncState(prisma).api_page).toBe(4);
  });

  it('échec API après retry : source FAILED, curseur inchangé, erreur visible dans le job', async () => {
    const { manager, prisma } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(
      planFixture({
        metadata: {
          api_pagination: { mode: 'PAGE', resume: true },
          sync_state: { ...EMPTY_SYNC_STATE, api_page: 7, etag: '"keep"' },
        },
      }),
    );
    (mockedAxios.request as jest.Mock).mockRejectedValue(
      new Error('HTTP 503'),
    );
    jest.spyOn(manager as any, 'sleep').mockResolvedValue(undefined);

    await manager.runCollectionPlan('plan-1', 'user-1');

    const logs = lastJobLogs(prisma);
    expect(logs.sources[0].status).toBe('FAILED');
    expect(logs.sources[0].error).toContain('HTTP 503');
    expect(logs.sources[0].consecutive_failures).toBe(1);

    const state = persistedSyncState(prisma);
    expect(state.last_outcome).toBe('FAILED');
    expect(state.api_page).toBe(7);
    expect(state.etag).toBe('"keep"');
  });
});

describe('CollectionManager Lot 2 — RSS 304 et suivi par source', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function rssPlan(metadata: any) {
    const plan = planFixture({
      id: 'source-rss',
      source_label: 'RSS test',
      source_type: 'RSS',
      source_url: 'https://example.test/feed.xml',
      metadata,
    });
    return plan;
  }

  it('304 RSS : NOT_MODIFIED dans le job, validateurs conservés, 0 collecté', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(
      rssPlan({
        sync_state: {
          ...EMPTY_SYNC_STATE,
          etag: '"v1"',
          last_modified: 'LM1',
          runs_total: 2,
        },
      }),
    );
    rss.fetchWithState.mockResolvedValue({
      items: [],
      notModified: true,
      etag: null,
      lastModified: null,
    });

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.collected).toBe(0);
    // Le connecteur a reçu l’état précédent (requête conditionnelle).
    expect(rss.fetchWithState.mock.calls[0][1].etag).toBe('"v1"');

    const logs = lastJobLogs(prisma);
    expect(logs.sources[0].status).toBe('NOT_MODIFIED');
    expect(logs.sources[0].not_modified).toBe(true);

    const state = persistedSyncState(prisma);
    expect(state.last_outcome).toBe('NOT_MODIFIED');
    expect(state.etag).toBe('"v1"');
    expect(state.runs_total).toBe(3);
  });

  it('RSS 200 : nouveaux validateurs persistés dans sync_state', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(rssPlan(null));
    rss.fetchWithState.mockResolvedValue({
      items: [
        {
          title: 'Article',
          url: 'https://example.test/a1',
          content: 'Contenu',
          contentHash: 'hash-1',
        },
      ],
      notModified: false,
      etag: '"v2"',
      lastModified: 'LM2',
    });

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.collected).toBe(1);
    const state = persistedSyncState(prisma);
    expect(state.etag).toBe('"v2"');
    expect(state.last_modified).toBe('LM2');
    expect(state.last_items_count).toBe(1);
    expect(state.last_success_at).not.toBeNull();
  });

  it('RSS en échec après retry : FAILED journalisé, aucun avancement', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(
      rssPlan({ sync_state: { ...EMPTY_SYNC_STATE, etag: '"v1"' } }),
    );
    rss.fetchWithState.mockRejectedValue(new Error('HTTP 503'));
    jest.spyOn(manager as any, 'sleep').mockResolvedValue(undefined);

    await manager.runCollectionPlan('plan-1', 'user-1');

    const logs = lastJobLogs(prisma);
    expect(logs.sources[0].status).toBe('FAILED');
    expect(logs.sources[0].error).toContain('HTTP 503');
    const state = persistedSyncState(prisma);
    expect(state.etag).toBe('"v1"');
    expect(state.last_outcome).toBe('FAILED');
  });
});

describe('CollectionManager Lot 3 — relance ciblée des sources en échec', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function twoSourcePlan() {
    const plan = planFixture();
    plan.sources = [
      {
        id: 'source-ok',
        source_label: 'RSS OK',
        source_type: 'RSS',
        source_url: 'https://example.test/ok.xml',
        metadata: null,
      },
      {
        id: 'source-ko',
        source_label: 'RSS KO',
        source_type: 'RSS',
        source_url: 'https://example.test/ko.xml',
        metadata: null,
      },
    ];
    return plan;
  }

  it('ne recollete que la source FAILED et crée un nouveau job lié à l’original', async () => {
    const { manager, prisma, rss } = buildManager({
      collectionJob: {
        create: jest.fn().mockResolvedValue({ id: 'job-retry' }),
        update: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-orig',
          collection_plan_id: 'plan-1',
          status: 'FAILED',
          logs: {
            sources: [
              { source_id: 'source-ok', status: 'DONE' },
              { source_id: 'source-ko', status: 'FAILED', error: 'HTTP 503' },
            ],
          },
        }),
      },
    });
    // Deux appels findUnique à distinguer : le run complet (include profond
    // avec objective.project) et getPlanProjectId (objective: true, donc
    // project_id plat). La fixture complète porte les deux formes.
    prisma.collectionPlan.findUnique.mockImplementation(async (args: any) => {
      const objective = args?.include?.hypothesis?.include?.axis?.include?.objective;
      if (objective && typeof objective === 'object' && objective.include) {
        return twoSourcePlan();
      }
      return {
        hypothesis: {
          axis: {
            objective: {
              project_id: 'proj-1',
              project: {
                id: 'proj-1',
                keywords: [],
                perimeters: [],
                qualification_keywords: [],
                qualification_config: null,
                organisation: { members: [] },
              },
            },
          },
        },
      };
    });
    rss.fetchWithState.mockResolvedValue({
      items: [
        {
          title: 'Recovered',
          url: 'https://example.test/ko.xml/1',
          content: 'Contenu',
          contentHash: 'hash-ko-1',
        },
      ],
      notModified: false,
      etag: '"v-ko"',
      lastModified: null,
    });

    const result = await manager.retryFailedJob('job-orig', 'user-1');

    // Un seul appel connecteur : la source saine n'est jamais rappelée.
    expect(rss.fetchWithState).toHaveBeenCalledTimes(1);
    // fetchWithState(url, syncState) : l'URL appelée est celle de la source KO.
    expect(rss.fetchWithState.mock.calls[0][0]).toBe(
      'https://example.test/ko.xml',
    );
    expect(result.collected).toBe(1);
    expect(result.job_id).toBe('job-retry');
    // Traçabilité : le nouveau job référence l'original dans ses logs.
    expect(lastJobLogs(prisma).retry_of_job_id).toBe('job-orig');
    expect(lastJobLogs(prisma).sources).toHaveLength(1);
    expect(lastJobLogs(prisma).sources[0].source_id).toBe('source-ko');
  });

  it('refuse de relancer un job qui n’est pas FAILED', async () => {
    const { manager, prisma } = buildManager({
      collectionJob: {
        create: jest.fn(),
        update: jest.fn(),
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-done',
          collection_plan_id: 'plan-1',
          status: 'DONE',
          logs: { sources: [] },
        }),
      },
    });
    await expect(manager.retryFailedJob('job-done', 'user-1')).rejects.toThrow(
      /FAILED/,
    );
    expect(prisma.collectionJob.create).not.toHaveBeenCalled();
  });

  it('job introuvable : NotFound explicite, aucun job créé', async () => {
    const { manager, prisma } = buildManager({
      collectionJob: {
        create: jest.fn(),
        update: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(null),
      },
    });
    await expect(manager.retryFailedJob('missing', 'user-1')).rejects.toThrow(
      /introuvable/,
    );
    expect(prisma.collectionJob.create).not.toHaveBeenCalled();
  });
});
