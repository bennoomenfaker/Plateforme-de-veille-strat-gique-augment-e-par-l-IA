import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '../../../../generated/prisma';
import { PrismaService } from '../../../prisma/prisma.service';
import { QualificationService } from '../../qualification.service';
import { ProjectConfigurationService } from '../project-configuration.service';

/**
 * T-5.13 — preuve de bout en bout du CRUD de configuration.
 *
 * Objectif : vérifier la boucle produit réelle, pas seulement le CRUD.
 *   1. un document est qualifié REVIEW avec un REQUIRED non satisfait ;
 *   2. un mot-clé EXCLUDED est créé via le service de configuration ;
 *   3. la re-qualification (`onlyStale`) détecte le nouveau `config_hash`,
 *      crée une nouvelle décision append-only et passe le document en EXCLUDE.
 *
 * Base locale uniquement ; fixtures préfixées et supprimées en `afterAll`.
 */
function resolveTestDatabaseUrl(): string | null {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  try {
    const envPath = resolve(__dirname, '../../../../.env.dev');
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

describeDatabase('T-5.13 — CRUD de configuration puis re-qualification', () => {
  const runId = `t513e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const projectId = `${runId}-project`;

  let prisma: PrismaClient;
  let qualification: QualificationService;
  let configuration: ProjectConfigurationService;
  let ownerId: string;
  let itemId: string;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl as string } },
    });
    await prisma.$connect();
    const prismaService = prisma as unknown as PrismaService;
    qualification = new QualificationService(prismaService);
    configuration = new ProjectConfigurationService(prismaService, qualification);

    const owner = await prisma.user.create({
      data: {
        nom: `T513 e2e owner ${runId}`,
        email: `${runId}-owner@example.test`,
        mot_de_passe: 'not-a-real-hash',
        type_utilisateur: 'INDIVIDUEL',
      },
    });
    ownerId = owner.id;

    await prisma.project.create({
      data: {
        id: projectId,
        nom: `T513 e2e ${runId}`,
        keywords: [],
        owner_user_id: owner.id,
        // L'auto-exclusion doit être armée pour produire EXCLUDE.
        qualification_config: { auto_exclude: true },
      },
    });

    const raw = await prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: `${runId}-plan`,
        source_type: 'WEB',
        source_name: 'Source T513',
        article_url: 'https://example.test/t513/article',
        title: 'Offre promotionnelle en Tunisie',
        content_raw:
          'Une offre promotionnelle est annoncée sur la côte tunisienne.',
        hash: `${runId}-raw`,
      },
    });

    const item = await prisma.processedItem.create({
      data: {
        raw_item_id: raw.id,
        project_id: projectId,
        title: 'Offre promotionnelle en Tunisie',
        content_clean:
          'Une offre promotionnelle est annoncée sur la côte tunisienne.',
        content_excerpt: 'Une offre promotionnelle est annoncée.',
        language: 'fr',
        source_type: 'WEB',
        source_name: 'Source T513',
        article_url: 'https://example.test/t513/article',
      },
    });
    itemId = item.id;

    // Configuration initiale : un REQUIRED absent du document, aucun EXCLUDED.
    await configuration.createKeyword(projectId, {
      phrase: 'acquisition',
      group: 'REQUIRED',
      language: 'fr',
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.documentQualification.deleteMany({
      where: { project_id: projectId },
    });
    await prisma.processedItem.deleteMany({ where: { project_id: projectId } });
    await prisma.rawItem.deleteMany({ where: { project_id: projectId } });
    await prisma.projectKeyword.deleteMany({ where: { project_id: projectId } });
    await prisma.competitor.deleteMany({ where: { project_id: projectId } });
    await prisma.projectPerimeter.deleteMany({
      where: { project_id: projectId },
    });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
    await prisma.$disconnect();
  });

  it('passe un document de REVIEW à EXCLUDE après ajout d’un mot-clé exclu', async () => {
    // 1. Qualification initiale.
    const firstRun = await qualification.runProject(projectId, {
      onlyStale: true,
      limit: 10,
    });
    expect(firstRun.created).toBe(1);
    expect(firstRun.failed).toBe(0);

    const firstDecision = await prisma.documentQualification.findFirst({
      where: { project_id: projectId, processed_item_id: itemId },
      orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
    });
    expect(firstDecision?.decision).toBe('REVIEW');

    // 2. Création du mot-clé EXCLUDED via le service de configuration.
    const created = await configuration.createKeyword(projectId, {
      phrase: 'promotionnelle',
      group: 'EXCLUDED',
      language: 'fr',
    });
    expect(created.item.group).toBe('EXCLUDED');
    expect(created.config_version).toBeGreaterThan(1);

    // 3. Le nouveau hash rend la décision obsolète : la re-qualification doit
    //    sélectionner le document et créer une seconde décision.
    const secondRun = await qualification.runProject(projectId, {
      onlyStale: true,
      limit: 10,
    });
    expect(secondRun.scanned).toBeGreaterThanOrEqual(1);
    expect(secondRun.selected).toBe(1);
    expect(secondRun.created).toBe(1);
    expect(secondRun.unchanged).toBe(0);
    expect(secondRun.failed).toBe(0);

    const decisions = await prisma.documentQualification.findMany({
      where: { project_id: projectId, processed_item_id: itemId },
      orderBy: [{ evaluated_at: 'asc' }, { id: 'asc' }],
    });
    expect(decisions).toHaveLength(2);

    const [first, second] = decisions;
    expect(first.config_hash).not.toBe(second.config_hash);
    expect(second.decision).toBe('EXCLUDE');
    // Historique append-only : la nouvelle décision référence l'ancienne.
    expect(second.supersedes_id).toBe(first.id);

    // 4. Rejouer sans changement de configuration doit être idempotent.
    const thirdRun = await qualification.runProject(projectId, {
      onlyStale: true,
      limit: 10,
    });
    expect(thirdRun.created).toBe(0);
    expect(thirdRun.unchanged).toBe(0);
    expect(thirdRun.selected).toBe(0);
    await expect(
      prisma.documentQualification.count({
        where: { project_id: projectId, processed_item_id: itemId },
      }),
    ).resolves.toBe(2);
  });
});
