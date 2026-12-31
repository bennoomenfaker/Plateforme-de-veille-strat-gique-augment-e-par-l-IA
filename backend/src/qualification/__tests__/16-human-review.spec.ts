import { readFileSync } from 'fs';
import { resolve } from 'path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma';
import { OrgAccessService } from '../../common/org-access.service';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationController } from '../qualification.controller';
import { QualificationReviewService } from '../qualification-review.service';
import { QualificationExplainabilityService } from '../qualification-explainability.service';
import { isEnrichmentEligible } from '../qualification-review.policy';
import { QualificationService } from '../qualification.service';

/**
 * Test 16 — validation humaine des documents REVIEW.
 *
 * Base locale uniquement ; fixtures préfixées et supprimées en afterAll.
 * Vérifie l'append-only, l'idempotence, les autorisations et l'isolation.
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

describe('16. Règle d’éligibilité (unitaire, sans base)', () => {
  it('KEEP autorisé, REVIEW seulement si approuvé sur la qualification courante', () => {
    expect(
      isEnrichmentEligible({ automaticDecision: 'KEEP' }),
    ).toBe(true);
    expect(
      isEnrichmentEligible({ automaticDecision: 'REVIEW' }),
    ).toBe(false);
    expect(
      isEnrichmentEligible({
        automaticDecision: 'REVIEW',
        currentQualificationId: 'q1',
        latestReview: { decision: 'REJECTED', qualification_id: 'q1' },
      }),
    ).toBe(false);
    expect(
      isEnrichmentEligible({
        automaticDecision: 'REVIEW',
        currentQualificationId: 'q1',
        latestReview: { decision: 'APPROVED', qualification_id: 'q1' },
      }),
    ).toBe(true);
    expect(
      isEnrichmentEligible({
        automaticDecision: 'REVIEW',
        currentQualificationId: 'q2',
        latestReview: { decision: 'APPROVED', qualification_id: 'q1' },
      }),
    ).toBe(false);
    expect(
      isEnrichmentEligible({ automaticDecision: 'EXCLUDE' }),
    ).toBe(false);
    expect(
      isEnrichmentEligible({ automaticDecision: null }),
    ).toBe(false);
  });
});

describeDatabase('16. Validation humaine REVIEW (intégration)', () => {
  const runId = `t16-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectAId = `${runId}-project-a`;
  const projectBId = `${runId}-project-b`;
  const orgId = `${runId}-org`;

  let prisma: PrismaClient;
  let reviewService: QualificationReviewService;
  let controller: QualificationController;

  let ownerId: string;
  let readerId: string;
  let strangerId: string;
  let reviewQualificationId: string;
  let reviewItemId: string;
  let excludeQualificationId: string;
  let projectBQualificationId: string;

  const reqAs = (userId: string) => ({ user: { userId } });

  const createItem = async (projectId: string, suffix: string) => {
    const raw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: 't16-plan',
        source_type: 'UPLOAD',
        source_name: 'Upload utilisateur',
        title: `Document ${suffix}`,
        content_raw: 'Contenu de test pour la validation humaine.',
        hash: `${runId}-${suffix}`,
        metadata: {
          originalName: `${suffix}.pdf`,
          pdf: { status: 'DONE', totalPages: 3 },
        },
      },
    });
    return prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        title: `Document ${suffix}`,
        content_clean: 'Contenu de test pour la validation humaine.',
        content_excerpt: 'Contenu de test pour la validation humaine.',
        language: 'fr',
        source_type: 'UPLOAD',
        source_name: 'Upload utilisateur',
      },
    });
  };

  const createQualification = async (
    projectId: string,
    processedItemId: string,
    decision: 'KEEP' | 'REVIEW' | 'EXCLUDE',
    supersedesId?: string,
  ) =>
    prisma.documentQualification.create({
      data: {
        project_id: projectId,
        processed_item_id: processedItemId,
        decision,
        geo_decision: 'UNKNOWN',
        relevance_score: 0.5,
        keyword_score: 0.4,
        geo_score: 0,
        competitor_score: 0,
        found_required: [],
        found_context: ['contexte'],
        found_excluded: [],
        found_perimeters: [],
        found_competitors: [],
        matches: {},
        reasons: [
          {
            code: 'CONTEXT_ONLY',
            severity: 'DECISION',
            message: 'Contexte seul : pertinence incertaine.',
          },
        ],
        config_version: 1,
        config_hash: `${runId}-hash`,
        config_snapshot: {},
        trigger: 'COLLECTION',
        supersedes_id: supersedesId ?? null,
      },
    });

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();
    const prismaService = prisma as unknown as PrismaService;
    reviewService = new QualificationReviewService(prismaService);
    const qualificationService = new QualificationService(prismaService);
    const orgAccess = new OrgAccessService(prismaService);
    controller = new QualificationController(
      qualificationService,
      reviewService,
      new QualificationExplainabilityService(prismaService),
      orgAccess,
      {} as any,
    );

    const owner = await prisma.user.create({
      data: {
        nom: `T16 owner ${runId}`,
        email: `${runId}-owner@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'ORGANISATION',
      },
    });
    const reader = await prisma.user.create({
      data: {
        nom: `T16 reader ${runId}`,
        email: `${runId}-reader@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'ORGANISATION',
      },
    });
    const stranger = await prisma.user.create({
      data: {
        nom: `T16 stranger ${runId}`,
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
        nom: `T16 org ${runId}`,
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
        nom: `T16 projet A ${runId}`,
        keywords: [],
        organisation_id: orgId,
        owner_user_id: ownerId,
      },
    });
    await prisma.project.create({
      data: {
        id: projectBId,
        nom: `T16 projet B ${runId}`,
        keywords: [],
        owner_user_id: strangerId,
      },
    });

    const reviewItem = await createItem(projectAId, 'review');
    reviewItemId = reviewItem.id;
    const reviewQualification = await createQualification(
      projectAId,
      reviewItem.id,
      'REVIEW',
    );
    reviewQualificationId = reviewQualification.id;

    const excludeItem = await createItem(projectAId, 'exclude');
    const excludeQualification = await createQualification(
      projectAId,
      excludeItem.id,
      'EXCLUDE',
    );
    excludeQualificationId = excludeQualification.id;

    const projectBItem = await createItem(projectBId, 'b');
    const projectBQualification = await createQualification(
      projectBId,
      projectBItem.id,
      'REVIEW',
    );
    projectBQualificationId = projectBQualification.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    const projectIds = [projectAId, projectBId];
    await prisma.documentQualificationReview.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    await prisma.documentQualification.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    await prisma.rawItem.deleteMany({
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

  it('liste la file REVIEW avec l’état humain PENDING', async () => {
    const queue = await reviewService.listReviewQueue(projectAId);
    expect(queue.total).toBe(1);
    expect(queue.data[0].id).toBe(reviewQualificationId);
    expect(queue.data[0].decision).toBe('REVIEW');
    expect(queue.data[0].human_status).toBe('PENDING');
    expect(queue.data[0].enrichment_eligible).toBe(false);
    expect(queue.data[0].document).toMatchObject({
      raw_item_id: expect.any(String),
      file_name: 'review.pdf',
      pages: 3,
    });
  });

  it('détail : motifs, texte, périmètre projet et historique', async () => {
    const detail = await reviewService.getReviewDetail(
      projectAId,
      reviewQualificationId,
    );
    expect(detail.qualification.decision).toBe('REVIEW');
    expect(detail.document?.content_clean).toContain('validation humaine');
    expect(detail.keywords.context).toEqual(['contexte']);
    expect(detail.project?.id).toBe(projectAId);
    expect(detail.review.can_review).toBe(true);
    expect(detail.review.history).toHaveLength(0);
    expect(detail.enrichment_eligible).toBe(false);
  });

  it('refus sans motif : 400', async () => {
    await expect(
      reviewService.decide(projectAId, reviewQualificationId, ownerId, {
        decision: 'REJECTED',
        comment: '   ',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('approbation : crée une décision humaine et autorise l’enrichissement', async () => {
    const result = await reviewService.decide(
      projectAId,
      reviewQualificationId,
      ownerId,
      { decision: 'APPROVED', comment: 'Pertinent pour H1.' },
    );
    expect(result.created).toBe(true);
    expect(result.human_status).toBe('APPROVED');
    expect(result.enrichment_eligible).toBe(true);
    expect(result.review.reviewer?.id).toBe(ownerId);
    expect(result.review.comment).toBe('Pertinent pour H1.');

    // La décision automatique n'a pas été modifiée.
    const qualification = await prisma.documentQualification.findUnique({
      where: { id: reviewQualificationId },
    });
    expect(qualification?.decision).toBe('REVIEW');
  });

  it('double approbation : idempotente, aucune ligne dupliquée', async () => {
    const again = await reviewService.decide(
      projectAId,
      reviewQualificationId,
      ownerId,
      { decision: 'APPROVED' },
    );
    expect(again.created).toBe(false);
    const count = await prisma.documentQualificationReview.count({
      where: { qualification_id: reviewQualificationId },
    });
    expect(count).toBe(1);
  });

  it('refus après approbation : bloque de nouveau et conserve l’historique', async () => {
    const rejected = await reviewService.decide(
      projectAId,
      reviewQualificationId,
      ownerId,
      { decision: 'REJECTED', comment: 'Finalement hors sujet.' },
    );
    expect(rejected.created).toBe(true);
    expect(rejected.human_status).toBe('REJECTED');
    expect(rejected.enrichment_eligible).toBe(false);

    const detail = await reviewService.getReviewDetail(
      projectAId,
      reviewQualificationId,
    );
    expect(detail.review.history).toHaveLength(2);
    expect(detail.review.history.map((r: any) => r.decision)).toEqual([
      'APPROVED',
      'REJECTED',
    ]);
    expect(detail.review.status).toBe('REJECTED');
  });

  it('EXCLUDE : décision humaine refusée (pas de contournement)', async () => {
    await expect(
      reviewService.decide(projectAId, excludeQualificationId, ownerId, {
        decision: 'APPROVED',
        comment: 'Tentative',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('qualification non courante : décision refusée', async () => {
    const item = await createItem(projectAId, 'stale');
    const first = await createQualification(projectAId, item.id, 'REVIEW');
    await createQualification(projectAId, item.id, 'REVIEW', first.id);

    await expect(
      reviewService.decide(projectAId, first.id, ownerId, {
        decision: 'APPROVED',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('isolation multi-projets : le projet A ne voit ni ne décide le projet B', async () => {
    const queueB = await reviewService.listReviewQueue(projectAId);
    expect(queueB.data.every((row: any) => row.project_id === projectAId)).toBe(
      true,
    );
    await expect(
      reviewService.getReviewDetail(projectAId, projectBQualificationId),
    ).rejects.toThrow(/introuvable/i);
    await expect(
      reviewService.decide(projectAId, projectBQualificationId, ownerId, {
        decision: 'APPROVED',
      }),
    ).rejects.toThrow(/introuvable/i);
  });

  it('contrôle d’accès : lecteur refusé (403), étranger refusé (403)', async () => {
    await expect(
      controller.approveReview(
        projectAId,
        reviewQualificationId,
        reqAs(readerId),
        { comment: 'lecteur' },
      ),
    ).rejects.toThrow(/lecture seule/i);

    await expect(
      controller.approveReview(
        projectAId,
        reviewQualificationId,
        reqAs(strangerId),
        { comment: 'étranger' },
      ),
    ).rejects.toThrow(/Accès refusé/i);

    await expect(
      controller.reviewQueue(projectAId, reqAs(strangerId), {}),
    ).rejects.toThrow(/Accès refusé/i);
  });

  it('controller : le propriétaire approuve puis la file reflète APPROVED', async () => {
    const result = await controller.approveReview(
      projectAId,
      reviewQualificationId,
      reqAs(ownerId),
      { comment: 'Validé par le propriétaire.' },
    );
    expect(result.human_status).toBe('APPROVED');
    expect(result.enrichment_eligible).toBe(true);

    const queue = await controller.reviewQueue(projectAId, reqAs(ownerId), {});
    const row = queue.data.find((r: any) => r.id === reviewQualificationId);
    expect(row.human_status).toBe('APPROVED');
    expect(row.enrichment_eligible).toBe(true);
  });
});
