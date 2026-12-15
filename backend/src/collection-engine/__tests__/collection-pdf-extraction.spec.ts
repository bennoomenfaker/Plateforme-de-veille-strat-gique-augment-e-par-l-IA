import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CollectionManager } from '../collection.manager';
import { KeywordFilter } from '../filters/keyword.filter';
import { LocalStorageService } from '../../storage/local-storage.service';
import { StorageSettings } from '../../storage/storage.types';
import { PdfExtractorService } from '../../pdf-extraction/pdf-extractor.service';
import { DocumentExtractorService } from '../../pdf-extraction/document-extractor.service';

const PDF_FIXTURES = path.resolve(__dirname, '../../../test/fixtures/pdf');
const childBuilt = [
  path.resolve(__dirname, '../../pdf-extraction/pdf-extract.child.js'),
  path.resolve(process.cwd(), 'dist', 'pdf-extraction', 'pdf-extract.child.js'),
].some((candidate) => fs.existsSync(candidate));
const describeIfBuilt = childBuilt ? describe : describe.skip;

/**
 * Collecte automatique d'un PDF : téléchargement contrôlé, stockage, puis
 * extraction du texte avec le même extracteur que l'upload manuel.
 */
describeIfBuilt('CollectionManager — PDF collecté puis extrait', () => {
  let root: string;
  let storage: LocalStorageService;
  let prisma: any;
  let manager: CollectionManager;
  let nextFixture: string;

  const plan = {
    id: 'plan-1',
    frequency: 'DAILY',
    keywords: [],
    sources: [
      {
        source_label: 'Veille PDF',
        source_type: 'PDF',
        source_url: 'https://exemple.test/publications',
      },
    ],
    hypothesis: {
      hypothesis_perimeters: [],
      axis: {
        objective: {
          project_id: 'project-A',
          project: {
            id: 'project-A',
            organisation_id: 'org-A',
            owner_user_id: 'user-A',
            keywords: [],
            perimeters: [],
            organisation: { members: [{ user_id: 'user-A', statut: 'ACTIF' }] },
          },
        },
      },
    },
  };

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'veille-collect-'));
    const settings: StorageSettings = {
      provider: 'local',
      endpoint: '',
      port: 0,
      useSsl: false,
      accessKey: '',
      secretKey: '',
      bucket: '',
      region: '',
      presignTtlSeconds: 300,
      localRoot: root,
      maxObjectBytes: 50 * 1024 * 1024,
    };
    storage = new LocalStorageService(settings);
    const documents = new DocumentExtractorService(new PdfExtractorService(storage));

    prisma = {
      collectionPlan: {
        findUnique: jest.fn().mockResolvedValue(plan),
        update: jest.fn().mockResolvedValue({}),
      },
      collectionJob: {
        create: jest.fn().mockResolvedValue({ id: 'job-1' }),
        update: jest.fn().mockResolvedValue({}),
      },
      rawItem: { create: jest.fn().mockResolvedValue({ id: 'raw-1' }) },
    };

    const pdfScraper = {
      fetchPdfLinks: jest.fn().mockResolvedValue([
        {
          title: 'Rapport PDF',
          url: 'https://exemple.test/rapport.pdf',
          content: null,
          contentHash: 'hash-1',
          publishedAt: new Date('2026-12-01'),
          isPdf: true,
        },
      ]),
      downloadPdf: jest.fn(async () => {
        const body = fs.readFileSync(path.join(PDF_FIXTURES, nextFixture));
        const key = `documents/${nextFixture}`;
        await storage.upload({
          key,
          body,
          size: body.length,
          contentType: 'application/pdf',
        });
        return storage.reference(key);
      }),
    };

    manager = new CollectionManager(
      prisma,
      {} as any,
      {} as any,
      pdfScraper as any,
      {
        startRun: jest.fn(),
        fetchWebSource: jest.fn(),
      } as any,
      new KeywordFilter(),
      { assertProjectWrite: jest.fn().mockResolvedValue(undefined) } as any,
      documents,
      storage,
      // Le téléchargement PDF est simulé : aucun appel réseau ne passe ici.
      {
        run: jest.fn(async (_url: string, fn: () => unknown) => fn()),
        httpAgent: jest.fn(),
        httpsAgent: jest.fn(),
      } as any,
    );
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    prisma.rawItem.create.mockClear();
  });

  it('enregistre le texte du PDF collecté avec les offsets de page', async () => {
    nextFixture = 'multipage.pdf';

    const result = await manager.runCollectionPlan('plan-1', 'user-A');

    expect(result.collected).toBe(1);
    const created = prisma.rawItem.create.mock.calls[0][0].data;
    expect(created.source_type).toBe('PDF');
    expect(created.content_raw).toContain('La veille strategique');
    expect(created.metadata.pdf.status).toBe('DONE');
    expect(created.metadata.pdf.pages).toHaveLength(3);
    expect(created.metadata.pdf.pages.map((page: any) => page.n)).toEqual([1, 2, 3]);
    expect(created.metadata.isPdf).toBe(true);
  });

  it('conserve un PDF corrompu et n’invente aucun texte', async () => {
    nextFixture = 'corrupt.pdf';

    await manager.runCollectionPlan('plan-1', 'user-A');

    const created = prisma.rawItem.create.mock.calls[0][0].data;
    expect(created.file_path).toBeTruthy();
    expect(created.content_raw).toBeNull();
    expect(created.metadata.pdf.status).toBe('FAILED');
    expect(created.metadata.pdf.reason).toBe('corrupt');
    expect(await storage.exists(created.metadata.pdf.filePath)).toBe(true);
  });
});
