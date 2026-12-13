import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { NoiseService } from '../noise.service';

/**
 * T-6.2 — intégration réelle de la mesure de bruit sur base **locale**.
 *
 * Vérifie la chaîne complète : plan de collecte → journal de collecte →
 * `RawItem` / `ProcessedItem` / `DocumentQualification` → agrégats. Fixtures
 * préfixées et supprimées en `afterAll`.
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

describeDatabase('T-6.2 — mesure du bruit (intégration)', () => {
  const runId = `t62-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectId = `${runId}-proj`;
  const planId = `${runId}-plan`;

  let prisma: PrismaClient;
  let noise: NoiseService;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();
    noise = new NoiseService(prisma as unknown as PrismaService);

    await prisma.project.create({
      data: {
        id: projectId,
        nom: `T62 projet ${runId}`,
        keywords: [],
        qualification_config: { auto_exclude: true },
      },
    });
    const objective = await prisma.projectObjective.create({
      data: { content: 'Objectif T6.2', project_id: projectId, priority: 1 },
    });
    const axis = await prisma.projectAxis.create({
      data: { name: 'Axe T6.2', objective_id: objective.id, priority: 1 },
    });
    const hypothesis = await prisma.projectHypothesis.create({
      data: { content: 'Hypothèse T6.2', axis_id: axis.id, priority: 1 },
    });
    await prisma.collectionPlan.create({
      data: {
        id: planId,
        question: 'Quelles tendances ?',
        hypothesis_id: hypothesis.id,
        priority: 1,
      },
    });
    await prisma.collectionJob.create({
      data: {
        collection_plan_id: planId,
        status: 'DONE',
        trigger_type: 'MANUAL',
        logs: {
          collected: 1,
          duplicates: 1,
          failed: 0,
          sources: [{ source: 'https://x.test', errors: 0 }],
        },
      },
    });

    // Document 1 : traité, quasi-doublon, exclu du périmètre.
    const raw1 = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: planId,
        source_type: 'WEB',
        source_name: 'Source T6.2',
        source_url: 'https://example.test/t62-a',
        article_url: 'https://example.test/t62-a/article',
        title: 'Titre T6.2 A',
        content_raw: 'Contenu T6.2 A',
        hash: `${runId}-a`,
      },
    });
    const processed1 = await prisma.processedItem.create({
      data: {
        raw_item_id: raw1.id,
        project_id: projectId,
        collection_plan_id: planId,
        title: 'Titre T6.2 A',
        content_clean: 'Contenu T6.2 A '.repeat(20),
        processing_status: 'DONE',
        metadata: {
          duplicate: {
            status: 'SUSPECTED',
            method: 'CONTENT_SHINGLE',
            of_processed_item_id: 'other',
            score: 0.9,
          },
        },
      },
    });
    await prisma.documentQualification.create({
      data: {
        project_id: projectId,
        processed_item_id: processed1.id,
        decision: 'EXCLUDE',
        geo_decision: 'OUT_OF_SCOPE',
        config_hash: 'test-hash',
        config_snapshot: {},
        reasons: [{ code: 'GEO_OUT_OF_SCOPE' }],
        trigger: 'COLLECTION',
      },
    });

    // Document 2 : incomplet (T-4.4), jamais qualifié.
    const raw2 = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: planId,
        source_type: 'WEB',
        source_name: 'Source T6.2',
        source_url: 'https://example.test/t62-b',
        article_url: 'https://example.test/t62-b/article',
        title: 'Titre T6.2 B',
        content_raw: '',
        hash: `${runId}-b`,
      },
    });
    await prisma.processedItem.create({
      data: {
        raw_item_id: raw2.id,
        project_id: projectId,
        collection_plan_id: planId,
        title: 'Titre T6.2 B',
        content_clean: null,
        processing_status: 'SKIPPED',
        error_message: 'content_quality:TITLE_ONLY',
        metadata: {
          content_quality: {
            status: 'TITLE_ONLY',
            excludedFromQualification: true,
            reasons: ['body_empty'],
          },
        },
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.documentQualification.deleteMany({ where: { project_id: projectId } });
    await prisma.processedItem.deleteMany({ where: { project_id: projectId } });
    await prisma.rawItem.deleteMany({ where: { project_id: projectId } });
    await prisma.collectionJob.deleteMany({ where: { collection_plan_id: planId } });
    await prisma.collectionPlan.deleteMany({ where: { id: planId } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.$disconnect();
  });

  it('agrège les documents vus, le bruit et le hors périmètre', async () => {
    const result = await noise.getStats(projectId, {});

    expect(result.raw_items).toBe(2);
    expect(result.exact_duplicates).toBe(1);
    expect(result.documents_seen).toBe(3);
    expect(result.processed.total).toBe(2);
    expect(result.processed.done).toBe(1);
    expect(result.processed.skipped).toBe(1);

    expect(result.noise.by_category.near_duplicates).toBe(1);
    expect(result.noise.by_category.incomplete).toBe(1);
    expect(result.noise.by_category.out_of_scope).toBe(1);
    // Le document 1 cumule deux motifs : il reste un seul document bruité.
    expect(result.noise.total).toBe(3);
    expect(result.noise.rate).toBe(1);
  });

  it('filtre par plan de collecte et refuse un plan étranger', async () => {
    const scoped = await noise.getStats(projectId, { plan_id: planId });
    expect(scoped.scope.plan_id).toBe(planId);
    expect(scoped.documents_seen).toBe(3);
    expect(scoped.by_plan).toHaveLength(1);
    expect(scoped.by_plan[0].plan_question).toBe('Quelles tendances ?');

    await expect(
      noise.getStats(projectId, { plan_id: `${runId}-inconnu` }),
    ).rejects.toBeTruthy();
  });

  it('ne renvoie jamais de taux négatif ni supérieur à 1', async () => {
    const result = await noise.getStats(projectId, {});
    expect(result.noise.rate).toBeGreaterThanOrEqual(0);
    expect(result.noise.rate).toBeLessThanOrEqual(1);
    expect(result.technical.rate).toBeGreaterThanOrEqual(0);
    expect(result.technical.rate).toBeLessThanOrEqual(1);
  });
});
