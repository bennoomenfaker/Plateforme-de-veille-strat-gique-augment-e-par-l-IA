import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationService } from '../../qualification/qualification.service';
import { ProcessingService } from '../processing.service';

/**
 * Lot 1 — cycle automatique (intégration sur la base locale).
 *
 * Vérifie des lignes réelles : verrou de concurrence, job RUNNING récent,
 * reprise d'un ProcessedItem FAILED, plafond de tentatives, absence de job
 * vide, lot partiel/échoué et statistiques. Toutes les données créées sont
 * supprimées en `afterAll`.
 */
function resolveTestDatabaseUrl(): string | null {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  try {
    const content = readFileSync(resolve(__dirname, '../../../.env.dev'), 'utf8');
    const line = content
      .split(/\r?\n/)
      .find((entry) => entry.trim().startsWith('DATABASE_URL='));
    if (!line) return null;
    return line
      .slice(line.indexOf('=') + 1)
      .trim()
      .replace(/^"|"$/g, '')
      .replace('@db:5432', '@127.0.0.1:5434');
  } catch {
    return null;
  }
}

const databaseUrl = resolveTestDatabaseUrl();
const describeDatabase = databaseUrl ? describe : describe.skip;

jest.setTimeout(120_000);

describeDatabase('Lot 1 — cycle automatique (intégration)', () => {
  const runId = `cycle-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectId = `${runId}-project`;
  const planA = `${runId}-plan-a`;
  const planB = `${runId}-plan-b`;
  const planC = `${runId}-plan-c`;
  const planD = `${runId}-plan-d`;
  const planE = `${runId}-plan-e`;
  const planF = `${runId}-plan-f`;
  const planG = `${runId}-plan-g`;
  const planH = `${runId}-plan-h`;
  const planI = `${runId}-plan-i`;
  const allPlans = [
    planA,
    planB,
    planC,
    planD,
    planE,
    planF,
    planG,
    planH,
    planI,
  ];

  let prisma: PrismaClient;
  let processing: ProcessingService;
  const createdRawIds: string[] = [];

  async function seedRawItem(
    planId: string,
    hashKey: string,
    title = 'Acquisition dans le tourisme en Tunisie',
    content = '<p>Un groupe hôtelier annonce une acquisition en Tunisie.</p>',
  ) {
    const row = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: planId,
        source_type: 'WEB',
        source_name: `Source ${hashKey}`,
        source_url: `https://example.test/${hashKey}`,
        article_url: `https://example.test/${hashKey}/article`,
        title,
        content_raw: content,
        published_at: new Date('2026-12-15T09:00:00.000Z'),
        hash: `${runId}-${hashKey}`,
      },
    });
    createdRawIds.push(row.id);
    return row;
  }

  async function cleanRawItems() {
    if (createdRawIds.length === 0) return;
    await prisma.documentQualification.deleteMany({
      where: { processed_item: { raw_item_id: { in: createdRawIds } } },
    });
    await prisma.processedItem.deleteMany({
      where: { raw_item_id: { in: createdRawIds } },
    });
    await prisma.rawItem.deleteMany({ where: { id: { in: createdRawIds } } });
    createdRawIds.length = 0;
  }

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();
    const prismaService = prisma as unknown as PrismaService;
    const qualification = new QualificationService(prismaService);
    processing = new ProcessingService(prismaService, qualification);

    await prisma.project.create({
      data: {
        id: projectId,
        nom: `Cycle ${runId}`,
        keywords: [],
        qualification_config: { auto_exclude: true },
      },
    });
    await prisma.projectKeyword.create({
      data: {
        project_id: projectId,
        phrase: 'acquisition',
        normalized_phrase: 'acquisition',
        group: 'REQUIRED',
        weight: 1,
        language: 'und',
        aliases: [],
        match_mode: 'WORD',
        source: 'MANUAL',
        is_active: true,
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.documentQualification.deleteMany({
      where: { project_id: projectId },
    });
    await prisma.processedItem.deleteMany({
      where: { project_id: projectId },
    });
    await prisma.processingJob.deleteMany({
      where: { plan_id: { in: allPlans } },
    });
    await prisma.rawItem.deleteMany({ where: { project_id: projectId } });
    await prisma.projectKeyword.deleteMany({
      where: { project_id: projectId },
    });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanRawItems();
    await prisma.processingJob.deleteMany({
      where: { plan_id: { in: allPlans } },
    });
  });

  it('empêche deux traitements simultanés du même plan', async () => {
    await seedRawItem(planA, 'a1');
    await seedRawItem(planA, 'a2');

    const [first, second] = await Promise.all([
      processing.processByPlan(planA, 'MANUAL'),
      processing.processByPlan(planA, 'MANUAL'),
    ]);

    const outcomes = [first.outcome, second.outcome].sort();
    expect(outcomes).toEqual(['DONE', 'SKIPPED']);

    const jobs = await prisma.processingJob.findMany({
      where: { plan_id: planA },
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe('DONE');
    expect(jobs[0].processed).toBe(2);

    const processed = await prisma.processedItem.findMany({
      where: { raw_item_id: { in: createdRawIds } },
    });
    expect(processed).toHaveLength(2);
  });

  it('ignore un plan avec un job RUNNING récent puis libère un job abandonné', async () => {
    await seedRawItem(planB, 'b1');

    const running = await prisma.processingJob.create({
      data: {
        plan_id: planB,
        project_id: projectId,
        status: 'RUNNING',
        trigger_type: 'MANUAL',
        started_at: new Date(),
      },
    });

    const skipped = await processing.processByPlan(planB, 'MANUAL');
    expect(skipped.outcome).toBe('SKIPPED');
    expect(
      await prisma.processedItem.count({
        where: { raw_item_id: { in: createdRawIds } },
      }),
    ).toBe(0);
    expect(
      await prisma.processingJob.count({ where: { plan_id: planB } }),
    ).toBe(1);

    // Job bloqué au-delà de la fenêtre : marqué FAILED puis le plan repart.
    await prisma.processingJob.update({
      where: { id: running.id },
      data: { started_at: new Date('2020-01-01T00:00:00.000Z') },
    });

    const resumed = await processing.processByPlan(planB, 'SCHEDULED');
    expect(resumed.outcome).toBe('DONE');
    expect(resumed.processed).toBe(1);

    const oldJob = await prisma.processingJob.findUnique({
      where: { id: running.id },
    });
    expect(oldJob?.status).toBe('FAILED');
    expect(oldJob?.error).toBe('stale_job_abandoned');
  });

  it('ne crée aucun job vide et reste idempotent', async () => {
    const empty = await processing.processByPlan(planC, 'MANUAL');
    expect(empty.outcome).toBe('SKIPPED');
    expect(
      await prisma.processingJob.count({ where: { plan_id: planC } }),
    ).toBe(0);

    await seedRawItem(planC, 'c1');
    const first = await processing.processByPlan(planC, 'MANUAL');
    expect(first.outcome).toBe('DONE');
    const second = await processing.processByPlan(planC, 'MANUAL');
    expect(second.outcome).toBe('SKIPPED');

    expect(
      await prisma.processingJob.count({ where: { plan_id: planC } }),
    ).toBe(1);
  });

  it('reprend un FAILED et met à jour la même ligne vers DONE', async () => {
    const raw = await seedRawItem(planD, 'd1');
    const failed = await prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        collection_plan_id: planD,
        title: raw.title,
        processing_status: 'FAILED',
        error_message: 'erreur temporaire',
        metadata: {
          processing_retry: {
            attempts: 1,
            max_attempts: 3,
            exhausted: false,
            last_error: 'erreur temporaire',
            last_attempt_at: '2026-12-01T00:00:00.000Z',
          },
        },
      },
    });

    const result = await processing.processByPlan(planD, 'MANUAL');

    expect(result).toMatchObject({
      processed: 1,
      failed: 0,
      outcome: 'DONE',
    });

    const rows = await prisma.processedItem.findMany({
      where: { raw_item_id: raw.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(failed.id);
    expect(rows[0].processing_status).toBe('DONE');
    expect(rows[0].error_message).toBeNull();
    const metadata = rows[0].metadata as Record<string, any>;
    expect(metadata.processing_retry).toBeUndefined();

    const decisions = await prisma.documentQualification.findMany({
      where: { processed_item_id: rows[0].id },
    });
    expect(decisions).toHaveLength(1);
  });

  it('reprend réellement après un échec temporaire de persistance', async () => {
    const raw = await seedRawItem(planH, 'h1');
    const updateSpy = jest
      .spyOn(prisma.processedItem, 'updateMany')
      .mockRejectedValueOnce(new Error('panne temporaire'));
    const first = await processing.processByPlan(planH, 'MANUAL');
    updateSpy.mockRestore();

    expect(first.outcome).toBe('FAILED');
    const failedRow = await prisma.processedItem.findFirst({
      where: { raw_item_id: raw.id },
    });
    expect(failedRow).not.toBeNull();
    expect(failedRow!.processing_status).toBe('FAILED');
    expect(
      (failedRow!.metadata as any).processing_retry.attempts,
    ).toBe(1);

    const retry = await processing.processByPlan(planH, 'SCHEDULED');
    expect(retry.outcome).toBe('DONE');
    expect(retry.processed).toBe(1);

    const doneRow = await prisma.processedItem.findUnique({
      where: { raw_item_id: raw.id },
    });
    expect(doneRow!.id).toBe(failedRow!.id);
    expect(doneRow!.processing_status).toBe('DONE');
  });

  it('ne reprend plus un FAILED au plafond de tentatives', async () => {
    const raw = await seedRawItem(planE, 'e1');
    const failed = await prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        collection_plan_id: planE,
        title: raw.title,
        processing_status: 'FAILED',
        error_message: 'erreur permanente',
        metadata: {
          processing_retry: {
            attempts: 3,
            max_attempts: 3,
            exhausted: true,
            last_error: 'erreur permanente',
            last_attempt_at: '2026-12-01T00:00:00.000Z',
          },
        },
      },
    });

    const result = await processing.processByPlan(planE, 'MANUAL');

    expect(result.outcome).toBe('SKIPPED');
    expect(
      await prisma.processingJob.count({ where: { plan_id: planE } }),
    ).toBe(0);
    const still = await prisma.processedItem.findUnique({
      where: { id: failed.id },
    });
    expect(still!.processing_status).toBe('FAILED');
  });

  it('enregistre un lot partiel puis un lot totalement échoué', async () => {
    await seedRawItem(planF, 'f1', 'Bon document');
    await seedRawItem(planF, 'f2', 'Mauvais document');
    const original = (processing as any).processClaimedItem.bind(processing);
    const spy = jest
      .spyOn(processing as any, 'processClaimedItem')
      .mockImplementation(async (item: any, claimed: any) => {
        if (item.title === 'Mauvais document') {
          return { status: 'failed', reason: 'erreur simulée' };
        }
        return original(item, claimed);
      });

    const partial = await processing.processByPlan(planF, 'MANUAL');
    spy.mockRestore();

    expect(partial).toEqual({
      processed: 1,
      skipped: 0,
      failed: 1,
      total: 2,
      outcome: 'PARTIAL',
    });
    const partialJob = await prisma.processingJob.findFirst({
      where: { plan_id: planF },
    });
    expect(partialJob).toMatchObject({ status: 'DONE', failed: 1 });
    expect(partialJob!.error).toContain('PARTIAL');
    expect(partialJob!.logs).toMatchObject({ outcome: 'PARTIAL' });
    expect((partialJob!.logs as any).heartbeat_at).toBeTruthy();

    await seedRawItem(planG, 'g1');
    const failSpy = jest
      .spyOn(processing as any, 'processClaimedItem')
      .mockResolvedValue({ status: 'failed', reason: 'erreur simulée' });
    const failed = await processing.processByPlan(planG, 'MANUAL');
    failSpy.mockRestore();

    expect(failed.outcome).toBe('FAILED');
    const failedJob = await prisma.processingJob.findFirst({
      where: { plan_id: planG },
    });
    expect(failedJob).toMatchObject({ status: 'FAILED', failed: 1 });
    expect(failedJob!.logs).toMatchObject({ outcome: 'FAILED' });
  });

  it('getStats distingue les éléments en attente, DONE, SKIPPED et FAILED', async () => {
    const rawDone = await seedRawItem(planI, 'i-done');
    const rawSkipped = await seedRawItem(planI, 'i-skipped');
    const rawFailed = await seedRawItem(planI, 'i-failed');
    await seedRawItem(planI, 'i-pending');

    await prisma.processedItem.createMany({
      data: [
        {
          raw_item_id: rawDone.id,
          project_id: projectId,
          collection_plan_id: planI,
          processing_status: 'DONE',
          language: 'fr',
          source_type: 'WEB',
        },
        {
          raw_item_id: rawSkipped.id,
          project_id: projectId,
          collection_plan_id: planI,
          processing_status: 'SKIPPED',
          error_message: 'content_quality:EMPTY',
          source_type: 'WEB',
        },
        {
          raw_item_id: rawFailed.id,
          project_id: projectId,
          collection_plan_id: planI,
          processing_status: 'FAILED',
          error_message: 'erreur',
          source_type: 'WEB',
        },
      ],
    });

    const stats = await processing.getStats(projectId);

    expect(stats).toMatchObject({
      total_raw: 4,
      pending: 1,
      done: 1,
      skipped: 1,
      failed: 1,
      total_processed: 1,
      completion_rate: 25,
    });
  });
});
