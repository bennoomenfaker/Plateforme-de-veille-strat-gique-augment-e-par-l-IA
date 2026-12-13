import { readFileSync } from 'fs';
import { resolve } from 'path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { PrismaClient } from '../../../../generated/prisma';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * T-5.13 — smoke HTTP réel de la configuration éditable.
 *
 * Vérifie le câblage complet : routes, ValidationPipe, JWT, contrôle d'accès
 * projet et scoping inter-projets. Base locale uniquement, fixtures préfixées
 * et supprimées en `afterAll`.
 */
function resolveTestDatabaseUrl(): string | null {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  try {
    const envPath = resolve(__dirname, '../../../../.env.dev');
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
const TEST_SECRET = 't513-http-secret-'.padEnd(48, 'k');

describeDatabase('T-5.13 — HTTP configuration de qualification', () => {
  const runId = `t513-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectA = `${runId}-a`;
  const projectB = `${runId}-b`;
  const orgId = `${runId}-org`;

  let app: INestApplication;
  let prisma: PrismaClient;
  let request: any;
  let ownerToken: string;
  let strangerToken: string;
  let readerToken: string;
  let keywordId: string;
  let competitorId: string;
  let hashBeforeCreate: string;

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_SECRET;

    const { Test } = require('@nestjs/testing');
    const { PassportModule } = require('@nestjs/passport');
    const { JwtModule } = require('@nestjs/jwt');
    request = require('supertest');
    const jwt = require('jsonwebtoken');
    const {
      ProjectConfigurationController,
    } = require('../project-configuration.controller');
    const {
      ProjectConfigurationService,
    } = require('../project-configuration.service');
    const { QualificationService } = require('../../qualification.service');
    const { JwtStrategy } = require('../../../auth/jwt.strategy');
    const { OrgAccessService } = require('../../../common/org-access.service');

    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();

    const owner = await prisma.user.create({
      data: {
        nom: `T513 owner ${runId}`,
        email: `${runId}-owner@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'ORGANISATION',
      },
    });
    const stranger = await prisma.user.create({
      data: {
        nom: `T513 stranger ${runId}`,
        email: `${runId}-stranger@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'INDIVIDUEL',
      },
    });
    const reader = await prisma.user.create({
      data: {
        nom: `T513 reader ${runId}`,
        email: `${runId}-reader@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'INDIVIDUEL',
      },
    });

    await prisma.organisation.create({
      data: {
        id: orgId,
        nom: `T513 org ${runId}`,
        owner_id: owner.id,
      },
    });
    await prisma.membreOrganisation.create({
      data: {
        organisation_id: orgId,
        user_id: reader.id,
        role: 'LECTEUR',
        statut: 'ACTIF',
      },
    });

    await prisma.project.create({
      data: {
        id: projectA,
        nom: `T513 projet A ${runId}`,
        keywords: [],
        owner_user_id: owner.id,
        organisation_id: orgId,
      },
    });
    await prisma.project.create({
      data: {
        id: projectB,
        nom: `T513 projet B ${runId}`,
        keywords: [],
        owner_user_id: owner.id,
      },
    });

    const token = (user: { id: string; email: string }) =>
      jwt.sign(
        { sub: user.id, email: user.email, role: 'USER' },
        TEST_SECRET,
        { expiresIn: '1h' },
      );
    ownerToken = token(owner);
    strangerToken = token(stranger);
    readerToken = token(reader);

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: TEST_SECRET }),
      ],
      controllers: [ProjectConfigurationController],
      providers: [
        ProjectConfigurationService,
        QualificationService,
        OrgAccessService,
        JwtStrategy,
        { provide: PrismaService, useValue: prisma as unknown as PrismaService },
      ],
    }).compile();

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

  afterAll(async () => {
    if (app) await app.close();
    if (!prisma) return;
    await prisma.projectKeyword.deleteMany({
      where: { project_id: { in: [projectA, projectB] } },
    });
    await prisma.competitor.deleteMany({
      where: { project_id: { in: [projectA, projectB] } },
    });
    await prisma.project.deleteMany({
      where: { id: { in: [projectA, projectB] } },
    });
    await prisma.membreOrganisation.deleteMany({
      where: { organisation_id: orgId },
    });
    await prisma.organisation.deleteMany({ where: { id: orgId } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${runId}-` } } });
  });

  it('lit le résumé de configuration avec le hash du moteur', async () => {
    const response = await request(app.getHttpServer())
      .get(`/projects/${projectA}/qualification-config`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body).toMatchObject({
      project_id: projectA,
      config_version: 1,
      engine_version: 3,
      keywords: { total: 0 },
      competitors: { total: 0 },
    });
    expect(typeof response.body.config_hash).toBe('string');
    expect(response.body.config_hash.length).toBeGreaterThan(10);
    hashBeforeCreate = response.body.config_hash;
  });

  it('crée un mot-clé normalisé côté serveur et incrémente la version', async () => {
    const response = await request(app.getHttpServer())
      .post(`/projects/${projectA}/keywords`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        phrase: '  Évaluation   Qualitative ',
        group: 'REQUIRED',
        language: 'FR',
        aliases: ['Évaluation rapide', '  '],
        match_mode: 'CONTAINS',
      })
      .expect(201);

    expect(response.body.item).toMatchObject({
      project_id: projectA,
      phrase: 'Évaluation   Qualitative',
      normalized_phrase: 'évaluation qualitative',
      group: 'REQUIRED',
      language: 'fr',
      aliases: ['Évaluation rapide'],
      match_mode: 'CONTAINS',
      is_active: true,
    });
    expect(response.body.config_version).toBe(2);
    keywordId = response.body.item.id;
  });

  it('fait évoluer le hash quand la configuration change', async () => {
    const response = await request(app.getHttpServer())
      .get(`/projects/${projectA}/qualification-config`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body.config_version).toBe(2);
    expect(response.body.config_hash).not.toBe(hashBeforeCreate);
    expect(response.body.keywords).toMatchObject({
      total: 1,
      active: 1,
      by_group: { REQUIRED: 1, CONTEXT: 0, EXCLUDED: 0 },
    });
  });

  it('refuse un doublon sur la même clé (409)', async () => {
    const response = await request(app.getHttpServer())
      .post(`/projects/${projectA}/keywords`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ phrase: 'évaluation qualitative', group: 'REQUIRED', language: 'fr' })
      .expect(409);

    expect(response.body.message).toContain('existe déjà');
  });

  it('refuse un groupe invalide (400)', async () => {
    await request(app.getHttpServer())
      .post(`/projects/${projectA}/keywords`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ phrase: 'test', group: 'MAYBE' })
      .expect(400);
  });

  it('filtre la liste par groupe', async () => {
    const response = await request(app.getHttpServer())
      .get(`/projects/${projectA}/keywords?group=required&active=true`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body).toHaveLength(1);
    expect(response.body[0].id).toBe(keywordId);
  });

  it('refuse un filtre inconnu (400)', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${projectA}/keywords?group=MAYBE`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
  });

  it('désactive un mot-clé sans le supprimer', async () => {
    const response = await request(app.getHttpServer())
      .patch(`/projects/${projectA}/keywords/${keywordId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ is_active: false, weight: 3 })
      .expect(200);

    expect(response.body.item).toMatchObject({ is_active: false, weight: 3 });
    expect(response.body.deleted).toBeUndefined();
  });

  it('crée puis supprime un concurrent', async () => {
    const created = await request(app.getHttpServer())
      .post(`/projects/${projectA}/competitors`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: '  Rival   Direct ', type: 'DIRECT', website: '' })
      .expect(201);

    expect(created.body.item).toMatchObject({
      name: 'Rival   Direct',
      normalized_name: 'rival direct',
      type: 'DIRECT',
      website: null,
    });
    competitorId = created.body.item.id;

    const removed = await request(app.getHttpServer())
      .delete(`/projects/${projectA}/competitors/${competitorId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(removed.body).toMatchObject({ deleted: true, item: { id: competitorId } });
  });

  it('isole les projets : modifier la ressource d’un autre projet renvoie 404', async () => {
    await request(app.getHttpServer())
      .patch(`/projects/${projectB}/keywords/${keywordId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ weight: 5 })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/projects/${projectB}/keywords/${keywordId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });

  it('refuse un utilisateur sans accès au projet (403)', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${projectA}/keywords`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/projects/${projectA}/keywords`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ phrase: 'intrusion', group: 'CONTEXT' })
      .expect(403);
  });

  it('autorise la lecture au rôle LECTEUR mais refuse l’écriture (403)', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${projectA}/keywords`)
      .set('Authorization', `Bearer ${readerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/projects/${projectA}/keywords`)
      .set('Authorization', `Bearer ${readerToken}`)
      .send({ phrase: 'lecteur', group: 'CONTEXT' })
      .expect(403);
  });

  it('supprime un mot-clé et renvoie la ressource supprimée', async () => {
    const response = await request(app.getHttpServer())
      .delete(`/projects/${projectA}/keywords/${keywordId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body).toMatchObject({
      deleted: true,
      item: { id: keywordId },
    });
    expect(typeof response.body.config_version).toBe('number');

    await request(app.getHttpServer())
      .delete(`/projects/${projectA}/keywords/${keywordId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });
});
