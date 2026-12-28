import { CollectionPlansService } from '../collection-plans.service';
import { SecretsCipher } from '../../common/secrets-cipher';
import * as crypto from 'crypto';

/**
 * P0-B (mesure immédiate sans migration) : les réponses de création et de
 * modification de source API ne doivent jamais exposer `api_key` ni
 * `api_headers`, tandis que le connecteur continue de lire la valeur stockée.
 */
describe('P0-B — masquage des secrets dans les réponses de sources', () => {
  const SECRET = 'sk-test-never-exposed-123456';
  const HEADERS = { Authorization: `Bearer ${SECRET}` };
  const NEW_SECRET = 'sk-test-replacement-7890';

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

  it('replaceSourceSecret : rejette un secret vide sans écriture', async () => {
    await expect(
      service.replaceSourceSecret('plan-1', 'src-1', 'user-1', { new_secret: '   ' }),
    ).rejects.toThrow(/nouveau secret/i);
    expect(prisma.collectionPlanSource.update).not.toHaveBeenCalled();
  });

  it('replaceSourceSecret : chiffre le nouveau secret et ne retourne ni ancien ni nouveau', async () => {
    const cipher = new SecretsCipher({
      activeKid: 'k-test',
      keys: { 'k-test': crypto.randomBytes(32) },
    });
    const secureService = new CollectionPlansService(prisma, orgAccess, () => cipher);

    const result: any = await secureService.replaceSourceSecret('plan-1', 'src-1', 'user-1', {
      new_secret: NEW_SECRET,
    });

    const persisted = prisma.collectionPlanSource.update.mock.calls.at(-1)[0].data.metadata;
    expect(persisted.api_key).toBeUndefined();
    expect(persisted.api_headers).toBeUndefined();
    expect(persisted.api_secret_encrypted).toBeDefined();
    expect(persisted.api_secret_encrypted.v).toBe(1);
    expect(JSON.stringify(persisted)).not.toContain(NEW_SECRET);
    expect(JSON.stringify(persisted)).not.toContain(SECRET);
    expect(cipher.decrypt(persisted.api_secret_encrypted, 'src-1')).toContain(NEW_SECRET);

    expect(result.metadata.api_secret_encrypted).toBeUndefined();
    expect(result.metadata.has_api_key).toBe(true);
    expect(JSON.stringify(result)).not.toContain(NEW_SECRET);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it('replaceSourceSecret : un lecteur (sans droit d’écriture) ne peut pas écrire', async () => {
    const readerOrgAccess: any = {
      assertProjectWrite: jest.fn(async () => {
        throw new Error('Accès en lecture seule');
      }),
      assertProjectRead: jest.fn(async () => ({})),
    };
    const readerService = new CollectionPlansService(prisma, readerOrgAccess);

    await expect(
      readerService.replaceSourceSecret('plan-1', 'src-1', 'reader-1', { new_secret: NEW_SECRET }),
    ).rejects.toThrow(/lecture seule/i);
    expect(prisma.collectionPlanSource.update).not.toHaveBeenCalled();
  });

  describe('fail-closed en production (CH-2A durcissement)', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalMasterKey = process.env.VEILLE_SECRETS_MASTER_KEY;

    afterEach(() => {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      if (originalMasterKey === undefined) delete process.env.VEILLE_SECRETS_MASTER_KEY;
      else process.env.VEILLE_SECRETS_MASTER_KEY = originalMasterKey;
    });

    it('production sans VEILLE_SECRETS_MASTER_KEY : replaceSourceSecret refuse sans écriture en clair', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.VEILLE_SECRETS_MASTER_KEY;
      const prodService = new CollectionPlansService(prisma, orgAccess);

      await expect(
        prodService.replaceSourceSecret('plan-1', 'src-1', 'user-1', { new_secret: NEW_SECRET }),
      ).rejects.toThrow(/Chiffrement des secrets API non configuré/i);
      expect(prisma.collectionPlanSource.update).not.toHaveBeenCalled();
    });

    it('production avec clé invalide : addSource avec secret refuse sans création', async () => {
      process.env.NODE_ENV = 'production';
      process.env.VEILLE_SECRETS_MASTER_KEY = 'not-a-valid-key';
      const prodService = new CollectionPlansService(prisma, orgAccess);

      await expect(
        prodService.addSource('plan-1', 'user-1', {
          source_type: 'API',
          source_label: 'API externe',
          source_url: 'https://api.example.test/feed',
          api_key: SECRET,
        }),
      ).rejects.toThrow(/Chiffrement des secrets API non configuré/i);
      expect(prisma.collectionPlanSource.create).not.toHaveBeenCalled();
    });

    it('hors production sans clé : le repli développement existant reste inchangé', async () => {
      process.env.NODE_ENV = 'test';
      delete process.env.VEILLE_SECRETS_MASTER_KEY;
      const devService = new CollectionPlansService(prisma, orgAccess);

      const result: any = await devService.replaceSourceSecret('plan-1', 'src-1', 'user-1', {
        new_secret: NEW_SECRET,
      });

      expect(prisma.collectionPlanSource.update).toHaveBeenCalled();
      expect(result.metadata.has_api_key).toBe(true);
      expect(JSON.stringify(result)).not.toContain(NEW_SECRET);
    });
  });
});
