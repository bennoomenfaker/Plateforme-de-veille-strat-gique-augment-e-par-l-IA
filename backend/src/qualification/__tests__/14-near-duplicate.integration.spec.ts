import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationService } from '../qualification.service';

/**
 * Arbitrage 2026-12-12 — quasi-doublon `SUSPECTED` ⇒ `REVIEW` (intégration).
 *
 * Vérifie le chemin réel : le statut est lu depuis
 * `ProcessedItem.metadata.duplicate`, il plafonne un `KEEP`, il rend la
 * décision obsolète pour `onlyStale`, la nouvelle décision est append-only et
 * un second passage est idempotent.
 *
 * Base locale uniquement ; fixtures préfixées et supprimées en `afterAll`.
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
    let url = line.slice(line.indexOf('=') + 1).trim().replace(/^"|"$/g, '');
    url = url.replace('@db:5432', '@127.0.0.1:5434');
    return url;
  } catch {
    return null;
  }
}

const databaseUrl = resolveTestDatabaseUrl();
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase('14. Quasi-doublon SUSPECTED → REVIEW (intégration)', () => {
  const runId = `t14-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectId = `${runId}-project`;
  const itemId = `${runId}-item`;

  let prisma: PrismaClient;
  let service: QualificationService;
  let ownerId: string;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();
    service = new QualificationService(prisma as unknown as PrismaService);

    const owner = await prisma.user.create({
      data: {
        nom: `T14 owner ${runId}`,
        email: `${runId}-owner@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'INDIVIDUEL',
      },
    });
    ownerId = owner.id;

    await prisma.project.create({
      data: {
        id: projectId,
        nom: `T14 ${runId}`,
        keywords: [],
        owner_user_id: owner.id,
        qualification_config: { auto_exclude: false },
        qualification_config_version: 1,
        qualification_keywords: {
          create: [
            {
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
          ],
        },
        perimeters: {
          create: [
            {
              name: 'Tunisie',
              normalized_value: 'tunisie',
              type: 'GEOGRAPHIC',
              aliases: [],
              is_active: true,
            },
          ],
        },
      },
    });

    const raw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: `${runId}-plan`,
        source_type: 'WEB',
        source_name: 'Source T14',
        article_url: 'https://example.test/t14/article',
        title: 'Stratégie d’acquisition en Tunisie',
        content_raw:
          'Un groupe hôtelier annonce une stratégie d’acquisition en Tunisie.',
        hash: `${runId}-raw`,
      },
    });

    await prisma.processedItem.create({
      data: {
        id: itemId,
        raw_item_id: raw.id,
        project_id: projectId,
        title: 'Stratégie d’acquisition en Tunisie',
        content_clean:
          'Un groupe hôtelier annonce une stratégie d’acquisition en Tunisie.',
        content_excerpt: 'Stratégie d’acquisition en Tunisie.',
        language: 'fr',
        source_type: 'WEB',
        source_name: 'Source T14',
        article_url: 'https://example.test/t14/article',
        metadata: {},
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.documentQualification.deleteMany({
      where: { project_id: projectId },
    });
    await prisma.informationTag.deleteMany({ where: { project_id: projectId } });
    await prisma.processedItem.deleteMany({ where: { project_id: projectId } });
    await prisma.rawItem.deleteMany({ where: { project_id: projectId } });
    await prisma.projectKeyword.deleteMany({ where: { project_id: projectId } });
    await prisma.projectPerimeter.deleteMany({ where: { project_id: projectId } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
    await prisma.$disconnect();
  });

  it('plafonne KEEP à REVIEW quand la suspicion apparaît, puis reste idempotent', async () => {
    const first = await service.runProject(projectId, { onlyStale: true, limit: 10 });
    expect(first.created).toBe(1);
    expect(first.failed).toBe(0);

    const firstDecision = await prisma.documentQualification.findFirst({
      where: { project_id: projectId, processed_item_id: itemId },
      orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
    });
    expect(firstDecision?.decision).toBe('KEEP');
    expect(firstDecision?.matches).toMatchObject({
      meta: { near_duplicate: { status: 'NONE' } },
    });

    // Le pré-traitement signale un quasi-doublon après la première décision.
    await prisma.processedItem.update({
      where: { id: itemId },
      data: {
        metadata: {
          duplicate: {
            status: 'SUSPECTED',
            score: 0.844,
            method: 'CONTENT_SHINGLE',
            of_processed_item_id: `${runId}-other`,
            version: 't4.5-v1',
          },
        },
      },
    });

    const second = await service.runProject(projectId, {
      onlyStale: true,
      limit: 10,
    });
    expect(second.scanned).toBeGreaterThanOrEqual(1);
    expect(second.selected).toBe(1);
    expect(second.created).toBe(1);

    const decisions = await prisma.documentQualification.findMany({
      where: { project_id: projectId, processed_item_id: itemId },
      orderBy: [{ evaluated_at: 'asc' }, { id: 'asc' }],
    });
    expect(decisions).toHaveLength(2);

    const [firstRow, secondRow] = decisions;
    expect(secondRow.decision).toBe('REVIEW');
    expect(secondRow.supersedes_id).toBe(firstRow.id);
    const codes = (secondRow.reasons as Array<{ code: string }>).map(
      (item) => item.code,
    );
    expect(codes).toContain('NEAR_DUPLICATE_SUSPECTED');
    expect(secondRow.matches).toMatchObject({
      meta: {
        near_duplicate: {
          status: 'SUSPECTED',
          score: 0.844,
          method: 'CONTENT_SHINGLE',
        },
      },
    });
    expect(secondRow.config_hash).toBe(firstRow.config_hash);

    // Aucun changement supplémentaire : le troisième passage ne crée rien.
    const third = await service.runProject(projectId, { onlyStale: true, limit: 10 });
    expect(third.selected).toBe(0);
    expect(third.created).toBe(0);
    await expect(
      prisma.documentQualification.count({
        where: { project_id: projectId, processed_item_id: itemId },
      }),
    ).resolves.toBe(2);

    // Et une qualification unitaire (MANUAL) est aussi idempotente.
    const manual = await service.qualifyDocument(projectId, itemId, 'MANUAL');
    expect(manual.created).toBe(false);
    expect(manual.result.decision).toBe('REVIEW');
  });
});
