import { Test } from '@nestjs/testing';
const request = require('supertest');
import { JwtAuthGuard } from '../../auth/jwt.guard';
import { OrgAccessService } from '../org-access.service';
import { CollectionController } from '../../collection-engine/collection.controller';
import { CollectionManager } from '../../collection-engine/collection.manager';
import { CollectionSimulationService } from '../../collection-engine/collection-simulation.service';
import { ExternalSourcesService } from '../../collection-engine/connectors/external-sources.service';
import { ExternalIngestionService } from '../../collection-engine/connectors/external-ingestion.service';
import { ConnectedAccountsService } from '../../collection-engine/connectors/connected-accounts.service';
import { KeywordFilter } from '../../collection-engine/filters/keyword.filter';
import { fakeDocumentExtractor } from '../../pdf-extraction/__tests__/fake-extractor';
import {
  REDACTED,
  describeConnectorError,
  sanitizeForLog,
  sanitizeText,
  sanitizeUrl,
} from '../sanitize-error';

/** Jetons purement fictifs, générés pour ces tests, sans aucun secret réel. */
const FAKE = {
  bearer: 'FAKE_BEARER_d1_9f8e7d4012',
  apiKey: 'FAKE_APIKEY_d1_55aa7711',
  clientSecret: 'FAKE_CLIENTSECRET_d1_bbcc9900',
  headerToken: 'FAKE_HEADER_d1_11223344',
};

function axiosLike(message: string, extra: Record<string, any> = {}): any {
  return {
    isAxiosError: true,
    name: 'AxiosError',
    message,
    code: 'ERR_BAD_REQUEST',
    config: {
      method: 'get',
      url: `https://api.example.test/v1/items?api_key=${FAKE.apiKey}&page=2`,
      headers: {
        Authorization: `Bearer ${FAKE.bearer}`,
        'X-Api-Key': FAKE.apiKey,
      },
      data: { client_secret: FAKE.clientSecret },
    },
    request: { headers: { Authorization: `Bearer ${FAKE.bearer}` } },
    response: {
      status: 401,
      statusText: 'Unauthorized',
      headers: {
        'x-request-id': 'req-d1-42',
        'set-cookie': `session=${FAKE.headerToken}`,
      },
      data: {
        error: 'unauthorized',
        api_key: FAKE.apiKey,
        client_secret: FAKE.clientSecret,
      },
    },
    ...extra,
  };
}

function containsAnyFakeSecret(value: unknown): boolean {
  const text = JSON.stringify(value) ?? String(value);
  return Object.values(FAKE).some((secret) => text.includes(secret));
}

describe('D1 — sanitisation centrale des erreurs', () => {
  it('masque Bearer, Authorization, api_key et client_secret dans un texte', () => {
    const input =
      `Authorization: Bearer ${FAKE.bearer}; ` +
      `{"api_key":"${FAKE.apiKey}","client_secret":"${FAKE.clientSecret}"}`;
    const out = sanitizeText(input);
    expect(out).not.toContain(FAKE.bearer);
    expect(out).not.toContain(FAKE.apiKey);
    expect(out).not.toContain(FAKE.clientSecret);
    expect(out).toContain(REDACTED);
  });

  it('conserve les paramètres non sensibles et masque les paramètres sensibles d’une URL', () => {
    const out = sanitizeUrl(
      `https://api.example.test/items?api_key=${FAKE.apiKey}&page=2&access_token=${FAKE.headerToken}`,
    );
    expect(out).toContain('page=2');
    expect(out).not.toContain(FAKE.apiKey);
    expect(out).not.toContain(FAKE.headerToken);
    expect(out).toContain('api_key=[REDACTED]');
    expect(out).toContain('access_token=[REDACTED]');
  });

  it('supprime headers, config, request et data d’une erreur Axios structurée', () => {
    const summary = sanitizeForLog(axiosLike('Request failed with status code 401'));
    expect(containsAnyFakeSecret(summary)).toBe(false);
    expect(summary).toEqual(
      expect.objectContaining({
        name: 'AxiosError',
        code: 'ERR_BAD_REQUEST',
        status: 401,
        statusText: 'Unauthorized',
        method: 'GET',
        requestId: 'req-d1-42',
      }),
    );
    expect((summary as any).headers).toBeUndefined();
    expect((summary as any).config).toBeUndefined();
    expect((summary as any).data).toBeUndefined();
    expect((summary as any).url).toContain('page=2');
  });

  it('masque api_headers imbriqués et préserve l’indicateur booléen has_api_key', () => {
    const structured = {
      source: { metadata: { api_headers: { Authorization: `Bearer ${FAKE.bearer}` }, has_api_key: true } },
      cause: new Error(`échec api_key=${FAKE.apiKey}`),
    };
    const out = sanitizeForLog(structured) as any;
    expect(containsAnyFakeSecret(out)).toBe(false);
    expect(out.source.metadata.api_headers).toBe(REDACTED);
    expect(out.source.metadata.has_api_key).toBe(true);
    expect(out.cause.message).toContain(REDACTED);
  });

  it('describeConnectorError garde les informations de diagnostic sans secret', () => {
    const out = describeConnectorError(
      axiosLike(`Request failed: Authorization: Bearer ${FAKE.bearer}`),
      { source: 'API test', source_url: `https://api.example.test/x?token=${FAKE.headerToken}` },
    );
    expect(containsAnyFakeSecret(out)).toBe(false);
    expect(out).toContain('status=401');
    expect(out).toContain('code=ERR_BAD_REQUEST');
    expect(out).toContain('requestId=req-d1-42');
    expect(out).toContain('source=API test');
  });
});

