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
          project_id: 'proj-1',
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
  const {
    collectionPlan: collectionPlanOverrides = {},
    collectionJob: collectionJobOverrides = {},
    ...otherOverrides
  } = prismaOverrides;
  const prisma: any = {
    collectionPlan: {
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      ...collectionPlanOverrides,
    },
    collectionJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      ...collectionJobOverrides,
    },
    collectionPlanSource: { update: jest.fn().mockResolvedValue({}) },
    rawItem: {
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
    },
    ...otherOverrides,
  };
  const rss = { fetchWithState: jest.fn(), fetch: jest.fn() };
  const orgAccess = { assertProjectWrite: jest.fn().mockResolvedValue(undefined) };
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
    orgAccess as any,
    fakeDocumentExtractor(),
    { delete: jest.fn().mockResolvedValue(undefined) } as any,
    {
      run: jest.fn(async (_url: string, fn: () => unknown) => fn()),
      httpAgent: jest.fn(),
      httpsAgent: jest.fn(),
    } as any,
  );
  return { manager, prisma, rss, orgAccess };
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

  it('erreur DB sur un item : source FAILED et aucun avancement ETag/Last-Modified/cursor', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(rssPlan({
      sync_state: {
        ...EMPTY_SYNC_STATE,
        etag: '"v1"',
        last_modified: 'LM1',
        api_cursor: 'cursor-v1',
      },
    }));
    rss.fetchWithState.mockResolvedValue({
      items: [{ title: 'Article', url: 'https://example.test/a1', content: 'x', contentHash: 'h1' }],
      notModified: false,
      etag: '"v2"',
      lastModified: 'LM2',
    });
    prisma.rawItem.create.mockRejectedValue(new Error('connexion DB indisponible'));

    const result = await manager.runCollectionPlan('plan-1', 'user-1');
    const sourceLog = lastJobLogs(prisma).sources[0];
    const state = persistedSyncState(prisma);

    expect(result.status).toBe('FAILED');
    expect(result.failed).toBe(1);
    expect(sourceLog.status).toBe('FAILED');
    expect(sourceLog.error).toContain('Échec de persistance');
    expect(state.last_outcome).toBe('FAILED');
    expect(state.etag).toBe('"v1"');
    expect(state.last_modified).toBe('LM1');
    expect(state.api_cursor).toBe('cursor-v1');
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
        metadata: { sync_state: { ...EMPTY_SYNC_STATE, etag: '"healthy-etag"' } },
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

  function configurePlan(prisma: any, plan: any) {
    prisma.collectionPlan.findUnique.mockImplementation(async (args: any) => {
      const objective = args?.include?.hypothesis?.include?.axis?.include?.objective;
      if (objective && typeof objective === 'object' && objective.include) return plan;
      return { hypothesis: { axis: { objective: { project_id: 'proj-1' } } } };
    });
  }

  it('termine en PARTIAL pour un mélange de source réussie et de source FAILED', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(twoSourcePlan());
    rss.fetchWithState.mockImplementation(async (url: string) => {
      if (url.endsWith('/ko.xml')) throw new Error('HTTP 503');
      return { items: [], notModified: false, etag: '"ok"', lastModified: null };
    });
    jest.spyOn(manager as any, 'sleep').mockResolvedValue(undefined);

    const result = await manager.runCollectionPlan('plan-1', 'user-1');
    const finalUpdate = prisma.collectionJob.update.mock.calls
      .filter((call: any) => call[0].data.status)[
        prisma.collectionJob.update.mock.calls.filter((call: any) => call[0].data.status).length - 1
      ][0];

    expect(result.status).toBe('PARTIAL');
    expect(finalUpdate.data.status).toBe('PARTIAL');
    expect(finalUpdate.data.logs.failed).toBe(1);
    expect(finalUpdate.data.logs.sources.map((source: any) => source.status)).toEqual(['DONE', 'FAILED']);
  });

  it('termine en FAILED et compte chaque source lorsque toutes échouent', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(twoSourcePlan());
    rss.fetchWithState.mockRejectedValue(new Error('HTTP 503'));
    jest.spyOn(manager as any, 'sleep').mockResolvedValue(undefined);

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.status).toBe('FAILED');
    expect(result.failed).toBe(2);
    expect(lastJobLogs(prisma).failed).toBe(2);
    expect(lastJobLogs(prisma).sources.every((source: any) => source.status === 'FAILED')).toBe(true);
  });

  it('préserve les sources déjà journalisées si une écriture de progression échoue', async () => {
    const { manager, prisma, rss } = buildManager();
    const plan = twoSourcePlan();
    plan.sources = [plan.sources[0]];
    prisma.collectionPlan.findUnique.mockResolvedValue(plan);
    rss.fetchWithState.mockResolvedValue({ items: [], notModified: false, etag: null, lastModified: null });
    let injected = false;
    prisma.collectionJob.update.mockImplementation(async (args: any) => {
      if (!injected && args.data.logs?.progress?.processedSources === 1) {
        injected = true;
        throw new Error('progress write failed');
      }
      return {};
    });

    await expect(manager.runCollectionPlan('plan-1', 'user-1')).rejects.toThrow('progress write failed');
    const finalUpdate = prisma.collectionJob.update.mock.calls.at(-1)?.[0];
    expect(finalUpdate.data.status).toBe('PARTIAL');
    expect(finalUpdate.data.logs.error).toContain('progress write failed');
    expect(finalUpdate.data.logs.sources).toHaveLength(1);
    expect(finalUpdate.data.logs.sources[0].source_id).toBe('source-ok');
  });

  it('recollete la source FAILED d’un ancien job DONE et crée un job lié', async () => {
    const { manager, prisma, rss } = buildManager({
      collectionJob: {
        create: jest.fn().mockResolvedValue({ id: 'job-retry' }),
        update: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-orig',
          collection_plan_id: 'plan-1',
          status: 'DONE',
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
    expect(result.retry_scope).toBe('TARGETED');
    expect(result.retry_source_ids).toEqual(['source-ko']);
    expect(result.status).toBe('DONE');
    // Traçabilité : le nouveau job référence l'original dans ses logs.
    expect(lastJobLogs(prisma).retry_of_job_id).toBe('job-orig');
    expect(lastJobLogs(prisma).retry_scope).toBe('TARGETED');
    expect(lastJobLogs(prisma).sources).toHaveLength(1);
    expect(lastJobLogs(prisma).sources[0].source_id).toBe('source-ko');
    expect(prisma.collectionJob.create.mock.calls[0][0].data.retry_of_job_id).toBe('job-orig');
    expect(prisma.collectionJob.create.mock.calls[0][0].data.retry_idempotency_key).toBe('collection-job-retry:job-orig');
    // La source réussie n'est ni appelée ni mise à jour : son ETag reste intact.
    expect(prisma.collectionPlanSource.update.mock.calls.map((call: any) => call[0].where.id)).toEqual(['source-ko']);
  });

  it('annonce FULL_PLAN pour un job FAILED sans détail par source', async () => {
    const { manager, prisma, rss } = buildManager({
      collectionJob: {
        create: jest.fn().mockResolvedValue({ id: 'job-full' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-global-failure',
          collection_plan_id: 'plan-1',
          status: 'FAILED',
          logs: { error: 'journal source manquant', failed: 1 },
        }),
      },
    });
    configurePlan(prisma, twoSourcePlan());
    rss.fetchWithState.mockResolvedValue({ items: [], notModified: false, etag: null, lastModified: null });

    const result = await manager.retryFailedJob('job-global-failure', 'user-1');

    expect(result.retry_scope).toBe('FULL_PLAN');
    expect(result.retry_scope_reason).toBe('SOURCE_FAILURE_DETAILS_UNAVAILABLE');
    expect(result.retry_source_ids).toEqual(['source-ok', 'source-ko']);
    expect(rss.fetchWithState).toHaveBeenCalledTimes(2);
    expect(lastJobLogs(prisma).retry_scope).toBe('FULL_PLAN');
  });

  it('reste ciblé si une source en échec a été supprimée et retourne son ID omis', async () => {
    const { manager, prisma, rss } = buildManager({
      collectionJob: {
        create: jest.fn().mockResolvedValue({ id: 'job-partial-retry' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-orig', collection_plan_id: 'plan-1', status: 'PARTIAL',
          logs: { failed: 2, sources: [
            { source_id: 'source-ko', status: 'FAILED' },
            { source_id: 'source-deleted', status: 'FAILED' },
          ] },
        }),
      },
    });
    configurePlan(prisma, twoSourcePlan());
    rss.fetchWithState.mockResolvedValue({ items: [], notModified: false, etag: null, lastModified: null });

    const result = await manager.retryFailedJob('job-orig', 'user-1');

    expect(result.retry_scope).toBe('TARGETED');
    expect(result.retry_source_ids).toEqual(['source-ko']);
    expect(result.omitted_source_ids).toEqual(['source-deleted']);
    expect(rss.fetchWithState).toHaveBeenCalledTimes(1);
    expect(rss.fetchWithState.mock.calls[0][0]).toBe('https://example.test/ko.xml');
  });

  it('ne bascule pas vers tout le plan si toutes les sources ciblées ont disparu', async () => {
    const { manager, prisma } = buildManager({
      collectionJob: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-orig', collection_plan_id: 'plan-1', status: 'FAILED',
          logs: { sources: [{ source_id: 'source-deleted', status: 'FAILED' }] },
        }),
      },
    });
    const currentPlan = twoSourcePlan();
    currentPlan.sources = [currentPlan.sources[0]];
    configurePlan(prisma, currentPlan);

    let response: any;
    try {
      await manager.retryFailedJob('job-orig', 'user-1');
    } catch (error: any) {
      response = error.getResponse();
    }

    expect(response).toMatchObject({
      retry_scope: 'TARGETED',
      retried_source_ids: [],
      omitted_source_ids: ['source-deleted'],
    });
    expect(prisma.collectionJob.create).not.toHaveBeenCalled();
  });

  it('réutilise le même job si le client répète la requête après une réponse perdue', async () => {
    const { manager, prisma, rss } = buildManager({
      collectionJob: {
        create: jest.fn().mockResolvedValue({ id: 'job-retry' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-orig', collection_plan_id: 'plan-1', status: 'FAILED',
          logs: { sources: [{ source_id: 'source-ko', status: 'FAILED' }] },
        }),
      },
    });
    configurePlan(prisma, twoSourcePlan());
    rss.fetchWithState.mockResolvedValue({ items: [], notModified: false, etag: null, lastModified: null });

    const firstResponse = await manager.retryFailedJob('job-orig', 'user-1');
    prisma.collectionJob.findFirst.mockResolvedValue({
      id: firstResponse.job_id,
      status: firstResponse.status,
      logs: lastJobLogs(prisma),
    });
    const replay = await manager.retryFailedJob('job-orig', 'user-1');

    expect(replay.idempotent_replay).toBe(true);
    expect(replay.job_id).toBe(firstResponse.job_id);
    expect(replay.retry_scope).toBe('TARGETED');
    expect(prisma.collectionJob.create).toHaveBeenCalledTimes(1);
    expect(rss.fetchWithState).toHaveBeenCalledTimes(1);
  });

  it('empêche deux retries concurrents de créer ou exécuter deux jobs', async () => {
    const original = {
      id: 'job-orig', collection_plan_id: 'plan-1', status: 'FAILED',
      logs: { sources: [{ source_id: 'source-ko', status: 'FAILED' }] },
    };
    let child: any = null;
    let successfulInserts = 0;
    const { manager, prisma, rss } = buildManager({
      collectionJob: {
        create: jest.fn(async ({ data }: any) => {
          if (child) {
            const uniqueError: any = new Error('unique retry key');
            uniqueError.code = 'P2002';
            throw uniqueError;
          }
          successfulInserts++;
          child = { id: 'job-concurrent', status: 'PENDING', logs: data.logs };
          return child;
        }),
        findUnique: jest.fn(async ({ where }: any) =>
          where.retry_idempotency_key ? child : original,
        ),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn(async ({ where, data }: any) => {
          if (child && where.id === child.id) {
            if (data.status) child.status = data.status;
            if (data.logs) child.logs = data.logs;
          }
          return {};
        }),
      },
    });
    configurePlan(prisma, twoSourcePlan());
    rss.fetchWithState.mockResolvedValue({ items: [], notModified: false, etag: null, lastModified: null });

    const results = await Promise.all([
      manager.retryFailedJob('job-orig', 'user-1'),
      manager.retryFailedJob('job-orig', 'user-1'),
    ]);

    expect(results.map((result) => result.job_id)).toEqual(['job-concurrent', 'job-concurrent']);
    expect(successfulInserts).toBe(1);
    expect(rss.fetchWithState).toHaveBeenCalledTimes(1);
    expect(results.every((result) => result.retry_scope === 'TARGETED')).toBe(true);
  });

  it('vérifie l’accès organisationnel avant le statut et avant toute recherche de retry', async () => {
    const { manager, prisma, orgAccess } = buildManager({
      collectionJob: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-done', collection_plan_id: 'plan-1', status: 'DONE', logs: {},
        }),
      },
    });
    prisma.collectionPlan.findUnique.mockResolvedValue({
      hypothesis: { axis: { objective: { project_id: 'tenant-project' } } },
    });
    orgAccess.assertProjectWrite.mockRejectedValue(new Error('forbidden tenant'));

    await expect(manager.retryFailedJob('job-done', 'user-other-tenant')).rejects.toThrow('forbidden tenant');
    expect(orgAccess.assertProjectWrite).toHaveBeenCalledWith('tenant-project', 'user-other-tenant');
    expect(prisma.collectionJob.findFirst).not.toHaveBeenCalled();
    expect(prisma.collectionJob.create).not.toHaveBeenCalled();
  });

  it('refuse un job DONE sans trace d’échec', async () => {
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
    prisma.collectionPlan.findUnique.mockResolvedValue({
      hypothesis: { axis: { objective: { project_id: 'proj-1' } } },
    });
    await expect(manager.retryFailedJob('job-done', 'user-1')).rejects.toThrow(
      /aucun échec/,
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


describe('CollectionManager CH-1A — contenu modifié et méthodes API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function rssPlan() {
    return {
      id: 'plan-1',
      frequency: 'DAILY',
      sources: [
        {
          id: 'source-rss',
          source_label: 'RSS test',
          source_type: 'RSS',
          source_url: 'https://example.test/feed.xml',
          metadata: {},
        },
      ],
      keywords: [],
      hypothesis: {
        hypothesis_perimeters: [],
        axis: {
          objective: {
            project_id: 'proj-1',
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

  it('P0 : même GUID/URL, contenu modifié -> update de l’occurrence, updated=1, duplicates=0', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(rssPlan());
    const crypto = require('crypto');
    const previousSha = crypto.createHash('sha256').update('Ancien contenu de l’article.').digest('hex');
    prisma.rawItem.findUnique.mockResolvedValue({
      id: 'raw-1',
      metadata: { content_sha256: previousSha, collection_job_id: 'job-old' },
    });
    (rss.fetchWithState as jest.Mock).mockResolvedValue({
      items: [
        {
          title: 'Article corrigé',
          url: 'https://example.test/a1',
          content: 'Nouveau contenu corrigé de l’article.',
          contentHash: 'hash-a1',
          guid: 'a1',
          publishedAt: null,
          publishedAtRaw: null,
        },
      ],
      notModified: false,
      etag: '"v2"',
      lastModified: null,
    });

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.updated).toBe(1);
    expect(result.duplicates).toBe(0);
    expect(result.collected).toBe(0);
    expect(prisma.rawItem.update).toHaveBeenCalledTimes(1);
    expect(prisma.rawItem.create).not.toHaveBeenCalled();
    const updateArg = prisma.rawItem.update.mock.calls[0][0];
    expect(updateArg.where).toEqual({ id: 'raw-1' });
    expect(updateArg.data.content_raw).toBe('Nouveau contenu corrigé de l’article.');
    expect(updateArg.data.metadata.previous_content_sha256).toBe(previousSha);
    expect(updateArg.data.metadata.previous_collection_job_id).toBe('job-old');
    expect(updateArg.data.metadata.content_updated_at).toBeTruthy();
    const logs = lastJobLogs(prisma);
    expect(logs.updated).toBe(1);
    expect(logs.sources[0].updated).toBe(1);
  });

  it('P0 : même contenu -> doublon réel, aucune mise à jour', async () => {
    const { manager, prisma, rss } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(rssPlan());
    const crypto = require('crypto');
    const sameSha = crypto.createHash('sha256').update('contenu identique.').digest('hex');
    prisma.rawItem.findUnique.mockResolvedValue({
      id: 'raw-1',
      metadata: { content_sha256: sameSha, collection_job_id: 'job-old' },
    });
    (rss.fetchWithState as jest.Mock).mockResolvedValue({
      items: [
        {
          title: 'Article inchangé',
          url: 'https://example.test/a1',
          content: 'Contenu identique.',
          contentHash: 'hash-a1',
          guid: 'a1',
          publishedAt: null,
          publishedAtRaw: null,
        },
      ],
      notModified: false,
      etag: '"v2"',
      lastModified: null,
    });
    prisma.rawItem.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002', meta: { target: ['project_id', 'hash'] } }),
    );

    const result = await manager.runCollectionPlan('plan-1', 'user-1');

    expect(result.updated).toBe(0);
    expect(result.duplicates).toBe(1);
    expect(prisma.rawItem.update).not.toHaveBeenCalled();
  });

  it('P1 : méthode API arbitraire retombe sur GET, headers sensibles filtrés', async () => {
    const { manager, prisma } = buildManager();
    prisma.collectionPlan.findUnique.mockResolvedValue(
      planFixture({
        metadata: {
          api_method: 'DELETE',
          api_headers: {
            'X-Ok': 'oui',
            Host: 'evil.example',
            'Content-Length': '999',
            'X-Bad\r\nInjected': 'non',
          },
          api_pagination: { mode: 'NONE' },
        },
      }),
    );
    (mockedAxios.request as jest.Mock).mockResolvedValue({
      data: { items: [{ id: 1, title: 'A' }] },
    });

    await manager.runCollectionPlan('plan-1', 'user-1');

    expect(mockedAxios.request).toHaveBeenCalledTimes(1);
    const cfg = (mockedAxios.request as jest.Mock).mock.calls[0][0];
    expect(cfg.method).toBe('GET');
    expect(cfg.headers['X-Ok']).toBe('oui');
    expect(cfg.headers.Host).toBeUndefined();
    expect(cfg.headers['Content-Length']).toBeUndefined();
  });
});

