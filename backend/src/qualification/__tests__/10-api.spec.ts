import { readFileSync } from 'fs';
import { resolve } from 'path';
import { BadRequestException } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma';
import { OrgAccessService } from '../../common/org-access.service';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationController } from '../qualification.controller';
import { parseListQuery, parseRunOptions } from '../qualification.dto';
import { QualificationReviewService } from '../qualification-review.service';
import { QualificationExplainabilityService } from '../qualification-explainability.service';
import { QualificationService } from '../qualification.service';

/**
 * Test 10 — API de qualification (T-5.7), intégration réelle.
 *
 * Couvre les lectures (`list`, `summary`, `findById`, `findLatestForItem`),
 * la re-qualification bornée (`runProject`) et les autorisations du controller
 * (propriétaire, étranger, lecteur d'organisation, isolation inter-projets).
 *
 * Base locale uniquement : les fixtures portent un préfixe unique et sont
 * supprimées en `afterAll`.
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

describe('10. Validation des paramètres HTTP (unitaire, sans base)', () => {
  it('rejette une décision inconnue', () => {
    expect(() => parseListQuery({ decision: 'MAYBE' })).toThrow(
      BadRequestException,
    );
  });

  it('accepte une décision en minuscules et normalise en majuscules', () => {
    expect(parseListQuery({ decision: 'keep' }).decision).toBe('KEEP');
  });

  it('borne la pagination (page ≥ 1, 1 ≤ limit ≤ 100)', () => {
    expect(parseListQuery({ page: '-3', limit: '999' })).toMatchObject({
      page: 1,
      limit: 100,
    });
    expect(parseListQuery({}).limit).toBe(20);
  });

  it('rejette une geo_decision inconnue', () => {
    expect(() => parseListQuery({ geo_decision: 'ELSEWHERE' })).toThrow(
      BadRequestException,
    );
  });

  it('lit les options de re-qualification et borne la limite', () => {
    expect(parseRunOptions({ limit: 0, onlyStale: 'false' })).toEqual({
      limit: 1,
      onlyStale: false,
    });
    expect(parseRunOptions(undefined)).toEqual({ limit: 50, onlyStale: true });
  });
});

describeDatabase('10. API de qualification (intégration)', () => {
  const runId = `t10-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectAId = `${runId}-project-a`;
  const projectBId = `${runId}-project-b`;
  const orgId = `${runId}-org`;

  let prisma: PrismaClient;
  let service: QualificationService;
  let orgAccess: OrgAccessService;
  let controller: QualificationController;

  let ownerId: string;
  let readerId: string;
  let strangerId: string;

  let itemKeepId: string;
  let itemPendingId: string;
  let itemProjectBId: string;
  let firstQualificationId: string;

  const reqAs = (userId: string) => ({ user: { userId } });

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();
    const prismaService = prisma as unknown as PrismaService;
    service = new QualificationService(prismaService);
    orgAccess = new OrgAccessService(prismaService);
    const reviewService = new QualificationReviewService(prismaService);
    const explainabilityService = new QualificationExplainabilityService(prismaService);
    controller = new QualificationController(service, reviewService, explainabilityService, orgAccess, {} as any);

    const owner = await prisma.user.create({
      data: {
        nom: `T10 owner ${runId}`,
        email: `${runId}-owner@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'ORGANISATION',
      },
    });
    const reader = await prisma.user.create({
      data: {
        nom: `T10 reader ${runId}`,
        email: `${runId}-reader@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'ORGANISATION',
      },
    });
    const stranger = await prisma.user.create({
      data: {
        nom: `T10 stranger ${runId}`,
        email: `${runId}-stranger@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'INDIVIDUEL',
      },
    });
    ownerId = owner.id;
    readerId = reader.id;
    strangerId = stranger.id;

    await prisma.organisation.create({
      data: {
        id: orgId,
        nom: `T10 org ${runId}`,
        owner_id: ownerId,
        members: {
          create: [
            { user_id: ownerId, role: 'PROPRIETAIRE', statut: 'ACTIF' },
            { user_id: readerId, role: 'LECTEUR', statut: 'ACTIF' },
          ],
        },
      },
    });

    await prisma.project.create({
      data: {
        id: projectAId,
        nom: `T10 projet A ${runId}`,
        keywords: [],
        organisation_id: orgId,
        owner_user_id: ownerId,
        qualification_config: { auto_exclude: false },
        qualification_config_version: 1,
      },
    });
    await prisma.project.create({
      data: {
        id: projectBId,
        nom: `T10 projet B ${runId}`,
        keywords: [],
        owner_user_id: strangerId,
      },
    });

    await prisma.projectKeyword.createMany({
      data: [
        {
          project_id: projectAId,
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
        {
          project_id: projectAId,
          phrase: 'tourisme',
          normalized_phrase: 'tourisme',
          group: 'CONTEXT',
          weight: 1,
          language: 'fr',
          aliases: [],
          match_mode: 'WORD',
          source: 'MANUAL',
          is_active: true,
        },
      ],
    });

    await prisma.projectPerimeter.create({
      data: {
        project_id: projectAId,
        name: 'Tunisie',
        type: 'GEOGRAPHIC',
        normalized_value: 'tunisie',
        aliases: [],
        iso_code: 'TN',
        is_active: true,
      },
    });

    const makeItem = async (
      projectId: string,
      suffix: string,
      title: string,
      content: string,
    ) => {
      const raw = await prisma.rawItem.create({
        data: {
          project_id: projectId,
          collection_plan_id: 't10-plan',
          source_type: 'WEB',
          source_name: 'Source T10',
          article_url: `https://example.test/t10/${suffix}`,
          title,
          content_raw: content,
          hash: `${runId}-${suffix}`,
        },
      });
      return prisma.processedItem.create({
        data: {
          raw_item_id: raw.id,
          project_id: projectId,
          title,
          content_clean: content,
          content_excerpt: content.slice(0, 120),
          language: 'fr',
          source_type: 'WEB',
          source_name: 'Source T10',
          article_url: `https://example.test/t10/${suffix}`,
          published_at: new Date('2026-03-01T00:00:00.000Z'),
        },
      });
    };

    const keep = await makeItem(
      projectAId,
      'keep',
      'Acquisition en Tunisie',
      'Une acquisition est annoncée en Tunisie dans le tourisme.',
    );
    const pending = await makeItem(
      projectAId,
      'pending',
      'Note sans mot-clé requis',
      'Un communiqué général sans terme suivi.',
    );
    const projectBItem = await makeItem(
      projectBId,
      'b',
      'Acquisition hors projet',
      'Une acquisition est annoncée en Tunisie.',
    );
    itemKeepId = keep.id;
    itemPendingId = pending.id;
    itemProjectBId = projectBItem.id;

    const first = await service.qualifyDocument(
      projectAId,
      itemKeepId,
      'MANUAL',
    );
    firstQualificationId = first.qualificationId;
    await service.qualifyDocument(projectBId, itemProjectBId, 'MANUAL');
  });

  afterAll(async () => {
    if (!prisma) return;
    const projectIds = [projectAId, projectBId];
    await prisma.documentQualification.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    await prisma.rawItem.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    await prisma.projectKeyword.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    await prisma.projectPerimeter.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.membreOrganisation.deleteMany({
      where: { organisation_id: orgId },
    });
    await prisma.organisation.deleteMany({ where: { id: orgId } });
    await prisma.user.deleteMany({
      where: { id: { in: [ownerId, readerId, strangerId] } },
    });

    await prisma.$disconnect();
  });

  it('(a) list renvoie les décisions courantes avec le document joint', async () => {
    const page = await service.list(projectAId, {});
    expect(page.total).toBe(1);
    expect(page.data[0].processed_item_id).toBe(itemKeepId);
    expect(page.data[0].document).toMatchObject({ id: itemKeepId });
    // La liste n'expose pas le snapshot brut de configuration.
    expect(page.data[0]).not.toHaveProperty('config_snapshot');
    expect(page.data[0]).not.toHaveProperty('matches');
  });

  it('(b) list filtre par décision, géographie et recherche', async () => {
    const keep = await service.list(projectAId, { decision: 'KEEP' });
    expect(keep.total).toBe(1);

    const excluded = await service.list(projectAId, { decision: 'EXCLUDE' });
    expect(excluded.total).toBe(0);

    const direct = await service.list(projectAId, { geo_decision: 'DIRECT' });
    expect(direct.total).toBe(1);

    const found = await service.list(projectAId, { search: 'tunisie' });
    expect(found.total).toBe(1);

    const missing = await service.list(projectAId, {
      search: 'introuvable-xyz',
    });
    expect(missing.total).toBe(0);
  });

  it('(c) summary compte les décisions courantes et la couverture', async () => {
    const summary = await service.summary(projectAId);
    expect(summary.total_processed).toBe(2);
    expect(summary.total_qualified).toBe(1);
    expect(summary.unqualified).toBe(1);
    expect(
      summary.counts.KEEP + summary.counts.REVIEW + summary.counts.EXCLUDE,
    ).toBe(1);
    expect(summary.coverage).toBeCloseTo(0.5, 5);
  });

  it('(d) findById renvoie le détail, les matches et l’historique', async () => {
    const detail = await service.findById(projectAId, firstQualificationId);
    expect(detail.qualification.id).toBe(firstQualificationId);
    expect(detail.qualification).toHaveProperty('matches');
    expect(detail.qualification).not.toHaveProperty('config_snapshot');
    expect(detail.history_count).toBe(1);
    expect(detail.is_current).toBe(true);
  });

  it('(e) findById ne franchit pas la frontière du projet', async () => {
    await expect(
      service.findById(projectBId, firstQualificationId),
    ).rejects.toThrow(/introuvable/i);
  });

  it('(f) findLatestForItem renvoie la décision courante ou 404', async () => {
    const latest = await service.findLatestForItem(projectAId, itemKeepId);
    expect(latest.processed_item_id).toBe(itemKeepId);

    await expect(
      service.findLatestForItem(projectAId, itemPendingId),
    ).rejects.toThrow(/Aucune qualification/i);
    // Un document du projet B est invisible depuis le projet A.
    await expect(
      service.findLatestForItem(projectAId, itemProjectBId),
    ).rejects.toThrow(/Aucune qualification/i);
  });

  it('(g) list isole les projets : A ne voit jamais B', async () => {
    const pageA = await service.list(projectAId, {});
    const pageB = await service.list(projectBId, {});
    expect(pageA.data.map((row) => row.project_id)).toEqual([projectAId]);
    expect(pageB.data.map((row) => row.project_id)).toEqual([projectBId]);
  });

  it('(h) runProject qualifie les documents en attente puis est idempotent', async () => {
    const first = await service.runProject(projectAId, { limit: 10 });
    expect(first.failed).toBe(0);
    expect(first.created).toBe(1);
    expect(first.trigger).toBe('RECONFIGURATION');

    const second = await service.runProject(projectAId, { limit: 10 });
    expect(second.created).toBe(0);
    expect(second.selected).toBe(0);

    const summary = await service.summary(projectAId);
    expect(summary.total_qualified).toBe(2);
  });

  it('(i) runProject requalifie après changement de configuration', async () => {
    await prisma.projectKeyword.updateMany({
      where: { project_id: projectAId, normalized_phrase: 'acquisition' },
      data: { weight: 2 },
    });

    const run = await service.runProject(projectAId, { limit: 10 });
    expect(run.failed).toBe(0);
    expect(run.created).toBe(2);

    // Chaque document possède désormais deux versions ; seule la dernière est courante.
    const page = await service.list(projectAId, {});
    expect(page.total).toBe(2);
    const history = await service.findById(
      projectAId,
      page.data.find((row) => row.processed_item_id === itemKeepId)!.id,
    );
    expect(history.history_count).toBeGreaterThanOrEqual(2);
    expect(history.is_current).toBe(true);
  });

  it('(j) controller : propriétaire autorisé, étranger refusé', async () => {
    const list = await controller.list(projectAId, reqAs(ownerId), {});
    expect(list.total).toBeGreaterThan(0);

    await expect(
      controller.list(projectAId, reqAs(strangerId), {}),
    ).rejects.toThrow(/Accès refusé/i);
  });

  it('(k) controller : le lecteur consulte mais ne peut pas re-qualifier', async () => {
    const summary = await controller.summary(projectAId, reqAs(readerId));
    expect(summary.total_processed).toBe(2);

    await expect(
      controller.run(projectAId, reqAs(readerId), { limit: 5 }),
    ).rejects.toThrow(/lecture seule/i);

    await expect(
      controller.qualify(projectAId, itemKeepId, reqAs(readerId)),
    ).rejects.toThrow(/lecture seule/i);
  });
});
