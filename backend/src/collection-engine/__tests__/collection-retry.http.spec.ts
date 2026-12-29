import { BadRequestException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
const request = require('supertest');
import { CollectionController } from '../collection.controller';
import { CollectionManager } from '../collection.manager';
import { CollectionSimulationService } from '../collection-simulation.service';
import { ExternalSourcesService } from '../connectors/external-sources.service';
import { ExternalIngestionService } from '../connectors/external-ingestion.service';
import { ConnectedAccountsService } from '../connectors/connected-accounts.service';
import { JwtAuthGuard } from '../../auth/jwt.guard';
import { OrgAccessService } from '../../common/org-access.service';

describe('Collection retry HTTP integration', () => {
  let app: INestApplication;
  const manager = {
    retryFailedJob: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CollectionController],
      providers: [
        { provide: CollectionManager, useValue: manager },
        { provide: CollectionSimulationService, useValue: {} },
        { provide: ExternalSourcesService, useValue: {} },
        { provide: ExternalIngestionService, useValue: {} },
        { provide: ConnectedAccountsService, useValue: {} },
        { provide: OrgAccessService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: any) {
          context.switchToHttp().getRequest().user = { userId: 'user-http' };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => jest.clearAllMocks());

  it('retourne le job de retry et son scope sur POST /collection-jobs/:jobId/retry', async () => {
    manager.retryFailedJob.mockResolvedValue({
      message: 'Relance ciblée terminée',
      job_id: 'job-retry',
      status: 'PARTIAL',
      retry_scope: 'TARGETED',
      retry_source_ids: ['source-1'],
      omitted_source_ids: ['source-deleted'],
      collected: 2,
      duplicates: 0,
      failed: 1,
    });

    const response = await request(app.getHttpServer())
      .post('/collection-jobs/job-orig/retry')
      .expect(201);

    expect(manager.retryFailedJob).toHaveBeenCalledWith('job-orig', 'user-http');
    expect(response.body).toMatchObject({
      job_id: 'job-retry',
      status: 'PARTIAL',
      retry_scope: 'TARGETED',
      retry_source_ids: ['source-1'],
      omitted_source_ids: ['source-deleted'],
    });
  });

  it('restitue le détail structuré quand la source a disparu du plan', async () => {
    manager.retryFailedJob.mockRejectedValueOnce(
      new BadRequestException({
        message: 'Aucune source ciblée ne fait encore partie du plan.',
        retry_scope: 'TARGETED',
        retried_source_ids: [],
        omitted_source_ids: ['source-deleted'],
      }),
    );

    const response = await request(app.getHttpServer())
      .post('/collection-jobs/job-orig/retry')
      .expect(400);

    expect(response.body).toMatchObject({
      retry_scope: 'TARGETED',
      retried_source_ids: [],
      omitted_source_ids: ['source-deleted'],
    });
  });
});
