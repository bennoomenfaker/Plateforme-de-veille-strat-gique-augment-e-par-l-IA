import { ForbiddenException, INestApplication } from '@nestjs/common';
const request = require('supertest');
import { EtlController } from '../../etl/etl.controller';
import { EtlService } from '../../etl/etl.service';
import { CollectionController } from '../collection.controller';
import { CollectionManager } from '../collection.manager';
import { CollectionSimulationService } from '../collection-simulation.service';
import { ExternalSourcesService } from '../connectors/external-sources.service';
import { ExternalIngestionService } from '../connectors/external-ingestion.service';
import { ConnectedAccountsService } from '../connectors/connected-accounts.service';
import { JwtAuthGuard } from '../../auth/jwt.guard';
import { SuperAdminGuard } from '../../auth/super-admin.guard';
import { OrgAccessService } from '../../common/org-access.service';

/**
 * P0-A — preuve HTTP que `POST /etl/collect/project/:id` passe uniquement par
 * `CollectionManager.startCollection`, sans collision avec l'ETL legacy.
 *
 * L'ordre d'enregistrement des contrôleurs reprend celui de `AppModule`
 * (`EtlModule` avant `CollectionEngineModule`). Aucune base de données requise :
 * les dépendances sont des doubles, seul le transport HTTP et le routage réel
 * de Nest/Express sont exercés.
 */
describe('P0-A — route HTTP collecte par projet (sans collision)', () => {
  let app: INestApplication;
  let currentUser: { userId: string; role?: string };

  const etlService = {
    collectAllSources: jest.fn(async () => ({
      collected: 1,
      skipped: 0,
      errors: 0,
    })),
    collectByProject: jest.fn(async () => ({
      collected: 1,
      skipped: 0,
      errors: 0,
    })),
    collectSource: jest.fn(),
    getSourceProjectId: jest.fn(),
    getRawDataByProject: jest.fn(async (projectId: string) => ({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
    })),
  };

  // Dans le vrai `CollectionManager.startCollection`, le contrôle
  // `assertProjectWrite` précède toute lecture/écriture : le double le reproduit
  // pour exercer le chemin RBAC complet au niveau HTTP.
  const collectionManager = {
    startCollection: jest.fn(async (projectId: string, userId: string) => {
      await orgAccess.assertProjectWrite(projectId, userId);
      return {
        collected: 2,
        duplicates: 1,
        failed: 0,
        projectId,
        userId,
      };
    }),
    runCollectionPlan: jest.fn(),
    getPlanProjectId: jest.fn(),
    getJobsByPlan: jest.fn(),
    getJobProjectId: jest.fn(),
    getJobById: jest.fn(),
    getRawItemsByPlan: jest.fn(),
    getRawItemsByProject: jest.fn(),
  };

  const orgAccess = {
    assertProjectWrite: jest.fn(async (projectId: string, userId: string) => {
      if (projectId === 'forbidden-project') {
        throw new ForbiddenException('Accès refusé au projet');
      }
    }),
    assertProjectRead: jest.fn(async () => {}),
  };

  beforeAll(async () => {
    const { Test } = require('@nestjs/testing');
    const moduleRef = await Test.createTestingModule({
      controllers: [EtlController, CollectionController],
      providers: [
        { provide: EtlService, useValue: etlService },
        { provide: CollectionManager, useValue: collectionManager },
        { provide: CollectionSimulationService, useValue: {} },
        { provide: ExternalSourcesService, useValue: { getCatalog: jest.fn() } },
        { provide: ExternalIngestionService, useValue: {} },
        { provide: ConnectedAccountsService, useValue: {} },
        { provide: OrgAccessService, useValue: orgAccess },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          context.switchToHttp().getRequest().user = currentUser;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    currentUser = { userId: 'user-1' };
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it('POST /etl/collect/project/:id est servi par CollectionManager.startCollection (pas EtlService)', async () => {
    const res = await request(app.getHttpServer())
      .post('/etl/collect/project/proj-A')
      .expect(201);

    expect(res.body.message).toBe('Collecte terminée avec succès');
    expect(res.body.collected).toBe(2);
    expect(collectionManager.startCollection).toHaveBeenCalledTimes(1);
    expect(collectionManager.startCollection).toHaveBeenCalledWith(
      'proj-A',
      'user-1',
    );
    expect(orgAccess.assertProjectWrite).toHaveBeenCalledWith(
      'proj-A',
      'user-1',
    );
    expect(etlService.collectByProject).not.toHaveBeenCalled();
  });

  it('applique le contrôle RBAC projet avant toute collecte', async () => {
    await request(app.getHttpServer())
      .post('/etl/collect/project/forbidden-project')
      .expect(403);

    expect(collectionManager.startCollection).toHaveBeenCalledWith(
      'forbidden-project',
      'user-1',
    );
    expect(orgAccess.assertProjectWrite).toHaveBeenCalledWith(
      'forbidden-project',
      'user-1',
    );
    expect(etlService.collectByProject).not.toHaveBeenCalled();
  });

  it('conserve les routes ETL historiques (collecte globale et lecture RawData)', async () => {
    currentUser = { userId: 'admin-1', role: 'SUPER_ADMIN' };

    await request(app.getHttpServer()).post('/etl/collect').expect(200);
    expect(etlService.collectAllSources).toHaveBeenCalledTimes(1);

    await request(app.getHttpServer())
      .get('/etl/raw-data/proj-A')
      .expect(200);
    expect(orgAccess.assertProjectRead).toHaveBeenCalledWith(
      'proj-A',
      'admin-1',
    );
    expect(etlService.getRawDataByProject).toHaveBeenCalledWith(
      'proj-A',
      1,
      20,
    );
  });

  it('EtlController n’expose plus de route collect/project/:projectId', () => {
    const { PATH_METADATA, METHOD_METADATA } = require('@nestjs/common/constants');
    const paths = Reflect.getMetadata(PATH_METADATA, EtlController.prototype.collectAll);
    expect(paths).toBe('collect');
    expect(Reflect.getMetadata(METHOD_METADATA, EtlController.prototype.collectAll)).toBe(1);
    expect((EtlController.prototype as any).collectByProject).toBeUndefined();
  });
});
