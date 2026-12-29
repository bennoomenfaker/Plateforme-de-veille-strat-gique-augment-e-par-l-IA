import { readFileSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'fs';
import { createHash } from 'crypto';
import { resolve, join } from 'path';
import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaClient, Prisma } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { UploadService } from '../../upload/upload.service';
import { OrgAccessService } from '../../common/org-access.service';
import { LocalStorageService } from '../../storage/local-storage.service';
import { StorageSettings } from '../../storage/storage.types';
import { fakeDocumentExtractor } from '../../pdf-extraction/__tests__/fake-extractor';

/**
 * Déduplication multi-projets (intégration réelle).
 *
 * Vérifie la contrainte `@@unique([project_id, hash])` et le comportement de
 * l'upload PDF : un même document doit pouvoir exister indépendamment dans
 * deux projets, et un doublon ne doit jamais renvoyer l'identifiant d'un autre
 * projet.
 *
 * Base locale uniquement ; toutes les fixtures portent un préfixe unique et
 * sont supprimées en `afterAll`.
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

describeDatabase(
  'Déduplication RawItem scopée projet (intégration)',
  () => {
    const runId = `dedup-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const projectAId = `${runId}-proj-a`;
    const projectBId = `${runId}-proj-b`;
    const orgAId = `${runId}-org-a`;
    const orgBId = `${runId}-org-b`;
    const userAId = `${runId}-user-a`;
    const userBId = `${runId}-user-b`;
    const tmpDir = resolve('/tmp/opencode', runId);

    let prisma: PrismaClient;
    let uploadService: UploadService;
    let planAId: string;
    let planBId: string;

    const rawItemIds = [projectAId, projectBId];

    beforeAll(async () => {
      prisma = new PrismaClient({
        datasources: { db: { url: databaseUrl as string } },
      });
      await prisma.$connect();
      const prismaService = prisma as unknown as PrismaService;
      // Stockage local confiné au dossier temporaire du test : aucun fichier
      // ne fuit dans `backend/uploads`.
      const storageSettings: StorageSettings = {
        provider: 'local',
        endpoint: '',
        port: 0,
        useSsl: false,
        accessKey: '',
        secretKey: '',
        bucket: '',
        region: '',
        presignTtlSeconds: 300,
        localRoot: tmpDir,
        maxObjectBytes: 50 * 1024 * 1024,
      };
      uploadService = new UploadService(
        prismaService,
        new OrgAccessService(prismaService),
        new LocalStorageService(storageSettings),
        fakeDocumentExtractor(),
        { scanBuffer: jest.fn().mockResolvedValue({ status: 'CLEAN' }) } as any,
      );

      mkdirSync(tmpDir, { recursive: true });

      // Deux organisations distinctes (deux tenants) et leurs propriétaires.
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

      // Chaîne minimale projet → objectif → axe → hypothèse → plan (upload PDF).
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
      const planA = await prisma.collectionPlan.create({
        data: { question: `Question A ${runId}`, hypothesis_id: hypothesisA.id },
      });
      const planB = await prisma.collectionPlan.create({
        data: { question: `Question B ${runId}`, hypothesis_id: hypothesisB.id },
      });
      planAId = planA.id;
      planBId = planB.id;
    });

    afterAll(async () => {
      if (!prisma) return;
      // ProcessedItem/EnrichedItem éventuels d'abord (FK), puis RawItem.
      const raws = await prisma.rawItem.findMany({
        where: { project_id: { in: rawItemIds } },
        select: { id: true },
      });
      const rawIds = raws.map((r) => r.id);
      if (rawIds.length > 0) {
        const processed = await prisma.processedItem.findMany({
          where: { raw_item_id: { in: rawIds } },
          select: { id: true },
        });
        const processedIds = processed.map((p) => p.id);
        if (processedIds.length > 0) {
          await prisma.enrichedItem.deleteMany({
            where: { processed_item_id: { in: processedIds } },
          });
        }
        await prisma.processedItem.deleteMany({
          where: { raw_item_id: { in: rawIds } },
        });
      }
      await prisma.rawItem.deleteMany({
        where: { project_id: { in: rawItemIds } },
      });
      await prisma.collectionPlan.deleteMany({
        where: { id: { in: [planAId, planBId] } },
      });
      await prisma.project.deleteMany({
        where: { id: { in: [projectAId, projectBId] } },
      });
      await prisma.organisation.deleteMany({
        where: { id: { in: [orgAId, orgBId] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: [userAId, userBId] } } });
      await prisma.$disconnect();
      if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    });

    const rawItem = (projectId: string, hash: string) =>
      prisma.rawItem.create({
        data: {
          project_id: projectId,
          collection_plan_id: 'test-plan',
          source_type: 'WEB',
          title: `Doc ${hash}`,
          hash,
        },
      });

    const writePdf = (name: string, content: string) => {
      const path = join(tmpDir, name);
      writeFileSync(path, content);
      return path;
    };

    const pdfFile = (path: string, content: string) => ({
      path,
      originalname: 'document.pdf',
      size: content.length,
      mimetype: 'application/pdf',
    });

    it('1. même document deux fois dans le même projet : un seul enregistrement', async () => {
      const hash = `${runId}-hash-1`;
      await rawItem(projectAId, hash);

      await expect(rawItem(projectAId, hash)).rejects.toMatchObject({
        code: 'P2002',
      });

      const count = await prisma.rawItem.count({
        where: { project_id: projectAId, hash },
      });
      expect(count).toBe(1);
    });

    it('2. même document dans deux projets du même tenant : deux enregistrements indépendants', async () => {
      const hash = `${runId}-hash-2`;
      const a = await rawItem(projectAId, hash);
      const b = await rawItem(projectBId, hash);

      expect(a.id).not.toBe(b.id);
      const rows = await prisma.rawItem.findMany({ where: { hash } });
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.project_id))).toEqual(
        new Set([projectAId, projectBId]),
      );
    });

    it('3. même document dans deux tenants : aucune lecture croisée via le couple projet/hash', async () => {
      const hash = `${runId}-hash-3`;
      const a = await rawItem(projectAId, hash);

      const fromB = await prisma.rawItem.findUnique({
        where: { project_id_hash: { project_id: projectBId, hash } },
      });
      expect(fromB).toBeNull();

      const fromA = await prisma.rawItem.findUnique({
        where: { project_id_hash: { project_id: projectAId, hash } },
      });
      expect(fromA?.id).toBe(a.id);
    });

    it('4. upload PDF identique dans deux projets : chaque projet récupère son propre identifiant', async () => {
      const content = `%PDF-1.4 contenu identique ${runId}`;
      const fileA = pdfFile(writePdf('a.pdf', content), content);
      const fileB = pdfFile(writePdf('b.pdf', content), content);

      const resultA = await uploadService.uploadPdf(fileA, planAId, userAId);
      const resultB = await uploadService.uploadPdf(fileB, planBId, userBId);

      expect(resultA.duplicate).toBe(false);
      expect(resultB.duplicate).toBe(false);
      expect(resultA.raw_item_id).not.toBe(resultB.raw_item_id);

      const rowA = await prisma.rawItem.findUnique({
        where: { id: resultA.raw_item_id },
      });
      const rowB = await prisma.rawItem.findUnique({
        where: { id: resultB.raw_item_id },
      });
      expect(rowA?.project_id).toBe(projectAId);
      expect(rowB?.project_id).toBe(projectBId);
      expect(rowA?.hash).toBe(rowB?.hash);
    });

    it("5. upload PDF répété dans le même projet : doublon local, id du projet courant", async () => {
      const content = `%PDF-1.4 doublon local ${runId}`;
      const first = pdfFile(writePdf('c1.pdf', content), content);
      const second = pdfFile(writePdf('c2.pdf', content), content);

      const created = await uploadService.uploadPdf(first, planAId, userAId);
      const repeated = await uploadService.uploadPdf(second, planAId, userAId);

      expect(repeated.duplicate).toBe(true);
      expect(repeated.raw_item_id).toBe(created.raw_item_id);

      const row = await prisma.rawItem.findUnique({
        where: { id: repeated.raw_item_id },
      });
      expect(row?.project_id).toBe(projectAId);
      // Le fichier orphelin du second upload est nettoyé.
      expect(existsSync(second.path)).toBe(false);
    });

    it('6. deux uploads concurrents du même PDF : aucun 500, une seule ligne', async () => {
      const content = `%PDF-1.4 concurrence ${runId}`;
      const file1 = pdfFile(writePdf('d1.pdf', content), content);
      const file2 = pdfFile(writePdf('d2.pdf', content), content);

      const [r1, r2] = await Promise.all([
        uploadService.uploadPdf(file1, planAId, userAId),
        uploadService.uploadPdf(file2, planAId, userAId),
      ]);

      expect(r1.raw_item_id).toBe(r2.raw_item_id);
      const count = await prisma.rawItem.count({
        where: {
          project_id: projectAId,
          hash: (await prisma.rawItem.findUnique({
            where: { id: r1.raw_item_id },
            select: { hash: true },
          }))?.hash,
        },
      });
      expect(count).toBe(1);
      expect([r1.duplicate, r2.duplicate].filter((d) => d === true).length).toBe(1);
    });

    it('7. une erreur non-unicité (panne DB) est remontée, pas convertie en doublon', async () => {
      const content = `%PDF-1.4 panne ${runId}`;
      const file = pdfFile(writePdf('e.pdf', content), content);

      const spy = jest
        .spyOn(prisma.rawItem, 'create')
        .mockRejectedValueOnce(new Error('connexion perdue'));

      await expect(
        uploadService.uploadPdf(file, planAId, userAId),
      ).rejects.toThrow('connexion perdue');

      spy.mockRestore();
      // Aucun enregistrement partiel, aucun fichier orphelin.
      const hash = createHash('sha256').update(content).digest('hex');
      const count = await prisma.rawItem.count({
        where: { project_id: projectAId, hash },
      });
      expect(count).toBe(0);
      expect(existsSync(file.path)).toBe(false);
    });

    it('8. suppression limitée au projet : la ligne de l’autre projet subsiste', async () => {
      const content = `%PDF-1.4 suppression ${runId}`;
      const fileA = pdfFile(writePdf('f1.pdf', content), content);
      const fileB = pdfFile(writePdf('f2.pdf', content), content);

      const a = await uploadService.uploadPdf(fileA, planAId, userAId);
      const b = await uploadService.uploadPdf(fileB, planBId, userBId);

      await uploadService.deleteUpload(a.raw_item_id, userAId);

      expect(
        await prisma.rawItem.findUnique({ where: { id: a.raw_item_id } }),
      ).toBeNull();
      const survivor = await prisma.rawItem.findUnique({
        where: { id: b.raw_item_id },
      });
      expect(survivor?.project_id).toBe(projectBId);
    });

    it('9. deux contenus différents : aucun faux doublon', async () => {
      const hash1 = `${runId}-hash-diff-1`;
      const hash2 = `${runId}-hash-diff-2`;
      await rawItem(projectAId, hash1);
      await rawItem(projectAId, hash2);

      const count = await prisma.rawItem.count({
        where: { project_id: projectAId, hash: { in: [hash1, hash2] } },
      });
      expect(count).toBe(2);
    });

    it('10. suppression inter-tenant : identifiant étranger indiscernable d’un id inconnu', async () => {
      const content = `%PDF-1.4 inter-tenant ${runId}`;
      const file = pdfFile(writePdf('g.pdf', content), content);
      const created = await uploadService.uploadPdf(file, planAId, userAId);

      // L'utilisateur B (autre organisation) connaît l'id du document de A.
      await expect(
        uploadService.deleteUpload(created.raw_item_id, userBId),
      ).rejects.toBeInstanceOf(NotFoundException);

      // Aucune suppression, aucun fichier supprimé.
      const survivor = await prisma.rawItem.findUnique({
        where: { id: created.raw_item_id },
      });
      expect(survivor?.project_id).toBe(projectAId);
      // Le fichier stocké (référence en base) est toujours présent. Le fichier
      // temporaire de Multer, lui, est supprimé dès que l'objet est stocké.
      const storedPath = join(tmpDir, survivor?.file_path ?? '');
      expect(existsSync(storedPath)).toBe(true);
      expect(existsSync(file.path)).toBe(false);

      // Un id totalement inexistant produit la même réponse (404).
      await expect(
        uploadService.deleteUpload(`${runId}-inexistant`, userBId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('11. lecture inter-tenant par plan : accès refusé', async () => {
      await expect(
        uploadService.getUploadsByPlan(planAId, userBId),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('12. P2002 sur une autre contrainte n’est pas converti en doublon', async () => {
      const content = `%PDF-1.4 autre-contrainte ${runId}`;
      const file = pdfFile(writePdf('h.pdf', content), content);

      const err: any = Object.create(
        Prisma.PrismaClientKnownRequestError.prototype,
      );
      err.code = 'P2002';
      err.message = 'Unique constraint failed on id';
      err.meta = { target: ['id'] };

      const spy = jest.spyOn(prisma.rawItem, 'create').mockRejectedValueOnce(err);

      await expect(
        uploadService.uploadPdf(file, planAId, userAId),
      ).rejects.toBe(err);

      spy.mockRestore();
      const hash = createHash('sha256').update(content).digest('hex');
      const count = await prisma.rawItem.count({
        where: { project_id: projectAId, hash },
      });
      expect(count).toBe(0);
      expect(existsSync(file.path)).toBe(false);
    });
  },
);