const planFixture = (sources: any[]) => ({
  id: 'plan-d1',
  frequency: 'DAILY',
  sources,
  keywords: [],
  hypothesis: {
    hypothesis_perimeters: [],
    axis: {
      objective: {
        content: '',
        project_id: 'proj-d1',
        project: {
          id: 'proj-d1',
          keywords: [],
          perimeters: [],
          organisation: { members: [] },
        },
      },
    },
  },
});

function buildManagerForHttp() {
  const storedJob: any = {
    id: 'job-d1',
    collection_plan_id: 'plan-d1',
    status: 'PENDING',
    logs: {},
  };
  const prisma: any = {
    collectionPlan: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    collectionJob: {
      create: jest.fn().mockResolvedValue({ id: 'job-d1' }),
      update: jest.fn(async ({ data }: any) => {
        if (data.logs) storedJob.logs = data.logs;
        return (storedJob.logs = { ...storedJob.logs, ...data.logs });
      }),
      findUnique: jest.fn(async () => storedJob),
    },
    rawItem: { create: jest.fn().mockResolvedValue({}) },
  };
  const rss = { fetch: jest.fn() };
  const sourceRouter = {
    startRun: jest.fn(),
    fetchWebSource: jest.fn(),
  };
  const polite = {
    run: jest.fn(async (_url: string, fn: () => unknown) => fn()),
    httpAgent: jest.fn(),
    httpsAgent: jest.fn(),
  };
  const manager = new CollectionManager(
    prisma,
    rss as any,
    {} as any,
    {} as any,
    sourceRouter as any,
    new KeywordFilter(),
    { assertProjectWrite: jest.fn().mockResolvedValue(undefined) } as any,
    fakeDocumentExtractor(),
    { delete: jest.fn().mockResolvedValue(undefined) } as any,
    polite as any,
  );
  return { manager, prisma, rss, sourceRouter, polite, storedJob };
}

describe('D1 — connecteur API, logs et réponse HTTP', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('ne laisse aucun secret dans les logs ni dans les logs de job renvoyés par HTTP', async () => {
    const { manager, prisma, rss, sourceRouter, polite, storedJob } =
      buildManagerForHttp();
    const warn = jest.spyOn((manager as any).logger, 'warn');
    const error = jest.spyOn((manager as any).logger, 'error');

    prisma.collectionPlan.findUnique.mockResolvedValue(
      planFixture([
        {
          id: 'src-d1',
          source_label: 'API secrète',
          source_type: 'RSS',
          source_url: `https://api.example.test/feed?api_key=${FAKE.apiKey}&topic=ai`,
          metadata: {
            api_key: FAKE.apiKey,
            api_headers: { Authorization: `Bearer ${FAKE.headerToken}` },
          },
        },
      ]),
    );

    // Erreur initiale : Bearer + api_key ; erreur de retry : client_secret.
    rss.fetch
      .mockRejectedValueOnce(
        axiosLike(`Request failed: Authorization: Bearer ${FAKE.bearer}`),
      )
      .mockRejectedValueOnce(
        axiosLike(
          `Retry failed with api_key=${FAKE.apiKey} and client_secret=${FAKE.clientSecret}`,
        ),
      );
    sourceRouter.fetchWebSource.mockResolvedValue({ items: [], provenance: null });

    await manager.runCollectionPlan('plan-d1', 'user-d1');

    const allLogs = [
      ...warn.mock.calls.map((c) => c.join(' ')),
      ...error.mock.calls.map((c) => c.join(' ')),
    ];
    expect(allLogs.length).toBeGreaterThanOrEqual(2);
    expect(containsAnyFakeSecret(allLogs)).toBe(false);
    expect(allLogs.join(' ')).toContain('status=401');
    expect(allLogs.join(' ')).toContain('topic=ai');
    expect(containsAnyFakeSecret(storedJob.logs)).toBe(false);

    const moduleRef = await Test.createTestingModule({
      controllers: [CollectionController],
      providers: [
        { provide: CollectionManager, useValue: manager },
        { provide: CollectionSimulationService, useValue: {} },
        { provide: ExternalSourcesService, useValue: { getCatalog: jest.fn() } },
        { provide: ExternalIngestionService, useValue: {} },
        { provide: ConnectedAccountsService, useValue: {} },
        { provide: OrgAccessService, useValue: { assertProjectRead: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          context.switchToHttp().getRequest().user = { userId: 'user-d1' };
          return true;
        },
      })
      .compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    const response = await request(app.getHttpServer()).get('/collection-jobs/job-d1');
    expect(response.status).toBe(200);
    expect(containsAnyFakeSecret(response.body)).toBe(false);
    expect(response.body.logs.sources[0].errors).toBe(1);
    expect(response.body.logs.sources[0].error).toContain('status=401');
    await app.close();
    expect(polite.run).not.toHaveBeenCalled();
  });
});
