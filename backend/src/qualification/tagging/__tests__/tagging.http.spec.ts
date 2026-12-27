import 'reflect-metadata';
import { ForbiddenException, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtAuthGuard } from '../../../auth/jwt.guard';
import { OrgAccessService } from '../../../common/org-access.service';
import { TaggingController } from '../tagging.controller';
import { TaggingService } from '../tagging.service';

/**
 * P1-01 — pipeline HTTP réel (routing + DTO + ValidationPipe) sans base.
 *
 * Le service et l'accès organisation sont simulés. `ValidationPipe` reprend
 * exactement les options de `main.ts:53-64`.
 */

const request = require('supertest');

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const EVIDENCE_ID = '22222222-2222-4222-8222-222222222222';
const TAG_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';

type Role = 'PROPRIETAIRE' | 'MANAGER' | 'EQUIPE_VEILLE' | 'LECTEUR';

describe('TaggingController — DTO, provenance et RBAC (P1-01, sans base)', () => {
  let app: INestApplication;
  let currentRole: Role;
  let taggingMock: any;
  let orgAccessMock: any;

  const postTags = () =>
    request(app.getHttpServer()).post(
      `/projects/${PROJECT_ID}/evidences/${EVIDENCE_ID}/tags`,
    );

  const currentAccess = () => ({
    project: {
      id: PROJECT_ID,
      owner_user_id: 'another-user',
    },
    orgRole: currentRole,
    canWrite: currentRole !== 'LECTEUR',
  });

  beforeAll(async () => {
    taggingMock = {
      proposeTags: jest.fn().mockResolvedValue({ applied: [], rejected: [], skipped: [] }),
      addAnalystTags: jest.fn().mockResolvedValue({ applied: [], rejected: [], skipped: [] }),
      setTagValidation: jest.fn().mockResolvedValue({ id: TAG_ID, validated: true }),
      setEvidenceOffsets: jest.fn().mockResolvedValue({ id: EVIDENCE_ID }),
      upsertDefinition: jest.fn().mockResolvedValue({ id: 'def-1' }),
      listDefinitions: jest.fn().mockResolvedValue([]),
    };

    orgAccessMock = {
      assertProjectRead: jest.fn().mockImplementation(async () => currentAccess()),
      assertProjectWrite: jest.fn().mockImplementation(async () => {
        if (currentRole === 'LECTEUR') {
          throw new ForbiddenException('Accès en lecture seule');
        }
        return currentAccess();
      }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [TaggingController],
      providers: [
        { provide: TaggingService, useValue: taggingMock },
        { provide: OrgAccessService, useValue: orgAccessMock },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          context.switchToHttp().getRequest().user = { userId: USER_ID };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  beforeEach(() => {
    currentRole = 'PROPRIETAIRE';
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it('H1 refuse source: RULE dans un élément (400, service jamais appelé)', async () => {
    const res = await postTags().send({
      tags: [{ dimension: 'NATURE', tagValue: 'X', source: 'RULE' }],
    });
    expect(res.status).toBe(400);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H2 refuse validated: true dans un élément (400)', async () => {
    const res = await postTags().send({
      tags: [{ dimension: 'NATURE', tagValue: 'X', validated: true }],
    });
    expect(res.status).toBe(400);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H3 refuse source: ANALYST sur la route automatique (400)', async () => {
    const res = await postTags().send({
      tags: [{ dimension: 'NATURE', tagValue: 'X', source: 'ANALYST' }],
    });
    expect(res.status).toBe(400);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H4 refuse source inconnue (400)', async () => {
    const res = await postTags().send({
      tags: [{ dimension: 'NATURE', tagValue: 'X', source: 'INCONNU' }],
    });
    expect(res.status).toBe(400);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H4bis refuse une propriété imbriquée inconnue (400)', async () => {
    const res = await postTags().send({
      tags: [{ dimension: 'NATURE', tagValue: 'X', foo: 'bar' }],
    });
    expect(res.status).toBe(400);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H4ter refuse une dimension inconnue et confidence > 1 (400)', async () => {
    const badDimension = await postTags().send({
      tags: [{ dimension: 'XXX', tagValue: 'X' }],
    });
    expect(badDimension.status).toBe(400);
    const badConfidence = await postTags().send({
      tags: [{ dimension: 'NATURE', tagValue: 'X', confidence: 1.2 }],
    });
    expect(badConfidence.status).toBe(400);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H5 accepte un corps valide et transmet des propositions sans source ni validated', async () => {
    const res = await postTags().send({
      tags: [{ dimension: 'NATURE', tagValue: 'X', confidence: 0.5 }],
      requireDefinition: true,
      strict: false,
    });
    expect([200, 201]).toContain(res.status);
    expect(taggingMock.proposeTags).toHaveBeenCalledTimes(1);
    const proposals = taggingMock.proposeTags.mock.calls[0][2];
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).not.toHaveProperty('source');
    expect(proposals[0]).not.toHaveProperty('validated');
  });

  it('H5bis refuse `tags: []` (400)', async () => {
    const res = await postTags().send({ tags: [] });
    expect(res.status).toBe(400);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H6 refuse une propriété inconnue à la racine (400)', async () => {
    const res = await postTags().send({
      tags: [{ dimension: 'NATURE', tagValue: 'X' }],
      foo: 'bar',
    });
    expect(res.status).toBe(400);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H7 refuse la route analyste à un LECTEUR (403, service jamais appelé)', async () => {
    currentRole = 'LECTEUR';
    const res = await request(app.getHttpServer())
      .post(`/projects/${PROJECT_ID}/evidences/${EVIDENCE_ID}/tags/analyst`)
      .send({ tags: [{ dimension: 'NATURE', tagValue: 'X' }] });
    expect(res.status).toBe(403);
    expect(taggingMock.addAnalystTags).not.toHaveBeenCalled();
  });

  it('H8 autorise EQUIPE_VEILLE à ajouter une étiquette analyste', async () => {
    currentRole = 'EQUIPE_VEILLE';
    const res = await request(app.getHttpServer())
      .post(`/projects/${PROJECT_ID}/evidences/${EVIDENCE_ID}/tags/analyst`)
      .send({ tags: [{ dimension: 'NATURE', tagValue: 'X' }] });
    expect([200, 201]).toContain(res.status);
    expect(taggingMock.addAnalystTags).toHaveBeenCalledTimes(1);
    expect(taggingMock.proposeTags).not.toHaveBeenCalled();
  });

  it('H8bis refuse source/validated sur la route analyste (400)', async () => {
    const res = await request(app.getHttpServer())
      .post(`/projects/${PROJECT_ID}/evidences/${EVIDENCE_ID}/tags/analyst`)
      .send({ tags: [{ dimension: 'NATURE', tagValue: 'X', validated: true }] });
    expect(res.status).toBe(400);
    expect(taggingMock.addAnalystTags).not.toHaveBeenCalled();
  });

  it('H9 refuse un PATCH de validation sans corps (400)', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/projects/${PROJECT_ID}/tags/${TAG_ID}/validation`)
      .send({});
    expect(res.status).toBe(400);
    expect(taggingMock.setTagValidation).not.toHaveBeenCalled();
  });

  it('H10 refuse la validation à EQUIPE_VEILLE (option A → 403)', async () => {
    currentRole = 'EQUIPE_VEILLE';
    const res = await request(app.getHttpServer())
      .patch(`/projects/${PROJECT_ID}/tags/${TAG_ID}/validation`)
      .send({ validated: true });
    expect(res.status).toBe(403);
    expect(taggingMock.setTagValidation).not.toHaveBeenCalled();
  });

  it('H10bis refuse la validation à LECTEUR (403)', async () => {
    currentRole = 'LECTEUR';
    const res = await request(app.getHttpServer())
      .patch(`/projects/${PROJECT_ID}/tags/${TAG_ID}/validation`)
      .send({ validated: true });
    expect(res.status).toBe(403);
    expect(taggingMock.setTagValidation).not.toHaveBeenCalled();
  });

  it('H11 autorise MANAGER à valider et transmet validated=true', async () => {
    currentRole = 'MANAGER';
    const res = await request(app.getHttpServer())
      .patch(`/projects/${PROJECT_ID}/tags/${TAG_ID}/validation`)
      .send({ validated: true });
    expect(res.status).toBe(200);
    expect(taggingMock.setTagValidation).toHaveBeenCalledWith(
      PROJECT_ID,
      TAG_ID,
      true,
    );
  });

  it('H11bis autorise PROPRIETAIRE à dévalider', async () => {
    currentRole = 'PROPRIETAIRE';
    const res = await request(app.getHttpServer())
      .patch(`/projects/${PROJECT_ID}/tags/${TAG_ID}/validation`)
      .send({ validated: false });
    expect(res.status).toBe(200);
    expect(taggingMock.setTagValidation).toHaveBeenCalledWith(
      PROJECT_ID,
      TAG_ID,
      false,
    );
  });

  it('H12 refuse pageNumber: 0 dans la localisation (400)', async () => {
    const res = await request(app.getHttpServer())
      .put(`/projects/${PROJECT_ID}/evidences/${EVIDENCE_ID}/location`)
      .send({ pageNumber: 0 });
    expect(res.status).toBe(400);
    expect(taggingMock.setEvidenceOffsets).not.toHaveBeenCalled();
  });

  it('H12bis accepte des offsets valides', async () => {
    const res = await request(app.getHttpServer())
      .put(`/projects/${PROJECT_ID}/evidences/${EVIDENCE_ID}/location`)
      .send({ paragraphIndex: 2, charStart: 0, charEnd: 12, pageNumber: 1 });
    expect(res.status).toBe(200);
    expect(taggingMock.setEvidenceOffsets).toHaveBeenCalledTimes(1);
  });
});
