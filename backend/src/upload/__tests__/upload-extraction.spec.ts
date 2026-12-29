import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalStorageService } from '../../storage/local-storage.service';
import { StorageSettings } from '../../storage/storage.types';
import { PdfExtractorService } from '../../pdf-extraction/pdf-extractor.service';
import { DocumentExtractorService } from '../../pdf-extraction/document-extractor.service';
import { UploadService } from '../upload.service';
import { ClamAvService } from '../../antivirus/clamav.service';

const PDF_FIXTURES = path.resolve(__dirname, '../../../test/fixtures/pdf');
const DOCX_FIXTURES = path.resolve(__dirname, '../../../test/fixtures/docx');
const childBuilt = [
  path.resolve(__dirname, '../../pdf-extraction/pdf-extract.child.js'),
  path.resolve(process.cwd(), 'dist', 'pdf-extraction', 'pdf-extract.child.js'),
].some((candidate) => fs.existsSync(candidate));
const describeIfBuilt = childBuilt ? describe : describe.skip;

/**
 * Upload manuel : le texte extrait est enregistré avec le document, et un
 * échec d'extraction ne supprime jamais le fichier original.
 */
describeIfBuilt('UploadService — extraction du texte', () => {
  let root: string;
  let tmpFiles: string;
  let service: UploadService;
  let storage: LocalStorageService;
  let prisma: any;

  const plan = {
    hypothesis: {
      axis: {
        objective: {
          project: {
            id: 'project-A',
            organisation_id: 'org-A',
            owner_user_id: 'user-A',
            organisation: { members: [{ user_id: 'user-A', statut: 'ACTIF' }] },
          },
        },
      },
    },
  };

  const uploadFile = (sourcePath: string, originalname: string) => {
    const target = path.join(
      tmpFiles,
      `${Math.random().toString(36).slice(2)}-${originalname}`,
    );
    fs.copyFileSync(sourcePath, target);
    return {
      path: target,
      originalname,
      size: fs.statSync(target).size,
      mimetype: 'application/octet-stream',
    };
  };

  const stored = () => {
    const created = prisma.rawItem.create.mock.calls.at(-1)?.[0]?.data;
    return created;
  };

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'veille-upload-root-'));
    tmpFiles = fs.mkdtempSync(path.join(os.tmpdir(), 'veille-upload-tmp-'));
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
      collectionPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      rawItem: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'raw-1' }),
      },
    };

    service = new UploadService(
      prisma,
      { assertProjectRead: jest.fn(), assertProjectWrite: jest.fn() } as any,
      storage,
      documents,
      { scanBuffer: jest.fn().mockResolvedValue({ status: 'CLEAN' }) } as unknown as ClamAvService,
    );
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmpFiles, { recursive: true, force: true });
  });

  beforeEach(() => {
    prisma.rawItem.create.mockClear();
    prisma.rawItem.findUnique.mockResolvedValue(null);
  });

  it('enregistre le texte d’un PDF simple', async () => {
    const file = uploadFile(path.join(PDF_FIXTURES, 'simple.pdf'), 'rapport.pdf');

    const result = await service.uploadPdf(file, 'plan-1', 'user-A');

    expect(result.has_text).toBe(true);
    expect(result.extraction.status).toBe('DONE');
    expect(result.extraction.pages).toBe(1);

    const created = stored();
    expect(created.content_raw).toContain('La veille strategique');
    expect(created.metadata.pdf.status).toBe('DONE');
    expect(created.metadata.pdf.pages[0]).toMatchObject({ n: 1, start: 0 });
    expect(created.metadata.fileType).toBe('pdf');
    expect(created.title).toBe('rapport');
    // Le fichier temporaire de Multer est toujours supprimé.
    expect(fs.existsSync(file.path)).toBe(false);
  });

  it('conserve le PDF scanné et signale l’OCR nécessaire', async () => {
    const file = uploadFile(path.join(PDF_FIXTURES, 'no-text.pdf'), 'scan.pdf');

    const result = await service.uploadPdf(file, 'plan-1', 'user-A');

    expect(result.has_text).toBe(false);
    expect(result.extraction.status).toBe('SKIPPED');
    expect(result.extraction.reason).toBe('no_text_layer');
    expect(result.extraction.ocr_required).toBe(true);

    const created = stored();
    expect(created.content_raw).toBeNull();
    expect(created.metadata.pdf.ocrRequired).toBe(true);
    // Le fichier original reste stocké : aucune perte.
    expect(await storage.exists(created.metadata.storage.key)).toBe(true);
  });

  it('conserve le PDF corrompu et enregistre l’échec', async () => {
    const file = uploadFile(path.join(PDF_FIXTURES, 'corrupt.pdf'), 'casse.pdf');

    const result = await service.uploadPdf(file, 'plan-1', 'user-A');

    expect(result.has_text).toBe(false);
    expect(result.extraction.status).toBe('FAILED');
    expect(result.extraction.reason).toBe('corrupt');
    expect(stored().content_raw).toBeNull();
    expect(await storage.exists(stored().metadata.storage.key)).toBe(true);
  });

  it('extrait le texte d’un DOCX', async () => {
    const file = uploadFile(path.join(DOCX_FIXTURES, 'simple.docx'), 'note.docx');

    const result = await service.uploadPdf(file, 'plan-1', 'user-A');

    expect(result.file_type).toBe('docx');
    expect(result.extraction.status).toBe('DONE');
    expect(stored().content_raw).toContain('Rapport strategique 2026');
    expect(stored().metadata.pdf.extractor).toBe('ooxml');
  });

  it('extrait le texte d’un fichier TXT', async () => {
    const txtPath = path.join(tmpFiles, 'source.txt');
    fs.writeFileSync(txtPath, 'Compte rendu\n\nDecision validee.', 'utf8');
    const file = uploadFile(txtPath, 'compte-rendu.txt');

    const result = await service.uploadPdf(file, 'plan-1', 'user-A');

    expect(result.file_type).toBe('txt');
    expect(stored().content_raw).toContain('Decision validee.');
  });

  it('refuse une extension non prise en charge', async () => {
    const pngPath = path.join(tmpFiles, 'image.png');
    fs.writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const file = uploadFile(pngPath, 'image.png');

    await expect(service.uploadPdf(file, 'plan-1', 'user-A')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.rawItem.create).not.toHaveBeenCalled();
  });

  it('refuse un fichier texte renommé en DOCX', async () => {
    const fakePath = path.join(tmpFiles, 'faux.docx');
    fs.writeFileSync(fakePath, 'ceci est du texte, pas une archive zip');
    const file = uploadFile(fakePath, 'faux.docx');

    await expect(service.uploadPdf(file, 'plan-1', 'user-A')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.rawItem.create).not.toHaveBeenCalled();
  });

  it('refuse un fichier vide', async () => {
    const emptyPath = path.join(tmpFiles, 'vide.txt');
    fs.writeFileSync(emptyPath, '');
    const file = uploadFile(emptyPath, 'vide.txt');

    await expect(service.uploadPdf(file, 'plan-1', 'user-A')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
