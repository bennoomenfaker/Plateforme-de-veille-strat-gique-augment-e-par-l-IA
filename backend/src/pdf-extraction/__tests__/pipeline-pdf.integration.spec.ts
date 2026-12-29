import * as crypto from 'crypto';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { OrgAccessService } from '../../common/org-access.service';
import { MinioStorageService } from '../../storage/minio-storage.service';
import { StorageSettings, buildDocumentKey } from '../../storage/storage.types';
import { UploadService } from '../../upload/upload.service';
import { CollectionManager } from '../../collection-engine/collection.manager';
import { KeywordFilter } from '../../collection-engine/filters/keyword.filter';
import { PdfExtractorService } from '../pdf-extractor.service';
import { DocumentExtractorService } from '../document-extractor.service';
import { ProcessingService } from '../../processing/processing.service';
import { QualificationService } from '../../qualification/qualification.service';
import { ClamAvService } from '../../antivirus/clamav.service';

/**
 * Bout en bout : PDF collecté (A) et PDF importé (B) jusqu'à la qualification.
 *
 * - Base **locale** et MinIO **local** uniquement, objets et lignes supprimés
 *   en `afterAll`.
 * - Le téléchargement réseau du scénario A est simulé : le fichier de fixture
 *   est déposé dans MinIO puis la chaîne réelle reprend (extraction, RawItem,
 *   traitement, qualification). Les règles de collecte et de sécurité réseau
 *   sont testées par les specs de l'étape 1.
 * - Ignoré si MinIO ou PostgreSQL ne sont pas disponibles, ou si le backend
 *   n'est pas compilé (processus fils d'extraction).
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

const PDF_FIXTURES = resolve(__dirname, '../../../test/fixtures/pdf');
const databaseUrl = resolveTestDatabaseUrl();
const minioEndpoint = process.env.MINIO_TEST_ENDPOINT;
const clamavEndpoint = process.env.CLAMAV_TEST_HOST;
const childBuilt = [
  resolve(__dirname, '../pdf-extract.child.js'),
  resolve(process.cwd(), 'dist/pdf-extraction/pdf-extract.child.js'),
].some((candidate) => existsSync(candidate));
const enabled = Boolean(databaseUrl && minioEndpoint && clamavEndpoint && childBuilt);
const describeIntegration = enabled ? describe : describe.skip;

jest.setTimeout(180_000);

describeIntegration('Pipeline PDF — collecte et upload (intégration)', () => {
  const runId = `pp${Date.now().toString(36)}`;
  const tmpDir = resolve('/tmp/veille-pipeline-pdf', runId);
  const userId = `${runId}-user`;
  const orgId = `${runId}-org`;
  const projectId = `${runId}-project`;
  let planId = '';
  let prisma: PrismaClient;
  let storage: MinioStorageService;
  let upload: UploadService;
  let manager: CollectionManager;
  let processing: ProcessingService;
  const objectKeys: string[] = [];

  const settings: StorageSettings = {
    provider: 'minio',
    endpoint: minioEndpoint || '',
    port: Number(process.env.MINIO_TEST_PORT || 9100),
    useSsl: process.env.MINIO_TEST_USE_SSL === 'true',
    accessKey: process.env.MINIO_TEST_ACCESS_KEY || '',
    secretKey: process.env.MINIO_TEST_SECRET_KEY || '',
    bucket: process.env.MINIO_TEST_BUCKET || 'veilleai-tests',
    region: 'us-east-1',
    presignTtlSeconds: 300,
    localRoot: process.cwd(),
    maxObjectBytes: 50 * 1024 * 1024,
  };

  const uploadFixture = async (name: string) => {
    mkdirSync(tmpDir, { recursive: true });
    const filePath = join(tmpDir, name);
    writeFileSync(filePath, readFileSync(join(PDF_FIXTURES, name)));
    return {
      path: filePath,
      originalname: name,
      size: readFileSync(filePath).length,
      mimetype: 'application/pdf',
    };
  };

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl as string } } });
    // CI isolée : base neuve sans schéma. `migrate deploy` est idempotent ;
    // sur une base déjà migrée (dev local), il ne fait rien.
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: resolve(__dirname, '../../..'),
      env: { ...process.env, DATABASE_URL: databaseUrl as string },
      stdio: 'inherit',
    });
    await prisma.$connect();
    const prismaService = prisma as unknown as PrismaService;

    storage = new MinioStorageService(settings);
    await storage.ensureReady();
    const documents = new DocumentExtractorService(new PdfExtractorService(storage));

    await prisma.user.create({
      data: {
        id: userId,
        nom: `Pipeline ${runId}`,
        email: `${runId}@example.test`,
        mot_de_passe: 'hash',
        type_utilisateur: 'INDIVIDUEL',
      },
    });
    await prisma.organisation.create({
      data: { id: orgId, nom: `Org ${runId}`, owner_id: userId },
    });
    await prisma.project.create({
      data: {
        id: projectId,
        nom: `Projet ${runId}`,
        keywords: [],
        organisation_id: orgId,
        owner_user_id: userId,
        qualification_config: { auto_exclude: true },
      },
    });
    await prisma.projectKeyword.create({
      data: {
        project_id: projectId,
        phrase: 'veille',
        normalized_phrase: 'veille',
        group: 'REQUIRED',
        weight: 1,
        language: 'und',
        aliases: [],
        match_mode: 'WORD',
        source: 'MANUAL',
        is_active: true,
      },
    });

    const objective = await prisma.projectObjective.create({
      data: { content: `Objectif ${runId}`, project_id: projectId },
    });
    const axis = await prisma.projectAxis.create({
      data: { name: `Axe ${runId}`, objective_id: objective.id },
    });
    const hypothesis = await prisma.projectHypothesis.create({
      data: { content: `Hypothèse ${runId}`, axis_id: axis.id },
    });
    const plan = await prisma.collectionPlan.create({
      data: {
        question: `Question ${runId}`,
        hypothesis_id: hypothesis.id,
        sources: {
          create: [
            {
              source_type: 'PDF',
              source_label: `Source PDF ${runId}`,
              source_url: 'https://exemple.test/publications',
            },
          ],
        },
      },
    });
    planId = plan.id;

    upload = new UploadService(
      prismaService,
      new OrgAccessService(prismaService),
      storage,
      documents,
      new ClamAvService({
        CLAMAV_HOST: clamavEndpoint,
        CLAMAV_PORT: process.env.CLAMAV_TEST_PORT || '3310',
        CLAMAV_TIMEOUT_MS: process.env.CLAMAV_TEST_TIMEOUT_MS || '60000',
      } as NodeJS.ProcessEnv),
    );

    // Téléchargement simulé : le fichier est déjà stocké dans MinIO, comme
    // après un téléchargement HTTP validé (SSRF, robots, signature).
    const pdfScraper = {
      fetchPdfLinks: jest.fn().mockResolvedValue([
        {
          title: `Rapport collecté ${runId}`,
          url: 'https://exemple.test/rapport.pdf',
          content: null,
          publishedAt: new Date(),
          contentHash: crypto.createHash('sha256').update(runId).digest('hex'),
          isPdf: true,
        },
      ]),
      downloadPdf: jest.fn(async (filename: string) => {
        const body = readFileSync(join(PDF_FIXTURES, 'multipage.pdf'));
        const key = buildDocumentKey({
          organisationId: orgId,
          projectId,
          documentId: crypto.randomUUID(),
          filename: filename.endsWith('.pdf') ? filename : 'rapport.pdf',
          variant: 'original',
        });
        await storage.upload({
          key,
          body,
          size: body.length,
          contentType: 'application/pdf',
          sha256: crypto.createHash('sha256').update(body).digest('hex'),
        });
        objectKeys.push(key);
        return storage.reference(key);
      }),
    };

    manager = new CollectionManager(
      prismaService,
      {} as any,
      {} as any,
      pdfScraper as any,
      { startRun: jest.fn(), fetchWebSource: jest.fn() } as any,
      new KeywordFilter(),
      new OrgAccessService(prismaService),
      documents,
      storage,
      // Le téléchargement PDF est simulé par le serveur de fixtures local :
      // aucun appel réseau n'est fait via PoliteHttp dans ce scénario.
      {
        run: jest.fn(async (_url: string, fn: () => unknown) => fn()),
        httpAgent: jest.fn(),
        httpsAgent: jest.fn(),
      } as any,
    );

    const qualification = new QualificationService(prismaService);
    processing = new ProcessingService(prismaService, qualification);
  });

  afterAll(async () => {
    if (!prisma) return;
    if (planId) {
      const raws = await prisma.rawItem.findMany({
        where: { collection_plan_id: planId },
        select: { id: true, metadata: true },
      });
      for (const raw of raws) {
        const key = (raw.metadata as any)?.storage?.key;
        if (key) await storage.delete(key).catch(() => undefined);
      }
      for (const key of objectKeys) {
        await storage.delete(key).catch(() => undefined);
      }
      const processedIds = (
        await prisma.processedItem.findMany({
          where: { project_id: projectId },
          select: { id: true },
        })
      ).map((row) => row.id);
      await prisma.documentQualification.deleteMany({ where: { project_id: projectId } });
      await prisma.enrichedItem.deleteMany({
        where: { processed_item_id: { in: processedIds } },
      });
      await prisma.processedItem.deleteMany({ where: { project_id: projectId } });
      await prisma.processingJob.deleteMany({ where: { project_id: projectId } });
      await prisma.rawItem.deleteMany({ where: { collection_plan_id: planId } });
      await prisma.collectionJob.deleteMany({ where: { collection_plan_id: planId } });
      await prisma.collectionPlanSource.deleteMany({
        where: { collection_plan_id: planId },
      });
      await prisma.collectionPlan.deleteMany({ where: { id: planId } });
    }
    await prisma.projectKeyword.deleteMany({ where: { project_id: projectId } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.organisation.deleteMany({ where: { id: orgId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
  });

  it('scénario A : PDF collecté → MinIO → texte → qualification', async () => {
    const result = await manager.runCollectionPlan(planId, userId);
    expect(result.collected).toBe(1);

    const raw = await prisma.rawItem.findFirst({
      where: { collection_plan_id: planId, source_type: 'PDF' },
    });
    expect(raw).not.toBeNull();
    expect(raw!.file_path).toMatch(/^minio:\/\//);
    expect(raw!.content_raw).toContain('La veille strategique');

    const pdf = (raw!.metadata as any).pdf;
    expect(pdf.status).toBe('DONE');
    expect(pdf.pages).toHaveLength(3);
    expect(pdf.pages[0]).toMatchObject({ n: 1, start: 0 });
    expect(await storage.exists(pdf.filePath.replace(`minio://${settings.bucket}/`, ''))).toBe(
      true,
    );
  });

  it('scénario B : upload manuel → MinIO → texte', async () => {
    const file = await uploadFixture('simple.pdf');
    const result = await upload.uploadPdf(file, planId, userId);

    expect(result.extraction.status).toBe('DONE');
    expect(result.has_text).toBe(true);

    const raw = await prisma.rawItem.findUnique({ where: { id: result.raw_item_id } });
    expect(raw!.content_raw).toContain('La veille strategique');
    expect((raw!.metadata as any).pdf.pages).toHaveLength(1);
    expect(await storage.exists((raw!.metadata as any).storage.key)).toBe(true);
  });

  it('un PDF scanné est importé sans texte, avec OCR requis', async () => {
    const file = await uploadFixture('no-text.pdf');
    const result = await upload.uploadPdf(file, planId, userId);

    expect(result.extraction.status).toBe('SKIPPED');
    expect(result.extraction.ocr_required).toBe(true);

    const raw = await prisma.rawItem.findUnique({ where: { id: result.raw_item_id } });
    expect(raw!.content_raw).toBeNull();
    // Le fichier original est conservé pour un futur OCR.
    expect(await storage.exists((raw!.metadata as any).storage.key)).toBe(true);
  });

  it('traitement et qualification : seuls les textes exploitables passent', async () => {
    const result = await processing.processByPlan(planId);
    expect(result.total).toBe(3);
    expect(result.processed).toBe(2);
    expect(result.skipped).toBe(1);

    const processed = await prisma.processedItem.findMany({
      where: { project_id: projectId },
      select: { id: true, processing_status: true, error_message: true, metadata: true },
    });
    const done = processed.filter((row) => row.processing_status === 'DONE');
    const skipped = processed.filter((row) => row.processing_status === 'SKIPPED');
    expect(done).toHaveLength(2);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].error_message).toBe('content_quality:NO_TEXT_LAYER');

    const qualifications = await prisma.documentQualification.findMany({
      where: { project_id: projectId },
    });
    // Aucune qualification sur le PDF sans texte.
    expect(qualifications).toHaveLength(2);
    expect(qualifications.every((row) => row.trigger === 'COLLECTION')).toBe(true);
    // La décision dépend de la configuration du projet (ici REVIEW : un mot
    // obligatoire trouvé, sans périmètre géographique). Ce qui compte : une
    // décision existe pour chaque texte exploitable, et pour eux seuls.
    const decisions = qualifications.map((row) => row.decision);
    expect(decisions).toHaveLength(2);
    expect(decisions.every((decision) => Boolean(decision))).toBe(true);
    const skippedId = skipped[0].id;
    expect(
      qualifications.some((row) => row.processed_item_id === skippedId),
    ).toBe(false);
  });
});
