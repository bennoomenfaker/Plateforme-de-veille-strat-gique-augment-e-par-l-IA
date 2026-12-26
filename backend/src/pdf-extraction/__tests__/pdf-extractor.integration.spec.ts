import * as crypto from 'crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalStorageService } from '../../storage/local-storage.service';
import { StorageError, StorageSettings } from '../../storage/storage.types';
import { PdfExtractorService } from '../pdf-extractor.service';
import { DocumentExtractorService } from '../document-extractor.service';
import { rangesMatchText } from '../pdf-text';

const PDF_FIXTURES = path.resolve(__dirname, '../../../test/fixtures/pdf');
const DOCX_FIXTURES = path.resolve(__dirname, '../../../test/fixtures/docx');

/**
 * Extraction réelle sur un corpus de PDF/DOCX/TXT.
 *
 * Le processus fils est un fichier compilé : ces tests exigent un build
 * préalable (`npm run build`). Ils sont ignorés si le build est absent, pour ne
 * pas masquer un échec d'empaquetage par une erreur de configuration.
 */
const childBuilt = [
  path.resolve(__dirname, '..', 'pdf-extract.child.js'),
  path.resolve(process.cwd(), 'dist', 'pdf-extraction', 'pdf-extract.child.js'),
].some((candidate) => existsSync(candidate));

const describeIfBuilt = childBuilt ? describe : describe.skip;

