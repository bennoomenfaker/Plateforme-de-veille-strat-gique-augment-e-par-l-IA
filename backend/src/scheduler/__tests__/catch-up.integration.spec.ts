import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationService } from '../../qualification/qualification.service';
import { ProcessingService } from '../../processing/processing.service';
import { SchedulerService } from '../scheduler.service';

/**
 * Rattrapage `collecte → processing → qualification` sur la base **locale**.
 *
 * - Vérifie les lignes réellement écrites : ProcessingJob, ProcessedItem,
 *   DocumentQualification (KEEP, REVIEW, EXCLUDE).
 * - Vérifie le comportement de la requête de sélection du scheduler
 *   (`distinct` + `take`) avec des plans réels.
 * - Toutes les données créées sont supprimées en `afterAll`.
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

describeDatabase('Rattrapage scheduler → processing → qualification (intégration)', () => {
  const runId = `catchup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectId = `${runId}-project`;
  const planA = `${runId}-plan-a`;
  const planB = `${runId}-plan-b`;
  const planC = `${runId}-plan-c`;
  const planD = `${runId}-plan-d`;
  const planE = `${runId}-plan-e`;
  const planInactive = `${runId}-plan-inactive`;
  const planEnded = `${runId}-plan-ended`;
  const allPlans = [
    planA,
    planB,
    planC,
    planD,
    planE,
    planInactive,
    planEnded,
  ];
  let hypothesisId = '';

  let prisma: PrismaClient;
  let processing: ProcessingService;
  let scheduler: SchedulerService;
  const createdRawIds: string[] = [];

  async function seedRawItem(
    planId: string,
    hashKey: string,
    title: string,
    content: string,
    createdAt?: Date,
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
        ...(createdAt ? { created_at: createdAt } : {}),
      },
    });
    createdRawIds.push(row.id);
    return row;
  }

  async function cleanRawItems() {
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
    scheduler = new SchedulerService(
      prismaService,
      {} as never,
      processing,
    );

    await prisma.project.create({
      data: {
        id: projectId,
        nom: `Rattrapage ${runId}`,
        keywords: [],
        qualification_config: { auto_exclude: true },
      },
    });
    await prisma.projectKeyword.createMany({
      data: [
        {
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
        {
          project_id: projectId,
          phrase: 'rumeur',
          normalized_phrase: 'rumeur',
          group: 'EXCLUDED',
          weight: 1,
          language: 'und',
          aliases: [],
          match_mode: 'WORD',
          source: 'MANUAL',
          is_active: true,
        },
      ],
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

    const objective = await prisma.projectObjective.create({
      data: { project_id: projectId, content: 'Objectif rattrapage' },
    });
    const axis = await prisma.projectAxis.create({
      data: { objective_id: objective.id, name: 'Axe rattrapage' },
    });
    const hypothesis = await prisma.projectHypothesis.create({
      data: { axis_id: axis.id, content: 'Hypothèse rattrapage' },
    });
    hypothesisId = hypothesis.id;

    for (const [id, overrides] of [
      [planA, {}],
      [planB, {}],
      [planC, {}],
      [planD, {}],
      [planE, {}],
      [planInactive, { is_active: false }],
      [planEnded, { collection_end_date: new Date('2020-01-01T00:00:00.000Z') }],
    ] as Array<[string, Record<string, any>]>) {
      await prisma.collectionPlan.create({
        data: {
          id,
          question: `Question ${id}`,
          hypothesis_id: hypothesisId,
          ...overrides,
        },
      });
    }
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.documentQualification.deleteMany({ where: { project_id: projectId } });
    await prisma.processedItem.deleteMany({ where: { project_id: projectId } });
    await prisma.processingJob.deleteMany({
      where: { plan_id: { in: allPlans } },
    });
    await prisma.rawItem.deleteMany({ where: { project_id: projectId } });
    await prisma.projectKeyword.deleteMany({ where: { project_id: projectId } });
    await prisma.projectPerimeter.deleteMany({ where: { project_id: projectId } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.$disconnect();
  });

  it('S4 — processByPlan crée un ProcessingJob et les décisions KEEP, REVIEW, EXCLUDE', async () => {
    await seedRawItem(
      planA,
      'keep',
      'Acquisition dans le tourisme en Tunisie',
      '<p>Un groupe hôtelier annonce une acquisition en Tunisie.</p>',
    );
    await seedRawItem(
      planA,
      'review',
      'Actualités locales de la semaine',
      '<p>Le conseil municipal présente le budget annuel de la ville.</p>',
    );
    await seedRawItem(
      planA,
      'exclude',
      'Rumeur dans le tourisme',
      '<p>Une rumeur circule dans le secteur touristique.</p>',
    );

    const result = await processing.processByPlan(planA, 'SCHEDULED');

    expect(result).toEqual({
      processed: 3,
      skipped: 0,
      failed: 0,
      total: 3,
      outcome: 'DONE',
    });

    const jobs = await prisma.processingJob.findMany({
      where: { plan_id: planA },
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      trigger_type: 'SCHEDULED',
      status: 'DONE',
      total: 3,
      processed: 3,
      skipped: 0,
      failed: 0,
    });
    expect(jobs[0].finished_at).not.toBeNull();

    const processed = await prisma.processedItem.findMany({
      where: { project_id: projectId },
      orderBy: { title: 'asc' },
    });
    expect(processed).toHaveLength(3);

    const decisions: string[] = [];
    for (const item of processed) {
      const rows = await prisma.documentQualification.findMany({
        where: { processed_item_id: item.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].trigger).toBe('COLLECTION');
      decisions.push(rows[0].decision);
    }

    // Une décision existe pour chaque document, et les trois sorties sont
    // réellement produites et persistées.
    expect(decisions.sort()).toEqual(['EXCLUDE', 'KEEP', 'REVIEW']);

    const keepRow = await prisma.documentQualification.findFirst({
      where: { processed_item: { title: 'Acquisition dans le tourisme en Tunisie' } },
    });
    expect(keepRow?.found_required).toContain('acquisition');
  });

  it('S5 — second passage : aucun doublon, aucun nouveau job vide', async () => {
    const before = await prisma.documentQualification.count({
      where: { project_id: projectId },
    });

    const rerun = await processing.processByPlan(planA, 'SCHEDULED');
    expect(rerun).toEqual({
      processed: 0,
      skipped: 0,
      failed: 0,
      total: 0,
      outcome: 'SKIPPED',
    });

    // Lot 1 : un lot vide ne crée plus de ProcessingJob.
    const jobs = await prisma.processingJob.findMany({
      where: { plan_id: planA },
      orderBy: { created_at: 'asc' },
    });
    expect(jobs).toHaveLength(1);

    const after = await prisma.documentQualification.count({
      where: { project_id: projectId },
    });
    expect(after).toBe(before);
  });

  it('S6 — le cron rattrape un RawItem en attente et crée la décision', async () => {
    await seedRawItem(
      planB,
      'pending',
      'Acquisition hôtelière en Tunisie',
      '<p>Une acquisition hôtelière est annoncée en Tunisie.</p>',
    );

    await scheduler.handleProcessingCatchUp();

    const processed = await prisma.processedItem.findFirst({
      where: { raw_item: { collection_plan_id: planB } },
    });
    expect(processed).not.toBeNull();
    expect(processed!.processing_status).toBe('DONE');

    const decisions = await prisma.documentQualification.findMany({
      where: { processed_item_id: processed!.id },
    });
    expect(decisions).toHaveLength(1);
    expect(decisions[0].decision).toBe('KEEP');

    const job = await prisma.processingJob.findFirst({
      where: { plan_id: planB },
    });
    expect(job?.trigger_type).toBe('SCHEDULED');

    // Deuxième tick : le plan n'est plus éligible, aucun nouveau job.
    await scheduler.handleProcessingCatchUp();
    const jobs = await prisma.processingJob.count({ where: { plan_id: planB } });
    expect(jobs).toBe(1);
  });

  it('S7 — filtre les plans inactifs, terminés et les éléments trop anciens', async () => {
    await cleanRawItems();
    await seedRawItem(planE, 'e-active', 'Titre E actif', '<p>Contenu actif E.</p>');
    await seedRawItem(
      planInactive,
      'inactive',
      'Titre inactif',
      '<p>Contenu plan inactif.</p>',
    );
    await seedRawItem(
      planEnded,
      'ended',
      'Titre terminé',
      '<p>Contenu plan terminé.</p>',
    );
    await seedRawItem(
      planA,
      'old',
      'Titre ancien',
      '<p>Contenu ancien.</p>',
      new Date('2020-01-01T00:00:00.000Z'),
    );

    const jobsBefore = await prisma.processingJob.count({
      where: { plan_id: { in: allPlans } },
    });

    await scheduler.handleProcessingCatchUp();

    const processedPlanIds = (
      await prisma.processedItem.findMany({
        where: { raw_item_id: { in: createdRawIds } },
        select: { collection_plan_id: true },
      })
    ).map((row) => row.collection_plan_id);

    expect(processedPlanIds).toEqual([planE]);

    const jobs = await prisma.processingJob.findMany({
      where: { plan_id: { in: allPlans } },
      orderBy: { created_at: 'desc' },
      take: 1,
    });
    expect(await prisma.processingJob.count({ where: { plan_id: { in: allPlans } } })).toBe(
      jobsBefore + 1,
    );
    expect(jobs[0].plan_id).toBe(planE);

    await cleanRawItems();
  });
});
