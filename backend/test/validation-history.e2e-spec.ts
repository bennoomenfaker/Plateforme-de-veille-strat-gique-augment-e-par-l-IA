import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../src/auth/jwt.strategy';
import { OrgAccessService } from '../src/common/org-access.service';
import { DecisionController } from '../src/decision/decision.controller';
import { DecisionService } from '../src/decision/decision.service';
import { PrismaService } from '../src/prisma/prisma.service';

const TEST_SECRET = 'lot9-validation-history-e2e-secret-2026-only';
const PROJECT_ID = 'lot9-project';
const OWNER_ID = 'lot9-owner';
const STRANGER_ID = 'lot9-stranger';

describe('Validation history HTTP (e2e)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let ownerToken: string;
  let strangerToken: string;

  const timestamps = {
    qualification: new Date('2026-06-03T12:00:00.000Z'),
    craap: new Date('2026-06-02T12:00:00.000Z'),
    risk: new Date('2026-06-01T12:00:00.000Z'),
  };
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({ statut: 'ACTIF' }),
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        where.id === PROJECT_ID
          ? {
              id: PROJECT_ID,
              owner_user_id: OWNER_ID,
              organisation_id: null,
              organisation: null,
            }
          : null,
      ),
    },
    documentQualificationReview: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'qualification-event',
          processed_item_id: 'document-1',
          decision: 'APPROVED',
          comment: 'Décision humaine',
          created_at: timestamps.qualification,
        },
      ]),
    },
    craapEvaluationReview: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'craap-event',
          processed_item_id: 'document-2',
          action: 'CORRECTED',
          comment: null,
          created_at: timestamps.craap,
        },
      ]),
    },
    riskHistory: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'risk-event',
          risk_id: 'risk-1',
          validation_status: 'VALIDATED',
          change_reason: 'Revue analyste',
          created_at: timestamps.risk,
        },
      ]),
    },
  };

  const previousSecret = process.env.JWT_SECRET;

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: TEST_SECRET, signOptions: { expiresIn: '1h' } }),
      ],
      controllers: [DecisionController],
      providers: [
        DecisionService,
        OrgAccessService,
        JwtStrategy,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    jwt = moduleRef.get(JwtService);
    ownerToken = await jwt.signAsync({ sub: OWNER_ID, email: 'owner@example.test' });
    strangerToken = await jwt.signAsync({ sub: STRANGER_ID, email: 'stranger@example.test' });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue({ statut: 'ACTIF' });
    prisma.documentQualificationReview.findMany.mockResolvedValue([
      {
        id: 'qualification-event',
        processed_item_id: 'document-1',
        decision: 'APPROVED',
        comment: 'Décision humaine',
        created_at: timestamps.qualification,
      },
    ]);
    prisma.craapEvaluationReview.findMany.mockResolvedValue([
      {
        id: 'craap-event',
        processed_item_id: 'document-2',
        action: 'CORRECTED',
        comment: null,
        created_at: timestamps.craap,
      },
    ]);
    prisma.riskHistory.findMany.mockResolvedValue([
      {
        id: 'risk-event',
        risk_id: 'risk-1',
        validation_status: 'VALIDATED',
        change_reason: 'Revue analyste',
        created_at: timestamps.risk,
      },
    ]);
  });

  it('répond 401 sans authentification', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${PROJECT_ID}/validation/history`)
      .expect(401);
  });

  it('répond 403 à un utilisateur authentifié sans accès au projet', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${PROJECT_ID}/validation/history`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);
  });

  it('retourne les trois journaux autorisés en ordre chronologique inverse', async () => {
    const response = await request(app.getHttpServer())
      .get(`/projects/${PROJECT_ID}/validation/history`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body.limit).toBe(100);
    expect(response.body.events.map((event: { domain: string }) => event.domain)).toEqual([
      'QUALIFICATION',
      'CRAAP',
      'RISK',
    ]);
    expect(response.body.sources).toEqual({ QUALIFICATION: 1, CRAAP: 1, RISK: 1 });
    expect(response.body.not_covered).toEqual(
      expect.arrayContaining([expect.stringMatching(/recommandations/i)]),
    );
    expect(prisma.documentQualificationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { project_id: PROJECT_ID }, take: 100 }),
    );
    expect(prisma.craapEvaluationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { project_id: PROJECT_ID }, take: 100 }),
    );
    expect(prisma.riskHistory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { project_id: PROJECT_ID }, take: 100 }),
    );
  });

  it('borne la limite HTTP à 200 événements par source', async () => {
    const response = await request(app.getHttpServer())
      .get(`/projects/${PROJECT_ID}/validation/history?limit=500`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body.limit).toBe(200);
    expect(prisma.documentQualificationReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 200 }),
    );
  });
});
