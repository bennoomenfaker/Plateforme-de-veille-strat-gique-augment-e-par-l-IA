import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationService } from '../../qualification/qualification.service';
import { ProcessingService } from '../processing.service';

/**
 * Lot 1.1 — concurrence multi-instance (intégration PostgreSQL locale).
 *
 * Deux clients Prisma distincts et deux instances distinctes de
 * `ProcessingService` (aucun verrou JavaScript partagé). Les scénarios
 * couvrent : même projet, même plan, reprise de FAILED, heartbeat, job
 * abandonné, erreur de finalisation, protection DONE et parallélisme entre
 * projets. Toutes les données créées sont supprimées en `afterAll`.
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

describeDatabase('Lot 1.1 — cycle automatique multi-instance (intégration)', () => {
  const runId = `mi-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectA = `${runId}-project-a`;
  const projectB = `${runId}-project-b`;
  const projectIds = [projectA, projectB];
  const planProject = `${runId}-plan-project`;
  const planProjectB = `${runId}-plan-project-b`;
  const planSame = `${runId}-plan-same`;
  const planFailed = `${runId}-plan-failed`;
  const planHeartbeat = `${runId}-plan-heartbeat`;
  const planAbandoned = `${runId}-plan-abandoned`;
  const planFinalize = `${runId}-plan-finalize`;
  const planDone = `${runId}-plan-done`;
  const allPlans = [
    planProject,
    planProjectB,
    planSame,
    planFailed,
    planHeartbeat,
    planAbandoned,
    planFinalize,
    planDone,
  ];

  let prismaA: PrismaClient;
  let prismaB: PrismaClient;
  let serviceA: ProcessingService;
  let serviceB: ProcessingService;
  const createdRawIds: string[] = [];

  async function seedRawItem(
    projectId: string,
    planId: string,
    hashKey: string,
    title = 'Acquisition dans le tourisme en Tunisie',
    content = '<p>Un groupe hôtelier annonce une acquisition en Tunisie.</p>',
  ) {
    const row = await prismaA.rawItem.create({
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

  async function cleanData() {
    await prismaA.documentQualification.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    await prismaA.processedItem.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    await prismaA.processingJob.deleteMany({
      where: {
        OR: [
          { project_id: { in: projectIds } },
          { plan_id: { in: allPlans } },
        ],
      },
    });
    await prismaA.rawItem.deleteMany({
      where: { project_id: { in: projectIds } },
    });
    createdRawIds.length = 0;
  }

  beforeAll(async () => {
    prismaA = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    prismaB = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prismaA.$connect();
    await prismaB.$connect();

    const serviceAAdapter = prismaA as unknown as PrismaService;
    const serviceBAdapter = prismaB as unknown as PrismaService;
    serviceA = new ProcessingService(
      serviceAAdapter,
      new QualificationService(serviceAAdapter),
    );
    serviceB = new ProcessingService(
      serviceBAdapter,
      new QualificationService(serviceBAdapter),
    );

    for (const [projectId, label] of [
      [projectA, 'A'],
      [projectB, 'B'],
    ]) {
      await prismaA.project.create({
        data: {
          id: projectId,
          nom: `Multi ${label} ${runId}`,
          keywords: [],
          qualification_config: { auto_exclude: true },
        },
      });
      await prismaA.projectKeyword.create({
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
    }
  });

  afterAll(async () => {
    if (prismaA) {
      await cleanData();
      await prismaA.projectKeyword.deleteMany({
        where: { project_id: { in: projectIds } },
      });
      await prismaA.project.deleteMany({
        where: { id: { in: projectIds } },
      });
      await prismaA.$disconnect();
    }
    if (prismaB) await prismaB.$disconnect();
  });

  beforeEach(async () => {
    await cleanData();
  });

  it('1. deux appels simultanés sur le même projet : un seul traitement effectif', async () => {
    await seedRawItem(projectA, planProject, 'p1');
    await seedRawItem(projectA, planProject, 'p2');

    const [first, second] = await Promise.all([
      serviceA.processProject(projectA),
      serviceB.processProject(projectA),
    ]);

    expect([first.outcome, second.outcome].sort()).toEqual(['DONE', 'SKIPPED']);
    const jobs = await prismaA.processingJob.findMany({
      where: { project_id: projectA },
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].processed).toBe(2);

    const processed = await prismaA.processedItem.findMany({
      where: { raw_item_id: { in: createdRawIds } },
    });
    expect(processed).toHaveLength(2);
    expect(processed.every((row) => row.processing_status === 'DONE')).toBe(true);
  });

  it('2. deux appels simultanés sur le même plan : un seul job actif', async () => {
    await seedRawItem(projectA, planSame, 's1');

    const [first, second] = await Promise.all([
      serviceA.processByPlan(planSame, 'SCHEDULED'),
      serviceB.processByPlan(planSame, 'SCHEDULED'),
    ]);

    expect([first.outcome, second.outcome].sort()).toEqual(['DONE', 'SKIPPED']);
    const jobs = await prismaA.processingJob.findMany({
      where: { plan_id: planSame },
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: 'DONE', processed: 1 });
  });

  it('3. deux reprises simultanées d’un FAILED : une seule réservation et une seule tentative', async () => {
    const raw = await seedRawItem(projectA, planFailed, 'f1');
    const failed = await prismaA.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectA,
        collection_plan_id: planFailed,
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

    // Réservation directe concurrente (bypass du verrou de job) : une seule
    // instance obtient le document et le compteur passe de 1 à 2.
    const [claimA, claimB] = await Promise.all([
      (serviceA as any).claimItem(raw),
      (serviceB as any).claimItem(raw),
    ]);
    const winners = [claimA, claimB].filter(Boolean);
    expect(winners).toHaveLength(1);
    expect(winners[0].metadata.processing_retry.attempts).toBe(2);
    expect(winners[0].attempts).toBe(2);

    // Remise en FAILED pour tester la reprise complète concurrente par plan.
    await prismaA.processedItem.update({
      where: { id: failed.id },
      data: {
        processing_status: 'FAILED',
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

    const [first, second] = await Promise.all([
      serviceA.processByPlan(planFailed, 'SCHEDULED'),
      serviceB.processByPlan(planFailed, 'SCHEDULED'),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['DONE', 'SKIPPED']);

    const rows = await prismaA.processedItem.findMany({
      where: { raw_item_id: raw.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].processing_status).toBe('DONE');
    expect((rows[0].metadata as any)?.processing_retry).toBeUndefined();
    const jobs = await prismaA.processingJob.findMany({
      where: { plan_id: planFailed },
    });
    expect(jobs).toHaveLength(1);
    const decisions = await prismaA.documentQualification.findMany({
      where: { processed_item_id: failed.id },
    });
    expect(decisions).toHaveLength(1);
  });

  it('4. un job actif depuis plus de 15 minutes avec heartbeat récent reste RUNNING', async () => {
    await seedRawItem(projectA, planHeartbeat, 'hb1');
    const oldStart = new Date(Date.now() - 60 * 60 * 1000);
    const activeJob = await prismaA.processingJob.create({
      data: {
        plan_id: planHeartbeat,
        project_id: projectA,
        status: 'RUNNING',
        trigger_type: 'MANUAL',
        started_at: oldStart,
        logs: { heartbeat_at: new Date().toISOString() } as any,
      },
    });

    const result = await serviceA.processByPlan(planHeartbeat, 'SCHEDULED');

    expect(result.outcome).toBe('SKIPPED');
    const job = await prismaA.processingJob.findUnique({
      where: { id: activeJob.id },
    });
    expect(job?.status).toBe('RUNNING');
    expect(job?.error).toBeNull();
    expect(
      await prismaA.processingJob.count({ where: { plan_id: planHeartbeat } }),
    ).toBe(1);
    expect(
      await prismaA.processedItem.count({
        where: { raw_item_id: { in: createdRawIds } },
      }),
    ).toBe(0);
  });

  it('5. un job réellement abandonné est repris sans double traitement', async () => {
    const raw = await seedRawItem(projectA, planAbandoned, 'ab1');
    const old = new Date(Date.now() - 60 * 60 * 1000);
    const abandonedJob = await prismaA.processingJob.create({
      data: {
        plan_id: planAbandoned,
        project_id: projectA,
        status: 'RUNNING',
        trigger_type: 'SCHEDULED',
        started_at: old,
        logs: { heartbeat_at: old.toISOString() } as any,
      },
    });
    const abandonedClaim = await prismaA.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectA,
        collection_plan_id: planAbandoned,
        title: raw.title,
        processing_status: 'RUNNING',
        processed_at: old,
        metadata: {
          processing_retry: {
            attempts: 1,
            max_attempts: 3,
            exhausted: false,
            last_error: '',
            last_attempt_at: old.toISOString(),
          },
        },
      },
    });

    const result = await serviceA.processByPlan(planAbandoned, 'SCHEDULED');

    expect(result).toMatchObject({ processed: 1, failed: 0, outcome: 'DONE' });
    const oldJob = await prismaA.processingJob.findUnique({
      where: { id: abandonedJob.id },
    });
    expect(oldJob?.status).toBe('FAILED');
    expect(oldJob?.error).toBe('stale_job_abandoned');

    const rows = await prismaA.processedItem.findMany({
      where: { raw_item_id: raw.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(abandonedClaim.id);
    expect(rows[0].processing_status).toBe('DONE');
    expect(
      await prismaA.documentQualification.count({
        where: { processed_item_id: abandonedClaim.id },
      }),
    ).toBe(1);
    expect(
      await prismaA.processingJob.count({ where: { plan_id: planAbandoned } }),
    ).toBe(2);
  });

  it('6. une erreur de finalisation laisse un état observable et réconciliable', async () => {
    await seedRawItem(projectA, planFinalize, 'fin1');
    const originalUpdateMany = prismaA.processingJob.updateMany.bind(
      prismaA.processingJob,
    );
    const updateSpy = (
      jest.spyOn(prismaA.processingJob, 'updateMany') as unknown as jest.Mock
    ).mockImplementation(async (args: any) => {
      // Laisse passer le heartbeat, rejette toute finalisation terminale.
      if (args?.data?.status) throw new Error('finalization failed');
      return originalUpdateMany(args);
    });

    await expect(
      serviceA.processByPlan(planFinalize, 'MANUAL'),
    ).rejects.toThrow('finalization failed');
    updateSpy.mockRestore();

    const job = await prismaA.processingJob.findFirst({
      where: { plan_id: planFinalize },
    });
    expect(job).not.toBeNull();
    expect(job!.status).toBe('RUNNING');
    const processed = await prismaA.processedItem.findFirst({
      where: { raw_item_id: { in: createdRawIds } },
    });
    expect(processed?.processing_status).toBe('DONE');

    // La réconciliation des jobs abandonnés rend l'état cohérent.
    await prismaA.processingJob.update({
      where: { id: job!.id },
      data: {
        started_at: new Date('2020-01-01T00:00:00.000Z'),
        logs: { heartbeat_at: '2020-01-01T00:00:00.000Z' } as any,
      },
    });
    const reconciled = await serviceB.reconcileAbandonedJobs({
      projectId: projectA,
    });
    expect(reconciled.jobs).toBeGreaterThanOrEqual(1);
    const after = await prismaA.processingJob.findUnique({
      where: { id: job!.id },
    });
    expect(after?.status).toBe('FAILED');
    expect(after?.error).toBe('stale_job_abandoned');
  });

  it('7. une exécution DONE ne peut pas redevenir FAILED', async () => {
    const raw = await seedRawItem(projectA, planDone, 'done1');
    const first = await serviceA.processByPlan(planDone, 'MANUAL');
    expect(first.outcome).toBe('DONE');
    const doneRow = await prismaA.processedItem.findUnique({
      where: { raw_item_id: raw.id },
    });
    expect(doneRow?.processing_status).toBe('DONE');
    const qualificationsBefore = await prismaA.documentQualification.count({
      where: { processed_item_id: doneRow!.id },
    });

    // Simule une exécution concurrente qui détient une ancienne réservation
    // puis échoue : la mise à jour conditionnelle ne doit pas écraser DONE.
    const brokenRaw: any = {
      id: raw.id,
      project_id: projectA,
      collection_plan_id: planDone,
      source_type: 'WEB',
      title: raw.title,
      get content_raw(): string {
        throw new Error('échec simulé après DONE');
      },
    };
    const lateResult = await (serviceB as any).processClaimedItem(brokenRaw, {
      id: doneRow!.id,
      metadata: {},
      attempts: 1,
    });
    expect(lateResult.status).toBe('skipped');
    expect(lateResult.reason).toBe('claim_lost');

    const finalRow = await prismaA.processedItem.findUnique({
      where: { id: doneRow!.id },
    });
    expect(finalRow?.processing_status).toBe('DONE');
    expect(finalRow?.error_message).toBeNull();
    expect(
      await prismaA.documentQualification.count({
        where: { processed_item_id: doneRow!.id },
      }),
    ).toBe(qualificationsBefore);
  });

  it('8. deux projets différents peuvent être traités en parallèle', async () => {
    await seedRawItem(projectA, planProject, 'par-a', 'Acquisition projet A');
    await seedRawItem(projectB, planProjectB, 'par-b', 'Acquisition projet B');

    const [resultA, resultB] = await Promise.all([
      serviceA.processProject(projectA),
      serviceB.processProject(projectB),
    ]);

    expect(resultA.outcome).toBe('DONE');
    expect(resultB.outcome).toBe('DONE');
    expect(await prismaA.processingJob.count({ where: { project_id: projectA } })).toBe(1);
    expect(await prismaA.processingJob.count({ where: { project_id: projectB } })).toBe(1);
    const processedA = await prismaA.processedItem.findFirst({
      where: { project_id: projectA },
    });
    const processedB = await prismaA.processedItem.findFirst({
      where: { project_id: projectB },
    });
    expect(processedA?.processing_status).toBe('DONE');
    expect(processedB?.processing_status).toBe('DONE');
  });
});
