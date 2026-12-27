import { CollectionPlansService } from '../collection-plans.service';

/**
 * P0-B (mesure immédiate sans migration) : les réponses de création et de
 * modification de source API ne doivent jamais exposer `api_key` ni
 * `api_headers`, tandis que le connecteur continue de lire la valeur stockée.
 */
describe('P0-B — masquage des secrets dans les réponses de sources', () => {
  const SECRET = 'sk-test-never-exposed-123456';
  const HEADERS = { Authorization: `Bearer ${SECRET}` };

  const storedSource = {
    id: 'src-1',
    collection_plan_id: 'plan-1',
    source_type: 'API',
    source_label: 'API externe',
    source_url: 'https://api.example.test/feed',
    frequency: 'DAILY',
    metadata: {
      api_key: SECRET,
      api_method: 'GET',
      api_headers: HEADERS,
    },
  };

  const prisma: any = {
    projectHypothesis: {
      findUnique: jest.fn(async () => ({
        id: 'hyp-1',
        axis: { objective: { project: { id: 'proj-1' } } },
      })),
    },
    collectionPlan: {
      findUnique: jest.fn(async () => ({
        id: 'plan-1',
        hypothesis_id: 'hyp-1',
      })),
    },
    collectionPlanSource: {
      create: jest.fn(async ({ data }: any) => ({
        id: 'src-1',
        ...data,
      })),
      findUnique: jest.fn(async () => storedSource),
      update: jest.fn(async ({ data }: any) => ({
        ...storedSource,
        ...data,
      })),
    },
    userActivityLog: { create: jest.fn(async () => ({})) },
  };

  const orgAccess: any = {
    assertProjectWrite: jest.fn(async () => ({})),
    assertProjectRead: jest.fn(async () => ({})),
  };

  let service: CollectionPlansService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CollectionPlansService(prisma, orgAccess);
  });

  it('addSource : la clé est stockée pour le connecteur mais absente de la réponse', async () => {
    const result: any = await service.addSource('plan-1', 'user-1', {
      source_type: 'API',
      source_label: 'API externe',
      source_url: 'https://api.example.test/feed',
      api_key: SECRET,
      api_headers: HEADERS,
    });

    expect(result.metadata.api_key).toBeUndefined();
    expect(result.metadata.api_headers).toBeUndefined();
    expect(result.metadata.has_api_key).toBe(true);
    expect(JSON.stringify(result)).not.toContain(SECRET);

    // Compatibilité connecteur : la valeur brute est bien persistée en base.
    expect(prisma.collectionPlanSource.create.mock.calls[0][0].data.metadata.api_key).toBe(SECRET);
  });

  it('updateSource : la clé existante est conservée en base et masquée dans la réponse', async () => {
    const result: any = await service.updateSource('plan-1', 'src-1', 'user-1', {
      source_label: 'API externe v2',
    });

    expect(result.metadata.api_key).toBeUndefined();
    expect(result.metadata.api_headers).toBeUndefined();
    expect(result.metadata.has_api_key).toBe(true);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(prisma.collectionPlanSource.update.mock.calls[0][0].data.metadata.api_key).toBe(SECRET);
  });
});
