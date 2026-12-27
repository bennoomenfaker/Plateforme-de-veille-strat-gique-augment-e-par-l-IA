import { readFileSync } from 'fs';
import { resolve } from 'path';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * P0-C — isolation multi-projet de `AnalyseService.analyseProject()`.
 *
 * Base PostgreSQL isolée obligatoire (`TEST_DATABASE_URL` ou `backend/.env.dev`
 * sur 127.0.0.1:5434). Jeux de données préfixés et supprimés en `afterAll` :
 * aucune donnée préexistante n'est modifiée. Exerce le transport HTTP réel
 * (supertest) avec `OrgAccessService` et `PrismaService` réels.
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

describeDatabase('P0-C — analyseProject isolation multi-projet (HTTP + PostgreSQL)', () => {
  const runId = `p0c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectAId = `${runId}-a`;
  const projectBId = `${runId}-b`;
  const projectEmptyId = `${runId}-empty`;
  const ownerId = `${runId}-owner`;
  const strangerId = `${runId}-stranger`;

  let app: INestApplication;
  let prisma: PrismaClient;
  let request: any;
  let currentUser: { userId: string };

  beforeAll(async () => {
    const { Test } = require('@nestjs/testing');
    const { AnalyseController } = require('../analyse.controller');
    const { AnalyseService } = require('../analyse.service');
    const { OrgAccessService } = require('../../common/org-access.service');
    const { JwtAuthGuard } = require('../../auth/jwt.guard');
    request = require('supertest');

    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();

    await prisma.user.createMany({
      data: [
        {
          id: ownerId,
          nom: 'P0C owner',
          email: `${runId}-owner@example.test`,
          mot_de_passe: 'not-a-real-hash',
          type_utilisateur: 'INDIVIDUEL',
        },
        {
          id: strangerId,
          nom: 'P0C stranger',
          email: `${runId}-stranger@example.test`,
          mot_de_passe: 'not-a-real-hash',
          type_utilisateur: 'INDIVIDUEL',
        },
      ],
    });

    await prisma.project.createMany({
      data: [
        { id: projectAId, nom: 'P0C A', keywords: [], owner_user_id: ownerId },
        { id: projectBId, nom: 'P0C B', keywords: [], owner_user_id: ownerId },
        { id: projectEmptyId, nom: 'P0C Empty', keywords: [], owner_user_id: ownerId },
      ],
    });

    const makeDoc = async (suffix: string, projectId: string) => {
      const raw = await prisma.rawItem.create({
        data: {
          project_id: projectId,
          collection_plan_id: `${runId}-plan`,
          source_type: 'RSS',
          hash: `${runId}-${suffix}`,
          title: `Doc ${suffix}`,
        },
      });
      return prisma.processedItem.create({
        data: {
          raw_item_id: raw.id,
          project_id: projectId,
          processing_status: 'DONE',
          title: `Doc ${suffix}`,
        },
      });
    };

    // Projet A : 1 document enrichi + 1 document en attente.
    const aEnriched = await makeDoc('a1', projectAId);
    await makeDoc('a2', projectAId);
    await prisma.enrichedItem.create({
      data: {
        processed_item_id: aEnriched.id,
        project_id: projectAId,
        summary: 'Résumé A1',
      },
    });

    // Projet B : 2 documents non enrichis.
    const b1 = await makeDoc('b1', projectBId);
    const b2 = await makeDoc('b2', projectBId);

    // Ligne volontairement incohérente : un EnrichedItem étiqueté A pointe sur
    // un ProcessedItem de B (possible car EnrichedItem n'a pas de FK vers
    // ProcessedItem). Avec l'ancienne requête globale, analyser B masquait b2.
    await prisma.enrichedItem.create({
      data: {
        processed_item_id: b2.id,
        project_id: projectAId,
        summary: 'Ligne inter-projets intentionally incohérente',
      },
    });
    expect(b1.id).toBeTruthy();

    const moduleRef = await Test.createTestingModule({
      controllers: [AnalyseController],
      providers: [
        AnalyseService,
        OrgAccessService,
        { provide: PrismaService, useValue: prisma },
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
    currentUser = { userId: ownerId };
  });

  afterAll(async () => {
    if (app) await app.close();
    if (prisma) {
      // Ordre inverse des dépendances : enriched -> processed -> raw -> project -> user.
      await prisma.enrichedItem.deleteMany({ where: { project_id: { in: [projectAId, projectBId] } } });
      await prisma.processedItem.deleteMany({ where: { project_id: { in: [projectAId, projectBId] } } });
      await prisma.rawItem.deleteMany({ where: { project_id: { in: [projectAId, projectBId] } } });
      await prisma.project.deleteMany({ where: { id: { in: [projectAId, projectBId, projectEmptyId] } } });
      await prisma.user.deleteMany({ where: { id: { in: [ownerId, strangerId] } } });
      await prisma.$disconnect();
    }
  });

  it('A avec 1 document enrichi : seul le document en attente de A est compté', async () => {
    const res = await request(app.getHttpServer())
      .post(`/analyse/project/${projectAId}`)
      .expect(201);

    expect(res.body.pending_enrichment).toBe(1);
    expect(res.body.analysed).toBe(0);
  });

  it('B avec 2 documents non enrichis : les enrichissements de A n’influencent pas B', async () => {
    const res = await request(app.getHttpServer())
      .post(`/analyse/project/${projectBId}`)
      .expect(201);

    expect(res.body.pending_enrichment).toBe(2);
    expect(res.body.message).toContain('2 item(s) en attente');
  });

  it('projet sans document : 0 en attente et message dédié', async () => {
    const res = await request(app.getHttpServer())
      .post(`/analyse/project/${projectEmptyId}`)
      .expect(201);

    expect(res.body.pending_enrichment).toBe(0);
    expect(res.body.message).toBe('Aucun item en attente — consultez les insights enrichis');
  });

  it('utilisateur non autorisé : 403 sur analyse et sur les stats du projet', async () => {
    currentUser = { userId: strangerId };

    await request(app.getHttpServer())
      .post(`/analyse/project/${projectAId}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/analyse/stats/${projectAId}`)
      .expect(403);
  });
});
