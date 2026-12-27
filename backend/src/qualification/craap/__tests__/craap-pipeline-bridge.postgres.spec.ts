/**
 * Intégration PostgreSQL ISOLÉE du pont CRAAP A1/A2.
 *
 * Exécution (base jetable migrée par `prisma migrate deploy`, jamais veille_db) :
 *
 *   CRAAP_TEST_DATABASE_URL="postgresql://…/veille_craap_test?schema=public" \
 *     npx jest --runInBand --runTestsByPath \
 *     src/qualification/craap/__tests__/craap-pipeline-bridge.postgres.spec.ts
 *
 * Ignoré si CRAAP_TEST_DATABASE_URL n'est pas défini : aucun repli vers
 * `.env.dev` ni vers la base principale.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '../../../../generated/prisma';
import { OrgAccessService } from '../../../common/org-access.service';
import { CraapPipelineBridgeService } from '../craap-pipeline-bridge.service';
import { CraapService } from '../craap.service';
import { CraapSignalsService } from '../craap.signals.service';

const TEST_DATABASE_URL = process.env.CRAAP_TEST_DATABASE_URL;
const describePg = TEST_DATABASE_URL ? describe : describe.skip;

const USER_ID = randomUUID();
const runId = `craap-bridge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describePg('Pont CRAAP V1 (A1/A2) — intégration PostgreSQL isolée', () => {
  let prisma: PrismaClient;
  let bridge: CraapPipelineBridgeService;
  let craap: CraapService;
  let projectA: string;
  let projectB: string;
  const createdProjects: string[] = [];

  async function createItem(projectId: string) {
    const raw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: randomUUID(),
        source_type: 'TEST',
        title: 'Document pont CRAAP',
        hash: `hash-${randomUUID()}`,
        published_at: new Date('2026-12-01T00:00:00Z'),
      },
    });
    return prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        title: 'Document pont CRAAP',
        content_clean: 'Contenu vérifiable pour le pont CRAAP.',
        content_excerpt: 'Contenu vérifiable pour le pont CRAAP.',
        published_at: new Date('2026-12-01T00:00:00Z'),
      },
    });
  }

  async function qualify(projectId: string, processedItemId: string) {
    return prisma.documentQualification.create({
      data: {
        project_id: projectId,
        processed_item_id: processedItemId,
        decision: 'KEEP',
        config_hash: `config-${randomUUID()}`,
        config_snapshot: { source: 'bridge-test' },
        reasons: { note: 'test' },
      },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    await prisma.$connect();
    const signals = new CraapSignalsService(prisma as any);
    craap = new CraapService(prisma as any, new OrgAccessService(prisma as any));
    bridge = new CraapPipelineBridgeService(prisma as any, signals, craap);

    await prisma.user.create({
      data: {
        id: USER_ID,
        nom: 'Owner pont CRAAP',
        email: `${runId}@test.local`,
        mot_de_passe: 'x',
        type_utilisateur: 'INDIVIDUEL',
      },
    });
    for (const suffix of ['A', 'B']) {
      const project = await prisma.project.create({
        data: {
          nom: `Pont CRAAP ${suffix}`,
          keywords: [],
          monitoring_type: 'COMPETITIVE',
          owner_user_id: USER_ID,
        },
      });
      createdProjects.push(project.id);
    }
    [projectA, projectB] = createdProjects;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.craapEvaluationReview.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.craapEvaluation.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.documentQualification.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.processedItem.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.rawItem.deleteMany({
        where: { project_id: { in: createdProjects } },
      });
      await prisma.project.deleteMany({ where: { id: { in: createdProjects } } });
      await prisma.user.deleteMany({ where: { id: USER_ID } });
      await prisma.$disconnect();
    }
  });

  it('crée une évaluation PROPOSED_RULE après qualification, avec 3 dimensions UNKNOWN', async () => {
    const item = await createItem(projectA);
    const qual = await qualify(projectA, item.id);

    const result = await bridge.evaluateAfterQualification(projectA, item.id);
    expect(result.created).toBe(true);

    const evaluation = await prisma.craapEvaluation.findFirst({
      where: { project_id: projectA, processed_item_id: item.id },
    });
    expect(evaluation).not.toBeNull();
    expect(evaluation?.origin).toBe('PROPOSED_RULE');
    expect(evaluation?.created_by_user_id).toBe(USER_ID);
    expect(evaluation?.qualification_id).toBe(qual.id);
    expect(evaluation?.currency_status).toBe('KNOWN');
    expect(evaluation?.relevance_status).toBe('KNOWN');
    expect(evaluation?.relevance_score).toBe(2);
    for (const dim of ['authority', 'accuracy', 'purpose']) {
      expect((evaluation as any)[`${dim}_status`]).toBe('UNKNOWN');
      expect((evaluation as any)[`${dim}_score`]).toBeNull();
    }
  });

  it('est idempotent au rejeu (une seule ligne par empreinte)', async () => {
    const item = await createItem(projectA);
    await qualify(projectA, item.id);

    const first = await bridge.evaluateAfterQualification(projectA, item.id);
    const second = await bridge.evaluateAfterQualification(projectA, item.id);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.evaluationId).toBe(first.evaluationId);
    const rows = await prisma.craapEvaluation.findMany({
      where: { project_id: projectA, processed_item_id: item.id },
    });
    expect(rows).toHaveLength(1);
  });

  it('isole les projets : aucun eval croisée et computeSignals refuse un item hors périmètre', async () => {
    const itemB = await createItem(projectB);
    await qualify(projectB, itemB.id);
    await bridge.evaluateAfterQualification(projectB, itemB.id);

    const rowsA = await prisma.craapEvaluation.findMany({ where: { project_id: projectA } });
    expect(rowsA.every((r) => r.processed_item_id !== itemB.id)).toBe(true);
    await expect(
      bridge.evaluateAfterQualification(projectA, itemB.id),
    ).rejects.toThrow();
  });

  it('A2 expose l’évaluation effective et respecte les reviews humaines', async () => {
    const item = await createItem(projectA);
    const qual = await qualify(projectA, item.id);
    const { evaluationId } = await bridge.evaluateAfterQualification(projectA, item.id);
    expect(evaluationId).toBeTruthy();

    // NO_REVIEWS : getEffectiveEvaluation ne résout aucune évaluation (contrat A9/C2
    // gelé) → incertitude explicite, aucune dimension ni limite inventée.
    const before = await bridge.getEffectiveContextHint(projectA, item.id);
    expect(before?.state).toBe('NO_REVIEWS');
    expect(before?.uncertainty).toBe(true);
    expect(before?.unknownDimensions).toEqual([]);
    expect(before?.limitations).toEqual([]);

    await craap.createReview(
      {
        projectId: projectA,
        processedItemId: item.id,
        craapEvaluationId: evaluationId,
        action: 'VALIDATED',
        idempotencyKey: `review-${evaluationId}`,
      },
      USER_ID,
    );

    const after = await bridge.getEffectiveContextHint(projectA, item.id);
    expect(after?.state).toBe('VALIDATED');
    expect(after?.uncertainty).toBe(false);
    expect(after?.unknownDimensions).toEqual(['authority', 'accuracy', 'purpose']);
    expect(qual.id).toBeTruthy();
  });
});
