import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationService } from '../qualification.service';

/**
 * Test 8 — intégration réelle (D6).
 *
 * Base locale uniquement. Les fixtures portent un préfixe unique et sont
 * supprimées en `afterAll` ; le test vérifie qu'il reste zéro ligne.
 * La connexion est résolue depuis `TEST_DATABASE_URL`, sinon depuis
 * `backend/.env.dev` avec le port hôte local (5434).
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
    // Depuis l'hôte, le conteneur `db:5432` est exposé sur 127.0.0.1:5434.
    url = url.replace('@db:5432', '@127.0.0.1:5434');
    return url;
  } catch {
    return null;
  }
}

const databaseUrl = resolveTestDatabaseUrl();
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase('8. Historique append-only, supersedes, idempotence et concurrence (intégration)', () => {
  const runId = `t8-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectId = `${runId}-project`;
  const projectBId = `${runId}-project-b`;

  let prisma: PrismaClient;
  let service: QualificationService;
  let itemId: string;
  let rollbackItemId: string;

  const countFor = (id: string) =>
    prisma.documentQualification.count({ where: { project_id: id } });

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl as string } } });
    await prisma.$connect();
    service = new QualificationService(prisma as unknown as PrismaService);

    await prisma.project.create({
      data: {
        id: projectId,
        nom: `P3.3 test ${runId}`,
        keywords: [],
        qualification_config: { auto_exclude: false },
        qualification_config_version: 1,
      },
    });
    await prisma.project.create({
      data: { id: projectBId, nom: `P3.3 test B ${runId}`, keywords: [] },
    });

    await prisma.projectKeyword.createMany({
      data: [
        {
          project_id: projectId,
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
          project_id: projectId,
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
        {
          project_id: projectBId,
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

    const raw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: 'test-plan',
        source_type: 'WEB',
        source_name: 'Source test P3.3',
        article_url: 'https://example.test/p33/article',
        title: 'Acquisition en Tunisie',
        content_raw: 'Contenu brut de test.',
        hash: `${runId}-raw-a`,
      },
    });
    const rollbackRaw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: 'test-plan',
        source_type: 'WEB',
        source_name: 'Source test P3.3',
        article_url: 'https://example.test/p33/rollback',
        title: 'Document rollback',
        content_raw: 'Contenu brut rollback.',
        hash: `${runId}-raw-b`,
      },
    });

    const item = await prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        title: 'Acquisition en Tunisie',
        content_clean: 'Une acquisition est annoncée en Tunisie dans le tourisme.',
        content_excerpt: 'Une acquisition est annoncée en Tunisie.',
        language: 'fr',
        source_type: 'WEB',
        source_name: 'Source test P3.3',
        article_url: 'https://example.test/p33/article?utm=1',
        published_at: new Date('2026-02-01T00:00:00.000Z'),
      },
    });
    itemId = item.id;

    const rollbackItem = await prisma.processedItem.create({
      data: {
        raw_item_id: rollbackRaw.id,
        project_id: projectId,
        title: 'Document rollback',
        content_clean: 'Une acquisition est annoncée en Tunisie.',
        language: 'fr',
        source_type: 'WEB',
        source_name: 'Source test P3.3',
        article_url: 'https://example.test/p33/rollback',
      },
    });
    rollbackItemId = rollbackItem.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    const ids = [projectId, projectBId];
    await prisma.documentQualification.deleteMany({ where: { project_id: { in: ids } } });
    await prisma.rawItem.deleteMany({ where: { project_id: { in: ids } } });
    await prisma.project.deleteMany({ where: { id: { in: ids } } });

    const leftovers = await prisma.documentQualification.count({
      where: { project_id: { in: ids } },
    });
    expect(leftovers).toBe(0);

    await prisma.$disconnect();
  });

  it('(a) première qualification ⇒ une ligne', async () => {
    const first = await service.qualifyDocument(projectId, itemId, 'MANUAL');
    expect(first.created).toBe(true);
    expect(first.result.decision).toBe('KEEP');
    expect(await countFor(projectId)).toBe(1);
  });

  it('(b) re-run même configuration et même document ⇒ no-op', async () => {
    const before = await countFor(projectId);
    const replayed = await service.qualifyDocument(projectId, itemId, 'MANUAL');
    expect(replayed.created).toBe(false);
    expect(await countFor(projectId)).toBe(before);
  });

  it('(c) configuration modifiée ⇒ nouvelle ligne + supersedes, ligne 1 inchangée', async () => {
    const rows = await prisma.documentQualification.findMany({
      where: { project_id: projectId },
      orderBy: [{ evaluated_at: 'asc' }, { id: 'asc' }],
    });
    const first = rows[0];

    await prisma.projectKeyword.updateMany({
      where: { project_id: projectId, normalized_phrase: 'acquisition' },
      data: { weight: 2 },
    });

    const created = await service.qualifyDocument(projectId, itemId, 'RECONFIGURATION');
    expect(created.created).toBe(true);
    expect(await countFor(projectId)).toBe(2);

    const second = await prisma.documentQualification.findUniqueOrThrow({
      where: { id: created.qualificationId },
    });
    expect(second.supersedes_id).toBe(first.id);
    expect(second.config_hash).not.toBe(first.config_hash);

    const firstAfter = await prisma.documentQualification.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(firstAfter.config_hash).toBe(first.config_hash);
    expect(firstAfter.matches).toEqual(first.matches);
  });

  it('(d) contenu modifié, configuration identique ⇒ nouvelle qualification', async () => {
    const before = await prisma.documentQualification.findMany({
      where: { project_id: projectId },
      orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
    });
    const previous = before[0];

    await prisma.processedItem.update({
      where: { id: itemId },
      data: {
        content_clean:
          'Une acquisition est annoncée en Tunisie dans le tourisme. Un nouveau paragraphe ajouté.',
      },
    });

    const created = await service.qualifyDocument(projectId, itemId, 'RECONFIGURATION');
    expect(created.created).toBe(true);
    expect(await countFor(projectId)).toBe(before.length + 1);

    const updated = await prisma.documentQualification.findUniqueOrThrow({
      where: { id: created.qualificationId },
    });
    expect(updated.supersedes_id).toBe(previous.id);
    expect(updated.config_hash).toBe(previous.config_hash);
    expect((updated.matches as any).meta.document_fingerprint).not.toBe(
      (previous.matches as any).meta.document_fingerprint,
    );
  });

  it('(e) deux qualifications simultanées ⇒ une seule création', async () => {
    const before = await countFor(projectId);
    await prisma.projectKeyword.updateMany({
      where: { project_id: projectId, normalized_phrase: 'acquisition' },
      data: { weight: 3 },
    });

    const [left, right] = await Promise.all([
      service.qualifyDocument(projectId, itemId, 'MANUAL'),
      service.qualifyDocument(projectId, itemId, 'MANUAL'),
    ]);

    expect([left.created, right.created].filter(Boolean)).toHaveLength(1);
    expect(await countFor(projectId)).toBe(before + 1);
  });

  it('(f) transaction annulée ⇒ aucune ligne persistée', async () => {
    const item = await prisma.processedItem.findUniqueOrThrow({ where: { id: rollbackItemId } });
    const prepared = await service.prepare(projectId, item as never);

    await expect(
      prisma.$transaction(async (tx) => {
        await service.persistInTransaction(tx, prepared, 'MANUAL');
        throw new Error('ROLLBACK_TEST');
      }),
    ).rejects.toThrow('ROLLBACK_TEST');

    const rows = await prisma.documentQualification.count({
      where: { project_id: projectId, processed_item_id: rollbackItemId },
    });
    expect(rows).toBe(0);
  });

  it('(g) métadonnées instables modifiées sans contenu ⇒ no-op (empreinte stable)', async () => {
    const before = await countFor(projectId);
    await prisma.processedItem.update({
      where: { id: itemId },
      data: { processed_at: new Date(), word_count: 999, char_count: 5000 },
    });

    const replayed = await service.qualifyDocument(projectId, itemId, 'MANUAL');
    expect(replayed.created).toBe(false);
    expect(await countFor(projectId)).toBe(before);
  });

  it('(h) la FK composite refuse une qualification croisée entre projets', async () => {
    const before = await prisma.documentQualification.count({
      where: { project_id: projectBId },
    });

    await expect(
      prisma.documentQualification.create({
        data: {
          project_id: projectBId,
          processed_item_id: itemId,
          decision: 'REVIEW',
          config_hash: 'invalid-cross-project',
          config_snapshot: {},
          reasons: [],
        },
      }),
    ).rejects.toBeTruthy();

    expect(
      await prisma.documentQualification.count({ where: { project_id: projectBId } }),
    ).toBe(before);
  });
});
