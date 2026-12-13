import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationService } from '../../qualification/qualification.service';
import { ProcessingService } from '../processing.service';

/**
 * T-5.11 — intégration réelle du pipeline :
 * `RawItem → (traitement) → ProcessedItem → QualificationService →
 *  DocumentQualification`, avec deux projets à configuration distincte.
 *
 * Base **locale** uniquement. Fixtures préfixées par un identifiant unique et
 * supprimées en `afterAll`.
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

describeDatabase(
  'T-5.11 — pipeline collecte → qualification (intégration)',
  () => {
    const runId = `t511-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const projectA = `${runId}-proj-a`;
    const projectB = `${runId}-proj-b`;

    let prisma: PrismaClient;
    let qualification: QualificationService;
    let processing: ProcessingService;

    async function seedProject(
      projectId: string,
      suffix: string,
      keyword: string,
      perimeter: string,
      isoCode: string,
    ) {
      await prisma.project.create({
        data: {
          id: projectId,
          nom: `T511 projet ${suffix}`,
          keywords: [],
          qualification_config: { auto_exclude: true },
        },
      });
      await prisma.projectKeyword.create({
        data: {
          project_id: projectId,
          phrase: keyword,
          normalized_phrase: keyword,
          group: 'REQUIRED',
          weight: 1,
          language: 'und',
          aliases: [],
          match_mode: 'WORD',
          source: 'MANUAL',
          is_active: true,
        },
      });
      await prisma.projectPerimeter.create({
        data: {
          project_id: projectId,
          name: perimeter,
          type: 'GEOGRAPHIC',
          normalized_value: perimeter.toLowerCase(),
          aliases: [],
          iso_code: isoCode,
          is_active: true,
        },
      });
    }

    async function seedRawItem(
      projectId: string,
      hashKey: string,
      title: string,
      contentRaw: string,
    ) {
      return prisma.rawItem.create({
        data: {
          project_id: projectId,
          collection_plan_id: `${runId}-plan-${hashKey}`,
          source_type: 'WEB',
          source_name: `Source ${hashKey}`,
          source_url: `https://example.test/${hashKey}`,
          article_url: `https://example.test/${hashKey}/article`,
          title,
          content_raw: contentRaw,
          published_at: new Date('2026-01-15T10:00:00.000Z'),
          hash: `${runId}-${hashKey}`,
        },
      });
    }

    beforeAll(async () => {
      prisma = new PrismaClient({
        datasources: { db: { url: databaseUrl as string } },
      });
      await prisma.$connect();
      const prismaService = prisma as unknown as PrismaService;
      qualification = new QualificationService(prismaService);
      processing = new ProcessingService(prismaService, qualification);

      // Projet A : acquisition / Tunisie. Projet B : solaire / Maroc.
      await seedProject(projectA, 'A', 'acquisition', 'Tunisie', 'TN');
      await seedProject(projectB, 'B', 'solaire', 'Maroc', 'MA');
    });

    afterAll(async () => {
      if (!prisma) return;
      for (const projectId of [projectA, projectB]) {
        await prisma.documentQualification.deleteMany({
          where: { project_id: projectId },
        });
        await prisma.processedItem.deleteMany({
          where: { project_id: projectId },
        });
        await prisma.processingJob.deleteMany({
          where: { project_id: projectId },
        });
        await prisma.rawItem.deleteMany({ where: { project_id: projectId } });
        await prisma.projectKeyword.deleteMany({
          where: { project_id: projectId },
        });
        await prisma.projectPerimeter.deleteMany({
          where: { project_id: projectId },
        });
        await prisma.project.deleteMany({ where: { id: projectId } });
      }
      await prisma.$disconnect();
    });

    it('qualifie automatiquement un document traité (trigger COLLECTION)', async () => {
      const raw = await seedRawItem(
        projectA,
        'raw-a1',
        'Stratégie d’acquisition dans le tourisme',
        '<p>Un groupe hôtelier annonce une acquisition majeure en Tunisie.</p>',
      );

      const result = await processing.processProject(projectA);
      expect(result.processed).toBe(1);

      const processed = await prisma.processedItem.findFirst({
        where: { project_id: projectA, raw_item_id: raw.id },
      });
      expect(processed).not.toBeNull();
      expect(processed!.processing_status).toBe('DONE');

      const rows = await prisma.documentQualification.findMany({
        where: { project_id: projectA, processed_item_id: processed!.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].trigger).toBe('COLLECTION');
      expect(rows[0].decision).toBe('KEEP');
      expect(rows[0].found_required).toContain('acquisition');
    });

    it('la décision automatique est visible via l’API T-5.7 (list + summary)', async () => {
      const list = await qualification.list(projectA);
      expect(list.total).toBe(1);
      expect(list.data[0].trigger).toBe('COLLECTION');

      const summary = await qualification.summary(projectA);
      expect(summary.total_qualified).toBe(1);
      expect(summary.counts.KEEP).toBe(1);
      expect(summary.coverage).toBeGreaterThan(0);
    });

    it('isole les projets : configuration et décisions non partagées', async () => {
      const rawB = await seedRawItem(
        projectB,
        'raw-b1',
        'Un vaste projet solaire au Maroc',
        '<p>Un vaste projet solaire voit le jour au Maroc.</p>',
      );

      // Avant de traiter B, A ne voit aucune décision de B.
      expect((await qualification.list(projectB)).total).toBe(0);

      const result = await processing.processProject(projectB);
      expect(result.processed).toBe(1);

      const processedB = await prisma.processedItem.findFirst({
        where: { project_id: projectB, raw_item_id: rawB.id },
      });
      const rowsB = await prisma.documentQualification.findMany({
        where: { project_id: projectB, processed_item_id: processedB!.id },
      });
      expect(rowsB).toHaveLength(1);
      expect(rowsB[0].decision).toBe('KEEP');
      expect(rowsB[0].found_required).toContain('solaire');

      // Aucune fuite : A reste à 1, B à 1 ; mots-clés et hashes de config distincts.
      expect((await qualification.list(projectA)).total).toBe(1);
      expect((await qualification.list(projectB)).total).toBe(1);
      const [qa] = await prisma.documentQualification.findMany({
        where: { project_id: projectA },
      });
      expect(qa.config_hash).not.toBe(rowsB[0].config_hash);
    });

    it('relancer le traitement ne duplique pas les qualifications', async () => {
      const before = await prisma.documentQualification.count({
        where: { project_id: projectA },
      });

      const rerun = await processing.processProject(projectA);
      expect(rerun.processed).toBe(0); // raw items déjà traités → aucun nouveau ProcessedItem

      const processed = await prisma.processedItem.findFirst({
        where: { project_id: projectA },
      });
      // Re-qualification directe idempotente (même config + même empreinte).
      const again = await qualification.qualifyDocument(
        projectA,
        processed!.id,
        'COLLECTION',
      );
      expect(again.created).toBe(false);

      const after = await prisma.documentQualification.count({
        where: { project_id: projectA },
      });
      expect(after).toBe(before);
    });

    it('un échec de qualification conserve le document et reste rejouable (MANUAL)', async () => {
      const raw = await seedRawItem(
        projectA,
        'raw-a2',
        'Nouvelle acquisition en Tunisie',
        '<p>Une nouvelle acquisition est confirmée en Tunisie.</p>',
      );

      const spy = jest
        .spyOn(qualification, 'qualifyDocument')
        .mockRejectedValueOnce(new Error('moteur indisponible'));

      const result = await processing.processProject(projectA);
      expect(result.processed).toBe(1); // le document n'est pas perdu
      spy.mockRestore();

      const processed = await prisma.processedItem.findFirst({
        where: { project_id: projectA, raw_item_id: raw.id },
      });
      expect(processed).not.toBeNull();
      expect(processed!.processing_status).toBe('DONE');

      // Aucune décision artificielle n'a été enregistrée après l'échec.
      const afterFailure = await prisma.documentQualification.count({
        where: { processed_item_id: processed!.id },
      });
      expect(afterFailure).toBe(0);

      // Reprise via la requalification manuelle T-5.7.
      const manual = await qualification.qualifyDocument(
        projectA,
        processed!.id,
        'MANUAL',
      );
      expect(manual.created).toBe(true);
      expect(manual.result.decision).toBe('KEEP');
    });
  },
);
