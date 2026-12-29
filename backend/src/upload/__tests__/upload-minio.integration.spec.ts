import { ConflictException, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { PassThrough } from 'stream';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { OrgAccessService } from '../../common/org-access.service';
import { UploadService } from '../upload.service';
import { MinioStorageService } from '../../storage/minio-storage.service';
import { StorageReferenceAuditService } from '../../storage/storage-reference-audit.service';
import { StorageSettings } from '../../storage/storage.types';
import { fakeDocumentExtractor } from '../../pdf-extraction/__tests__/fake-extractor';
import { ClamAvService } from '../../antivirus/clamav.service';

/**
 * Parcours complet d'upload manuel avec MinIO réel et base locale réelle.
 *
 * Ignoré si MinIO ou PostgreSQL ne sont pas disponibles.
 * Démarrage : `docker compose up -d db minio`
 */

function resolveTestDatabaseUrl(): string | null {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  try {
    const content = readFileSync(
      resolve(__dirname, '../../../.env.dev'),
      'utf8',
    );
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
const minioEndpoint = process.env.MINIO_TEST_ENDPOINT;
const clamavEndpoint = process.env.CLAMAV_TEST_HOST;
const enabled = Boolean(databaseUrl && minioEndpoint && clamavEndpoint);
const describeIntegration = enabled ? describe : describe.skip;

jest.setTimeout(120_000);

describeIntegration('Upload manuel → MinIO (intégration)', () => {
  const runId = `st${Date.now().toString(36)}`;
  const tmpDir = resolve('/tmp/veille-upload-minio', runId);

  let prisma: PrismaClient;
  let uploadService: UploadService;
  let storage: MinioStorageService;
  let planAId = '';
  let planBId = '';
  let userAId = '';
  let userBId = '';
  let rawItemId = '';
  let objectKey = '';

  const pdfBody = Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.from(`Document de démonstration VeilleAI ${runId}\n`),
    Buffer.alloc(256, 7),
  ]);
  const pdfSha = crypto.createHash('sha256').update(pdfBody).digest('hex');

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

  const writePdf = (name: string) => {
    mkdirSync(tmpDir, { recursive: true });
    const filePath = join(tmpDir, name);
    writeFileSync(filePath, pdfBody);
    return {
      path: filePath,
      originalname: 'Rapport démonstration.pdf',
      size: pdfBody.length,
      mimetype: 'application/pdf',
    };
  };

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    // CI isolée : base neuve sans schéma. `migrate deploy` est idempotent ;
    // sur une base déjà migrée (dev local), il ne fait rien.
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: resolve(__dirname, '../../..'),
      env: { ...process.env, DATABASE_URL: databaseUrl! },
      stdio: 'inherit',
    });
    await prisma.$connect();

    const prismaService = prisma as unknown as PrismaService;
    storage = new MinioStorageService(settings);
    await storage.ensureReady();
    uploadService = new UploadService(
      prismaService,
      new OrgAccessService(prismaService),
      storage,
      fakeDocumentExtractor(),
      new ClamAvService({
        CLAMAV_HOST: clamavEndpoint,
        CLAMAV_PORT: process.env.CLAMAV_TEST_PORT || '3310',
        CLAMAV_TIMEOUT_MS: process.env.CLAMAV_TEST_TIMEOUT_MS || '60000',
      } as NodeJS.ProcessEnv),
    );

    userAId = `${runId}-user-a`;
    userBId = `${runId}-user-b`;
    const orgAId = `${runId}-org-a`;
    const orgBId = `${runId}-org-b`;
    const projectAId = `${runId}-project-a`;
    const projectBId = `${runId}-project-b`;

    await prisma.user.createMany({
      data: [
        {
          id: userAId,
          nom: `User A ${runId}`,
          email: `${runId}-a@example.test`,
          mot_de_passe: 'hash',
          type_utilisateur: 'INDIVIDUEL',
        },
        {
          id: userBId,
          nom: `User B ${runId}`,
          email: `${runId}-b@example.test`,
          mot_de_passe: 'hash',
          type_utilisateur: 'INDIVIDUEL',
        },
      ],
    });
    await prisma.organisation.createMany({
      data: [
        { id: orgAId, nom: `Org A ${runId}`, owner_id: userAId },
        { id: orgBId, nom: `Org B ${runId}`, owner_id: userBId },
      ],
    });
    await prisma.project.createMany({
      data: [
        {
          id: projectAId,
          nom: `Projet A ${runId}`,
          keywords: [],
          organisation_id: orgAId,
          owner_user_id: userAId,
        },
        {
          id: projectBId,
          nom: `Projet B ${runId}`,
          keywords: [],
          organisation_id: orgBId,
          owner_user_id: userBId,
        },
      ],
    });

    const objectiveA = await prisma.projectObjective.create({
      data: { content: `Objectif A ${runId}`, project_id: projectAId },
    });
    const objectiveB = await prisma.projectObjective.create({
      data: { content: `Objectif B ${runId}`, project_id: projectBId },
    });
    const axisA = await prisma.projectAxis.create({
      data: { name: `Axe A ${runId}`, objective_id: objectiveA.id },
    });
    const axisB = await prisma.projectAxis.create({
      data: { name: `Axe B ${runId}`, objective_id: objectiveB.id },
    });
    const hypothesisA = await prisma.projectHypothesis.create({
      data: { content: `Hypothèse A ${runId}`, axis_id: axisA.id },
    });
    const hypothesisB = await prisma.projectHypothesis.create({
      data: { content: `Hypothèse B ${runId}`, axis_id: axisB.id },
    });
    planAId = (
      await prisma.collectionPlan.create({
        data: { question: `Question A ${runId}`, hypothesis_id: hypothesisA.id },
      })
    ).id;
    planBId = (
      await prisma.collectionPlan.create({
        data: { question: `Question B ${runId}`, hypothesis_id: hypothesisB.id },
      })
    ).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    if (objectKey) await storage.delete(objectKey).catch(() => undefined);
    const raws = await prisma.rawItem.findMany({
      where: { collection_plan_id: { in: [planAId, planBId] } },
      select: { id: true, metadata: true, file_path: true },
    });
    for (const raw of raws) {
      const key = (raw.metadata as any)?.storage?.key;
      if (key) await storage.delete(key).catch(() => undefined);
    }
    await prisma.rawItem.deleteMany({
      where: { collection_plan_id: { in: [planAId, planBId] } },
    });
    await prisma.collectionPlan.deleteMany({
      where: { id: { in: [planAId, planBId] } },
    });
    await prisma.project.deleteMany({
      where: { id: { in: [`${runId}-project-a`, `${runId}-project-b`] } },
    });
    await prisma.organisation.deleteMany({
      where: { id: { in: [`${runId}-org-a`, `${runId}-org-b`] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [userAId, userBId] } },
    });
    await prisma.$disconnect();
    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stocke le PDF dans MinIO et enregistre la référence', async () => {
    const file = writePdf('rapport.pdf');
    const result = await uploadService.uploadPdf(file, planAId, userAId);

    rawItemId = result.raw_item_id;
    expect((result as any).file_path).toBeUndefined();
    expect(result.storage).toEqual({ provider: 'minio' });
    expect(JSON.stringify(result)).not.toMatch(/minio:\/\/|organizations\//);

    const row = await prisma.rawItem.findUnique({ where: { id: rawItemId } });
    expect(row?.file_path).toMatch(
      new RegExp(`^minio://${settings.bucket}/organizations/.*/projects/`),
    );
    objectKey = row!.file_path!.replace(`minio://${settings.bucket}/`, '');
    expect(await storage.exists(objectKey)).toBe(true);
    expect((row?.metadata as any)?.storage?.sha256).toBe(pdfSha);
    expect((row?.metadata as any)?.storage?.provider).toBe('minio');
    // Le fichier temporaire de Multer est supprimé.
    expect(existsSync(file.path)).toBe(false);
  });

  it('restitue le document à son propriétaire, octet pour octet', async () => {
    const res: any = new PassThrough();
    res.setHeader = jest.fn();
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));

    await uploadService.serveDocument(rawItemId, userAId, res);
    await new Promise((resolveDone) => res.on('end', resolveDone));

    const received = Buffer.concat(chunks);
    expect(received.length).toBe(pdfBody.length);
    expect(crypto.createHash('sha256').update(received).digest('hex')).toBe(
      pdfSha,
    );
  });

  it('génère une URL présignée utilisable pour le propriétaire', async () => {
    const result = await uploadService.getDocumentUrl(rawItemId, userAId);
    expect(result.provider).toBe('minio');
    expect(result.expires_in).toBeGreaterThan(0);

    const response = await fetch(result.url as string);
    expect(response.status).toBe(200);
    expect((await response.arrayBuffer()).byteLength).toBe(pdfBody.length);
  });

  it('refuse le document d’un autre tenant (404, jamais 403)', async () => {
    const res: any = new PassThrough();
    res.setHeader = jest.fn();

    await expect(
      uploadService.serveDocument(rawItemId, userBId, res),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      uploadService.getDocumentUrl(rawItemId, userBId),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      uploadService.deleteUpload(rawItemId, userBId),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await storage.exists(objectKey)).toBe(true);
  });

  it('produit un rapport d’audit en lecture seule sans exposer les chemins internes', async () => {
    const prismaService = prisma as unknown as PrismaService;
    const audit = new StorageReferenceAuditService(
      prismaService,
      storage,
      new OrgAccessService(prismaService),
    );

    const raw = await prisma.rawItem.findUniqueOrThrow({
      where: { id: rawItemId },
    });
    const report = await audit.auditProject(raw.project_id, userAId);

    expect(report.read_only).toBe(true);
    expect(report.with_reference).toBeGreaterThanOrEqual(1);
    expect(report.ok).toBeGreaterThanOrEqual(1);
    expect(report.anomalies).toBe(0);
    expect(JSON.stringify(report)).not.toMatch(/minio:\/\/|organizations\//);
    expect(await storage.exists(objectKey)).toBe(true);
  });

  it('refuse la suppression d’un upload qualifié et conserve tout l’historique', async () => {
    const raw = await prisma.rawItem.findUniqueOrThrow({
      where: { id: rawItemId },
    });
    const processed = await prisma.processedItem.create({
      data: {
        raw_item_id: rawItemId,
        project_id: raw.project_id,
        collection_plan_id: raw.collection_plan_id,
        processing_status: 'DONE',
      },
    });
    const qualification = await prisma.documentQualification.create({
      data: {
        project_id: raw.project_id,
        processed_item_id: processed.id,
        decision: 'KEEP',
        reasons: [],
        config_hash: 'test-lot2',
        config_snapshot: {},
      },
    });
    try {
      await expect(
        uploadService.deleteUpload(rawItemId, userAId),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        uploadService.deleteUpload(rawItemId, userAId),
      ).rejects.toThrow(/historique de qualification/);
      expect(await storage.exists(objectKey)).toBe(true);
      expect(
        await prisma.rawItem.findUnique({ where: { id: rawItemId } }),
      ).not.toBeNull();
      expect(
        await prisma.processedItem.findUnique({ where: { id: processed.id } }),
      ).not.toBeNull();
      expect(
        await prisma.documentQualification.findUnique({
          where: { id: qualification.id },
        }),
      ).not.toBeNull();
    } finally {
      await prisma.documentQualification.delete({
        where: { id: qualification.id },
      });
      await prisma.processedItem.delete({ where: { id: processed.id } });
    }
  });

  it('supprime l’objet MinIO et la ligne associée', async () => {
    const result = await uploadService.deleteUpload(rawItemId, userAId);
    expect(result.id).toBe(rawItemId);
    expect(await storage.exists(objectKey)).toBe(false);
    expect(await prisma.rawItem.findUnique({ where: { id: rawItemId } })).toBeNull();
    objectKey = '';
  });
});
