import { readFileSync } from 'fs';
import { resolve } from 'path';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Test 12 — smoke HTTP réel (routing + JWT + authorisation).
 *
 * Monte uniquement `QualificationController` dans une application Nest avec la
 * vraie `JwtStrategy`, puis interroge les routes par HTTP (supertest). Les tests
 * précédents appellent le controller directement : celui-ci vérifie que les
 * décorateurs de route, le guard et le pipeline HTTP sont correctement câblés.
 *
 * Base locale uniquement ; fixtures préfixées et supprimées en `afterAll`.
 */
function resolveTestDatabaseUrl(): string | null {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  try {
    const envPath = resolve(__dirname, '../../../.env.dev');
    const content = readFileSync(envPath, 'utf8');
    const line = content
      .split(/\r?\n/)
      .find((entry) => entry.trim().startsWith('DATABASE_URL='));
    if (!line) return null;
    let url = line
      .slice(line.indexOf('=') + 1)
      .trim()
      .replace(/^"|"$/g, '');
    url = url.replace('@db:5432', '@127.0.0.1:5434');
    return url;
  } catch {
    return null;
  }
}

const databaseUrl = resolveTestDatabaseUrl();
const describeDatabase = databaseUrl ? describe : describe.skip;
const TEST_SECRET = 't12-http-secret-'.padEnd(48, 'y');

describeDatabase('12. HTTP — routes et JWT de qualification', () => {
  const runId = `t12-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectId = `${runId}-project`;

  let app: INestApplication;
  let prisma: PrismaClient;
  let request: any;
  let jwt: any;
  let ownerToken: string;
  let strangerToken: string;
  let itemId: string;

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_SECRET;

    // Imports dynamiques : le secret JWT doit être défini avant l'instanciation
    // de `JwtStrategy` et l'évaluation de `JwtModule.register`.
    const { Test } = require('@nestjs/testing');
    const { PassportModule } = require('@nestjs/passport');
    const { JwtModule } = require('@nestjs/jwt');
    request = require('supertest');
    jwt = require('jsonwebtoken');
    const { QualificationController } = require('../qualification.controller');
    const { QualificationService } = require('../qualification.service');
    const { QualificationReviewService } = require('../qualification-review.service');
    const { QualificationExplainabilityService } = require('../qualification-explainability.service');
    const { JwtStrategy } = require('../../auth/jwt.strategy');
    const { OrgAccessService } = require('../../common/org-access.service');

    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();
    const prismaService = prisma as unknown as PrismaService;

    const owner = await prisma.user.create({
      data: {
        nom: `T12 owner ${runId}`,
        email: `${runId}-owner@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'ORGANISATION',
      },
    });
    const stranger = await prisma.user.create({
      data: {
        nom: `T12 stranger ${runId}`,
        email: `${runId}-stranger@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'INDIVIDUEL',
      },
    });

    await prisma.project.create({
      data: {
        id: projectId,
        nom: `T12 projet ${runId}`,
        keywords: [],
        owner_user_id: owner.id,
        qualification_config: { auto_exclude: false },
      },
    });
    await prisma.projectKeyword.create({
      data: {
        project_id: projectId,
        phrase: 'acquisition',
        normalized_phrase: 'acquisition',
        group: 'REQUIRED',
        weight: 1,
        language: 'fr',
        aliases: [],
        match_mode: 'WORD',
        source: 'MANUAL',
        is_active: true,
      },
    });
    await prisma.projectPerimeter.create({
      data: {
        project_id: projectId,
        name: 'Tunisie',
        type: 'GEOGRAPHIC',
        normalized_value: 'tunisie',
        aliases: [],
        iso_code: 'TN',
        is_active: true,
      },
    });

    const raw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: 't12-plan',
        source_type: 'WEB',
        source_name: 'Source T12',
        article_url: 'https://example.test/t12/article',
        title: 'Acquisition en Tunisie',
        content_raw: 'Une acquisition est annoncée en Tunisie.',
        hash: `${runId}-raw`,
      },
    });
    const item = await prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        title: 'Acquisition en Tunisie',
        content_clean:
          'Une acquisition est annoncée en Tunisie dans le tourisme.',
        content_excerpt: 'Une acquisition est annoncée en Tunisie.',
        language: 'fr',
        source_type: 'WEB',
        source_name: 'Source T12',
        article_url: 'https://example.test/t12/article',
      },
    });
    itemId = item.id;

    const payload = (userId: string, email: string) => ({
      sub: userId,
      email,
      role: 'USER',
    });
    ownerToken = jwt.sign(payload(owner.id, owner.email), TEST_SECRET, {
      expiresIn: '1h',
    });
    strangerToken = jwt.sign(
      payload(stranger.id, stranger.email),
      TEST_SECRET,
      {
        expiresIn: '1h',
      },
    );

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: TEST_SECRET }),
      ],
      controllers: [QualificationController],
      providers: [
        QualificationService,
        QualificationReviewService,
        QualificationExplainabilityService,
        OrgAccessService,
        JwtStrategy,
        { provide: PrismaService, useValue: prismaService },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (!prisma) return;
    await prisma.documentQualification.deleteMany({
      where: { project_id: projectId },
    });
    await prisma.rawItem.deleteMany({ where: { project_id: projectId } });
    await prisma.projectKeyword.deleteMany({
      where: { project_id: projectId },
    });
    await prisma.projectPerimeter.deleteMany({
      where: { project_id: projectId },
    });
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { owner_user_id: true },
    });
    await prisma.project.deleteMany({ where: { id: projectId } });
    if (project?.owner_user_id) {
      await prisma.user.deleteMany({ where: { id: project.owner_user_id } });
    }
    await prisma.user.deleteMany({
      where: { email: { startsWith: `${runId}-` } },
    });
    await prisma.$disconnect();
  });

  it('refuse une requête sans jeton (401)', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${projectId}/qualifications`)
      .expect(401);
  });

  it('refuse un utilisateur étranger au projet (403)', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${projectId}/qualifications`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);
  });

  it('liste vide au départ, puis qualification et lecture (200/201)', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${projectId}/qualifications`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200)
      .expect((res: any) => {
        expect(res.body.total).toBe(0);
      });

    const qualified = await request(app.getHttpServer())
      .post(`/projects/${projectId}/processed-items/${itemId}/qualify`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(qualified.body.created).toBe(true);
    expect(qualified.body.qualification.decision).toBe('KEEP');

    await request(app.getHttpServer())
      .get(`/projects/${projectId}/qualifications`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200)
      .expect((res: any) => {
        expect(res.body.total).toBe(1);
        expect(res.body.data[0].processed_item_id).toBe(itemId);
      });

    await request(app.getHttpServer())
      .get(`/projects/${projectId}/qualifications/summary`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200)
      .expect((res: any) => {
        expect(res.body.counts.KEEP).toBe(1);
      });

    const detail = await request(app.getHttpServer())
      .get(
        `/projects/${projectId}/qualifications/${qualified.body.qualification.id}`,
      )
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(detail.body.history_count).toBe(1);
    expect(detail.body.qualification).toHaveProperty('matches');
  });

  it('rejette un filtre invalide (400)', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${projectId}/qualifications?decision=MAYBE`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
  });

  it('exécute la re-qualification bornée (201) de façon idempotente', async () => {
    const first = await request(app.getHttpServer())
      .post(`/projects/${projectId}/qualifications/run`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ limit: 10 })
      .expect(201);
    expect(first.body.created).toBe(0);
    expect(first.body.selected).toBe(0);
  });
});