describeIfBuilt('PdfExtractorService — intégration', () => {
  let root: string;
  let storage: LocalStorageService;
  let pdf: PdfExtractorService;
  let documents: DocumentExtractorService;

  const fixture = (name: string) => readFileSync(path.join(PDF_FIXTURES, name));

  const store = async (name: string): Promise<string> => {
    const body = fixture(name);
    const key = `documents/${name}`;
    await storage.upload({
      key,
      body,
      size: body.length,
      contentType: 'application/pdf',
      sha256: crypto.createHash('sha256').update(body).digest('hex'),
    });
    return storage.reference(key);
  };

  const tempPdfs = () =>
    readdirSync(os.tmpdir()).filter((name) => name.startsWith('veille-pdf-'));

  beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'veille-extract-'));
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
    pdf = new PdfExtractorService(storage);
    documents = new DocumentExtractorService(pdf);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('extrait le texte d’un PDF simple avec son empreinte', async () => {
    const reference = await store('simple.pdf');
    const result = await pdf.extract(reference);

    expect(result.status).toBe('DONE');
    expect(result.reason).toBeNull();
    expect(result.totalPages).toBe(1);
    expect(result.text).toContain('La veille strategique');
    expect(result.sha256).toBe(
      crypto.createHash('sha256').update(fixture('simple.pdf')).digest('hex'),
    );
    expect(result.extractor).toBe('pdf-parse');
    expect(result.extractorVersion).toBe('2.4.5');
  });

  it('conserve les offsets exacts d’un PDF multipage', async () => {
    const result = await pdf.extract(await store('multipage.pdf'));

    expect(result.status).toBe('DONE');
    expect(result.pages.map((page) => page.n)).toEqual([1, 2, 3]);
    expect(rangesMatchText(result.text, result.pages)).toBe(true);
    expect(result.text.slice(result.pages[1].start, result.pages[1].end)).toContain(
      'Paragraphe de la page 2',
    );
  });

  it('détecte les pages sans texte d’un PDF mixte', async () => {
    const result = await pdf.extract(await store('empty-pages.pdf'));

    expect(result.status).toBe('DONE');
    expect(result.totalPages).toBe(4);
    expect(result.emptyPages).toEqual([2, 3]);
    expect(rangesMatchText(result.text, result.pages)).toBe(true);
  });

  it('reconnaît un PDF scanné par OCR, ou signale « OCR requis » si l’OCR est indisponible', async () => {
    const result = await pdf.extract(await store('no-text.pdf'));

    if (result.status === 'DONE') {
      // OCR réel disponible (tesseract + pdftoppm) : le scan produit du texte.
      expect(result.text.length).toBeGreaterThan(0);
      expect(result.extractor).toContain('ocr');
      expect(rangesMatchText(result.text, result.pages)).toBe(true);
    } else {
      // Repli historique quand l'OCR n'est pas installé sur la machine.
      expect(result.status).toBe('SKIPPED');
      expect(result.reason).toBe('no_text_layer');
      expect(result.ocrRequired).toBe(true);
      expect(result.text).toBe('');
    }
  });

  it('refuse un PDF corrompu sans planter', async () => {
    const result = await pdf.extract(await store('corrupt.pdf'));

    expect(result.status).toBe('FAILED');
    expect(result.reason).toBe('corrupt');
    expect(result.sha256).toHaveLength(64);
  });

  it('refuse un PDF protégé par un mot de passe', async () => {
    const result = await pdf.extract(await store('encrypted.pdf'));

    expect(result.status).toBe('SKIPPED');
    expect(result.reason).toBe('password_protected');
    expect(result.ocrRequired).toBe(false);
  });

  it('refuse un fichier vide', async () => {
    const result = await pdf.extract(await store('empty.pdf'));

    expect(result.status).toBe('FAILED');
    expect(result.reason).toBe('empty_file');
  });

  it('signale une référence de stockage inexistante', async () => {
    const result = await pdf.extract('documents/absent.pdf');

    expect(result.status).toBe('FAILED');
    expect(result.reason).toBe('file_missing');
  });

  it('applique la limite de pages', async () => {
    process.env.PDF_EXTRACT_MAX_PAGES = '3';
    try {
      const result = await pdf.extract(await store('ten-pages.pdf'));
      expect(result.status).toBe('SKIPPED');
      expect(result.reason).toBe('too_many_pages');
      expect(result.totalPages).toBe(10);
    } finally {
      delete process.env.PDF_EXTRACT_MAX_PAGES;
    }
  });

  it('applique la limite de taille', async () => {
    process.env.PDF_EXTRACT_MAX_BYTES = '100';
    try {
      const result = await pdf.extract(await store('multipage.pdf'));
      expect(result.status).toBe('SKIPPED');
      expect(result.reason).toBe('too_large');
    } finally {
      delete process.env.PDF_EXTRACT_MAX_BYTES;
    }
  });

  it('applique la limite de caractères et signale la troncature', async () => {
    process.env.PDF_EXTRACT_MAX_CHARS = '200';
    try {
      const result = await pdf.extract(await store('multipage.pdf'));
      expect(result.status).toBe('DONE');
      expect(result.truncated).toBe(true);
      expect(result.totalCharacters).toBeLessThanOrEqual(200);
      expect(rangesMatchText(result.text, result.pages)).toBe(true);
    } finally {
      delete process.env.PDF_EXTRACT_MAX_CHARS;
    }
  });

  it('arrête le processus fils au délai maximal', async () => {
    process.env.PDF_EXTRACT_TIMEOUT_MS = '1';
    try {
      const result = await pdf.extract(await store('ten-pages.pdf'));
      expect(result.status).toBe('FAILED');
      expect(result.reason).toBe('timeout');
    } finally {
      delete process.env.PDF_EXTRACT_TIMEOUT_MS;
    }
  });

  it('supprime toujours le fichier temporaire', async () => {
    const before = tempPdfs().length;
    await pdf.extract(await store('simple.pdf'));
    await pdf.extract(await store('corrupt.pdf'));

    expect(tempPdfs().length).toBe(before);
  });

  it('extrait le texte d’un DOCX', async () => {
    const body = readFileSync(path.join(DOCX_FIXTURES, 'simple.docx'));
    await storage.upload({
      key: 'documents/simple.docx',
      body,
      size: body.length,
      contentType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sha256: crypto.createHash('sha256').update(body).digest('hex'),
    });

    const result = await documents.extract(storage.reference('documents/simple.docx'));

    expect(result.status).toBe('DONE');
    expect(result.extractor).toBe('ooxml');
    expect(result.text).toContain('Rapport strategique 2026');
    expect(result.text).toContain('Cellule A Cellule B');
    expect(result.totalPages).toBe(1);
    expect(rangesMatchText(result.text, result.pages)).toBe(true);
  });

  it('signale un DOCX sans texte', async () => {
    const body = readFileSync(path.join(DOCX_FIXTURES, 'empty.docx'));
    await storage.upload({
      key: 'documents/empty.docx',
      body,
      size: body.length,
      contentType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    const result = await documents.extract(storage.reference('documents/empty.docx'));
    expect(result.status).toBe('SKIPPED');
    expect(result.reason).toBe('no_text_layer');
    expect(result.ocrRequired).toBe(false);
  });

  it('extrait le texte d’un fichier TXT', async () => {
    const body = Buffer.from('Titre du rapport\n\nCorps du rapport en clair.', 'utf8');
    await storage.upload({
      key: 'documents/note.txt',
      body,
      size: body.length,
      contentType: 'text/plain; charset=utf-8',
    });

    const result = await documents.extract(storage.reference('documents/note.txt'));

    expect(result.status).toBe('DONE');
    expect(result.extractor).toBe('text');
    expect(result.text).toContain('Corps du rapport en clair.');
  });

  it('refuse un DOCX corrompu', async () => {
    const body = readFileSync(path.join(DOCX_FIXTURES, 'corrupt.docx'));
    await storage.upload({
      key: 'documents/corrupt.docx',
      body,
      size: body.length,
      contentType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    const result = await documents.extract(storage.reference('documents/corrupt.docx'));
    expect(result.status).toBe('FAILED');
    expect(result.reason).toBe('corrupt');
  });

  it('extrait un TXT UTF-8 en français, anglais et arabe', async () => {
    const samples = [
      { key: 'documents/fr.txt', text: 'Rapport stratégique — décision validée.' },
      { key: 'documents/en.txt', text: 'Strategic report — decision approved.' },
      { key: 'documents/ar.txt', text: 'تقرير استراتيجي — تمت الموافقة على القرار.' },
    ];
    for (const sample of samples) {
      const body = Buffer.from(sample.text, 'utf8');
      await storage.upload({
        key: sample.key,
        body,
        size: body.length,
        contentType: 'text/plain; charset=utf-8',
      });
      const result = await documents.extract(storage.reference(sample.key));
      expect(result.status).toBe('DONE');
      expect(result.reason).toBeNull();
      expect(result.extractor).toBe('text');
      expect(result.text).toContain(sample.text);
      expect(result.sha256).toBe(
        crypto.createHash('sha256').update(body).digest('hex'),
      );
    }
  });

  it('signale un stockage indisponible sans le confondre avec un fichier absent', async () => {
    const unavailable = new PdfExtractorService({
      provider: 'minio',
      bucket: 'test',
      maxObjectBytes: 1024,
      download: jest.fn().mockRejectedValue(
        new StorageError('UNAVAILABLE', 'MinIO injoignable'),
      ),
    } as any);
    const result = await unavailable.extract('documents/simple.pdf');
    expect(result.status).toBe('FAILED');
    expect(result.reason).toBe('storage_unavailable');
    expect(result.text).toBe('');
  });

  it('refuse un type non pris en charge sans lire le stockage', async () => {
    const result = await documents.extract('documents/image.png');
    expect(result.status).toBe('FAILED');
    expect(result.reason).toBe('unsupported_type');
  });
});
