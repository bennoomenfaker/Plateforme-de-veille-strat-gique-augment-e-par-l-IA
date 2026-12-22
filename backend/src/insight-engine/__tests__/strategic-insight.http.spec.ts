/**
 * Recette HTTP réelle des endpoints stratégiques sur PostgreSQL ISOLÉ.
 *
 * Monte le vrai `InsightEngineController`, le vrai `StrategicInsightService`,
 * le vrai `OrgAccessService` et la vraie `JwtStrategy` avec une base migrée
 * dédiée (`STRATEGIC_TEST_DATABASE_URL`). Ignoré sans cette variable.
 * Aucune base de développement n'est utilisée.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '../../../generated/prisma';

const TEST_DATABASE_URL = process.env.STRATEGIC_TEST_DATABASE_URL;
const describePg = TEST_DATABASE_URL ? describe : describe.skip;
const TEST_SECRET = 'recipe-strategic-secret-'.padEnd(48, 'z');

describePg('Recette HTTP — endpoints stratégiques (PostgreSQL isolé)', () => {
  const runId = `recipe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectId = `${runId}-project-a`;
  const projectBId = `${runId}-project-b`;

  let app: any;
  let prisma: PrismaClient;
  let request: any;
  let jwt: any;
  let ownerToken: string;
  let readerToken: string;
  let strangerToken: string;
  const userIds: string[] = [];
  let opportunityId = '';
  let riskId = '';
  let evidenceIds: string[] = [];
  let quotes: string[] = [];

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_SECRET;
    const { Test } = require('@nestjs/testing');
    const { PassportModule } = require('@nestjs/passport');
    const { JwtModule } = require('@nestjs/jwt');
    request = require('supertest');
    jwt = require('jsonwebtoken');
    const { InsightEngineController } = require('../insight-engine.controller');
    const { StrategicInsightService } = require('../strategic-insight.service');
    const { JwtStrategy } = require('../../auth/jwt.strategy');
    const { OrgAccessService } = require('../../common/org-access.service');
    const { PrismaService } = require('../../prisma/prisma.service');

    prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    await prisma.$connect();

    const makeUser = async (suffix: string, type: string) => {
      const user = await prisma.user.create({
        data: {
          nom: `Recipe ${suffix} ${runId}`,
          email: `${runId}-${suffix}@example.test`,
          mot_de_passe: 'not-a-real-hash',
          type_utilisateur: type as any,
        },
      });
      userIds.push(user.id);
      return user;
    };
    const owner = await makeUser('owner', 'ORGANISATION');
    const reader = await makeUser('reader', 'ORGANISATION');
    const stranger = await makeUser('stranger', 'INDIVIDUEL');

    const org = await prisma.organisation.create({
      data: { nom: `Org ${runId}`, owner_id: owner.id },
    });
    await prisma.membreOrganisation.create({
      data: { organisation_id: org.id, user_id: reader.id, role: 'LECTEUR', statut: 'ACTIF' },
    });

    await prisma.project.create({
      data: {
        id: projectId,
        nom: `Projet A ${runId}`,
        keywords: [],
        owner_user_id: owner.id,
        organisation_id: org.id,
      },
    });
    await prisma.project.create({
      data: {
        id: projectBId,
        nom: `Projet B ${runId}`,
        keywords: [],
        owner_user_id: owner.id,
        organisation_id: org.id,
      },
    });

    // Document source réel (RawItem → ProcessedItem → EnrichedItem).
    const profile = `${runId}`;
    const raw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: `${runId}-plan`,
        source_type: 'WEB',
        source_name: 'Source Recette',
        article_url: 'https://example.test/recipe/article',
        title: 'Article de recette stratégique',
        content_raw: 'Contenu brut de recette.',
        hash: `${runId}-raw-hash`,
      },
    });
    const processed = await prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        title: 'Article de recette stratégique',
        content_clean:
          'Le marché progresse. Un concurrent arrive. Le fournisseur est unique. Le brevet est déposé.',
        content_excerpt: 'Le marché progresse.',
        language: 'fr',
        source_type: 'WEB',
        source_name: 'Source Recette',
        article_url: 'https://example.test/recipe/article',
      },
    });

    const hyp = `hyp-${profile}`;
    quotes = [
      `Le marché progresse (${profile}).`,
      `Un concurrent arrive (${profile}).`,
      `Le fournisseur est unique (${profile}).`,
      `Le brevet est déposé (${profile}).`,
    ];
    const enriched = await prisma.enrichedItem.create({
      data: {
        processed_item_id: processed.id,
        project_id: projectId,
        hypothesis_id: hyp,
        analysis_version: 1,
        raw_response: {
          factual: {
            citations: quotes.map((quote, index) => ({
              factId: `F${index + 1}`,
              quote,
              polarity: index === 1 ? 'CONTRADICT' : 'SUPPORT',
            })),
          },
          strategic: {
            evidence_sufficient: true,
            opportunities: [
              {
                statement: 'Opportunité de recette',
                rationale: 'Marché en croissance documenté.',
                factIds: ['F1'],
                hypothesisIds: [hyp],
              },
            ],
            threats: [
              {
                statement: 'Menace de recette',
                rationale: 'Concurrent identifié.',
                factIds: ['F2'],
                hypothesisIds: [],
              },
            ],
            risks: [
              {
                statement: 'Risque de recette',
                rationale: 'Dépendance fournisseur.',
                factIds: ['F3'],
                hypothesisIds: [hyp],
              },
            ],
            advantages: [
              {
                statement: 'Avantage de recette',
                rationale: 'Brevet déposé.',
                factIds: ['F4'],
                hypothesisIds: [],
              },
            ],
          },
        } as any,
      },
    });
    const createdEvidence = [];
    for (let i = 0; i < quotes.length; i += 1) {
      const row = await prisma.evidence.create({
        data: {
          project_id: projectId,
          enriched_item_id: enriched.id,
          hypothesis_id: hyp,
          analysis_version: 1,
          claim: `Fait ${i + 1}`,
          quote: quotes[i],
          quote_hash: require('crypto').createHash('sha256').update(quotes[i]).digest('hex'),
          polarity: i === 1 ? 'CONTRADICT' : 'SUPPORT',
          source_url: 'https://example.test/recipe/article',
        },
      });
      createdEvidence.push(row);
    }
    evidenceIds = createdEvidence.map((e) => e.id);
    await prisma.hypothesisEvaluation.create({
      data: {
        project_id: projectId,
        hypothesis_id: hyp,
        status: 'SUPPORTED',
        status_reason: 'SUPPORTED',
        weighted_score: 0.75,
        verified_evidence_count: 4,
        exploitable_evidence_count: 4,
        independent_evidence_count: 2,
      },
    });

    const sign = (user: any) =>
      jwt.sign({ sub: user.id, email: user.email, role: 'USER' }, TEST_SECRET, { expiresIn: '1h' });
    ownerToken = sign(owner);
    readerToken = sign(reader);
    strangerToken = sign(stranger);

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: TEST_SECRET }),
      ],
      controllers: [InsightEngineController],
      providers: [
        StrategicInsightService,
        OrgAccessService,
        JwtStrategy,
        { provide: PrismaService, useValue: prisma },
        { provide: require('../insight-generator.service').InsightGeneratorService, useValue: {} },
        { provide: require('../trend-detection.service').TrendDetectionService, useValue: {} },
        { provide: require('../weak-signal.service').WeakSignalService, useValue: {} },
        { provide: require('../anomaly-detection.service').AnomalyDetectionService, useValue: {} },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (!prisma) return;
    const projectIds = [projectId, projectBId];
    await prisma.insightEvidence.deleteMany({ where: { project_id: { in: projectIds } } });
    await prisma.insightHypothesisEvaluation.deleteMany({ where: { project_id: { in: projectIds } } });
    await prisma.insight.deleteMany({ where: { project_id: { in: projectIds } } });
    await prisma.hypothesisEvaluation.deleteMany({ where: { project_id: { in: projectIds } } });
    await prisma.evidence.deleteMany({ where: { project_id: { in: projectIds } } });
    await prisma.enrichedItem.deleteMany({ where: { project_id: { in: projectIds } } });
    await prisma.processedItem.deleteMany({ where: { project_id: { in: projectIds } } });
    await prisma.rawItem.deleteMany({ where: { project_id: { in: projectIds } } });
    const projects = await prisma.project.findMany({
      where: { id: { in: projectIds } },
      select: { organisation_id: true },
    });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    const orgIds = projects.map((p) => p.organisation_id).filter((id): id is string => !!id);
    await prisma.membreOrganisation.deleteMany({ where: { organisation_id: { in: orgIds } } });
    await prisma.organisation.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  const server = () => app.getHttpServer();

  it('POST generate : 401 sans jeton, 403 étranger, 403 lecteur (aucune écriture)', async () => {
    await request(server()).post(`/insight-engine/strategic/generate/${projectId}`).expect(401);
    await request(server())
      .post(`/insight-engine/strategic/generate/${projectId}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);
    await request(server())
      .post(`/insight-engine/strategic/generate/${projectId}`)
      .set('Authorization', `Bearer ${readerToken}`)
      .expect(403);
    await expect(
      prisma.insight.count({ where: { project_id: projectId, type: 'STRATEGIC' } }),
    ).resolves.toBe(0);
  });

  it('POST generate (propriétaire) : 201, 4 catégories, preuves et hypothèses liées', async () => {
    const res = await request(server())
      .post(`/insight-engine/strategic/generate/${projectId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(res.body).toMatchObject({
      enriched_scanned: 1,
      created: 4,
      evidence_links: 4,
      hypothesis_links: 2,
      rejected_no_evidence: 0,
      rejected_invalid_relation: 0,
    });

    const second = await request(server())
      .post(`/insight-engine/strategic/generate/${projectId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(second.body.created).toBe(0);
    expect(second.body.skipped_existing).toBe(4);
    await expect(
      prisma.insight.count({ where: { project_id: projectId, type: 'STRATEGIC' } }),
    ).resolves.toBe(4);
  });

  it('POST generate : projet inexistant (404) et projet sans données stratégiques (0 créé)', async () => {
    await request(server())
      .post(`/insight-engine/strategic/generate/${randomUUID()}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);

    const empty = await request(server())
      .post(`/insight-engine/strategic/generate/${projectBId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(empty.body.created).toBe(0);
    expect(empty.body.enriched_scanned).toBe(0);
  });

  it('GET list : filtres, pagination, validation et rôles', async () => {
    await request(server()).get(`/insight-engine/strategic/${projectId}`).expect(401);

    const all = await request(server())
      .get(`/insight-engine/strategic/${projectId}`)
      .set('Authorization', `Bearer ${readerToken}`)
      .expect(200);
    expect(all.body.total).toBe(4);
    expect(all.body.data).toHaveLength(4);
    expect(all.body.totalPages).toBe(1);
    for (const row of all.body.data) {
      expect(row.category).toBeTruthy();
      expect(row.status).toBe('PROPOSED');
      expect(row.evidence_links_count).toBe(1);
    }
    opportunityId = all.body.data.find((r: any) => r.category === 'OPPORTUNITY').id;
    riskId = all.body.data.find((r: any) => r.category === 'RISK').id;

    const byCategory = await request(server())
      .get(`/insight-engine/strategic/${projectId}?category=OPPORTUNITY`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(byCategory.body.total).toBe(1);
    expect(byCategory.body.data[0].category).toBe('OPPORTUNITY');

    const byStatus = await request(server())
      .get(`/insight-engine/strategic/${projectId}?status=PROPOSED`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(byStatus.body.total).toBe(4);

    const validated = await request(server())
      .get(`/insight-engine/strategic/${projectId}?status=VALIDATED`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(validated.body.total).toBe(0);

    const page1 = await request(server())
      .get(`/insight-engine/strategic/${projectId}?page=1&limit=2`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(page1.body.data).toHaveLength(2);
    expect(page1.body.totalPages).toBe(2);
    const page2 = await request(server())
      .get(`/insight-engine/strategic/${projectId}?page=2&limit=2`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(page2.body.data).toHaveLength(2);
    expect(page2.body.page).toBe(2);

    await request(server())
      .get(`/insight-engine/strategic/${projectId}?category=BOGUS`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
    await request(server())
      .get(`/insight-engine/strategic/${projectId}?status=BOGUS`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
    await request(server())
      .get(`/insight-engine/strategic/${projectId}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);
    await request(server())
      .get(`/insight-engine/strategic/${randomUUID()}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);

    // Isolation : le projet B ne voit aucun insight du projet A.
    const listB = await request(server())
      .get(`/insight-engine/strategic/${projectBId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(listB.body.total).toBe(0);
  });

  it('GET detail : preuves et QCV exactes, documents, rôles et isolation', async () => {
    await request(server())
      .get(`/insight-engine/strategic/${projectId}/${opportunityId}`)
      .expect(401);

    const detail = await request(server())
      .get(`/insight-engine/strategic/${projectId}/${opportunityId}`)
      .set('Authorization', `Bearer ${readerToken}`)
      .expect(200);
    expect(detail.body.insight).toMatchObject({
      id: opportunityId,
      project_id: projectId,
      category: 'OPPORTUNITY',
      status: 'PROPOSED',
      origin: 'LLM_VALIDATED_TWO_STAGE',
      confidence: 0,
    });
    expect(detail.body.insight.created_at).toBeTruthy();
    expect(detail.body.evidence).toHaveLength(1);
    expect(detail.body.evidence[0].id).toBe(evidenceIds[0]);
    expect(detail.body.evidence[0].quote).toBe(quotes[0]);
    expect(detail.body.evidence[0].document).toMatchObject({
      title: 'Article de recette stratégique',
      source_name: 'Source Recette',
      article_url: 'https://example.test/recipe/article',
    });
    expect(detail.body.hypothesis_evaluations).toHaveLength(1);
    expect(detail.body.hypothesis_evaluations[0]).toMatchObject({
      status: 'SUPPORTED',
      status_reason: 'SUPPORTED',
      weighted_score: 0.75,
      verified_evidence_count: 4,
      exploitable_evidence_count: 4,
      independent_evidence_count: 2,
    });

    const risk = await request(server())
      .get(`/insight-engine/strategic/${projectId}/${riskId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(risk.body.evidence[0].quote).toBe(quotes[2]);
    expect(risk.body.hypothesis_evaluations).toHaveLength(1);

    await request(server())
      .get(`/insight-engine/strategic/${projectId}/${opportunityId}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);
    await request(server())
      .get(`/insight-engine/strategic/${projectId}/${randomUUID()}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
    // Même propriétaire mais autre projet : l'insight du projet A est introuvable via B.
    await request(server())
      .get(`/insight-engine/strategic/${projectBId}/${opportunityId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });
});
