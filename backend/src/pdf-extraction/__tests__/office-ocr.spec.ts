import { existsSync, readFileSync } from 'fs';
import * as path from 'path';
import { extractHtmlText, extractPptxText, extractXlsxText } from '../office-text';
import { OcrService } from '../ocr.service';

const OOXML_FIXTURES = path.resolve(__dirname, '../../../test/fixtures/ooxml');
const PDF_FIXTURES = path.resolve(__dirname, '../../../test/fixtures/pdf');

const readFixture = (dir: string, name: string) =>
  readFileSync(path.join(dir, name));

describe('Extraction XLSX (Lot 4)', () => {
  it('résout les chaînes partagées, les inlineStr et les nombres, feuilles dans l’ordre du classeur', () => {
    const text = extractXlsxText(readFixture(OOXML_FIXTURES, 'sample.xlsx'));

    // Feuille 1 (Synthese) avant feuille 2 (Detail), malgré l'ordre alphabétique inverse des rels.
    expect(text.indexOf('Energie solaire')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('Energie solaire')).toBeLessThan(text.indexOf('Formule texte'));
    expect(text).toContain('Capacite installee MW');
    expect(text).toContain('Tunisie');
    expect(text).toContain('1250');
    expect(text).toContain('Note directe');
    expect(text).toContain('true');
    expect(text).toContain('Formule texte');
  });

  it('refuse une archive corrompue sans planter', () => {
    expect(() => extractXlsxText(Buffer.from('pas un zip du tout'))).toThrow();
  });
});

describe('Extraction PPTX (Lot 4)', () => {
  it('respecte l’ordre de la présentation et lit les paragraphes', () => {
    const text = extractPptxText(readFixture(OOXML_FIXTURES, 'sample.pptx'));

    // La fixture place slide2 en première position via les relations
    // (rId1 → slides/slide2.xml) : l'ordre de présentation doit primer
    // sur l'ordre alphabétique des fichiers.
    expect(text.indexOf('Titre deuxieme diapo')).toBeLessThan(
      text.indexOf('Titre premiere diapo'),
    );
    expect(text).toContain('Contenu premiere diapo');
    expect(text).toContain('Contenu deuxieme diapo');
    expect(text).toContain('Deuxieme puce');
  });
});

describe('Extraction HTML (Lot 4)', () => {
  it('garde le contenu principal et retire script/style/navigation/pied de page', () => {
    const text = extractHtmlText(
      readFixture(OOXML_FIXTURES, 'sample.html').toString('utf8'),
    );

    expect(text).toContain('Article principal');
    expect(text).toContain('Premier paragraphe du corps');
    expect(text).toContain('Point un');
    expect(text).toContain('Tunisie');
    expect(text).not.toContain('ne doit pas apparaitre');
    expect(text).not.toContain('Menu navigation');
    expect(text).not.toContain('Pied de page');
    expect(text).not.toContain('color:red');
  });

  it('retourne une chaîne vide pour un HTML vide', () => {
    expect(extractHtmlText('   ')).toBe('');
    expect(extractHtmlText('<html><body></body></html>')).toBe('');
  });
});

describe('OCR réel des PDF scannés (Lot 4)', () => {
  const ocr = new OcrService();
  const scanned = path.join(PDF_FIXTURES, 'scanned-ocr.pdf');
  const available = existsSync(scanned);

  it('reconnaît le texte d’une page scannée quand tesseract est disponible', async () => {
    if (!(await ocr.isAvailable())) {
      // Machine sans tesseract/pdftoppm : le service doit rester dégradé proprement.
      expect(await ocr.ocrPdfPages(scanned, [1])).toEqual([]);
      return;
    }
    expect(available).toBe(true);
    const pages = await ocr.ocrPdfPages(scanned, [1]);
    expect(pages).toHaveLength(1);
    expect(pages[0].n).toBe(1);
    expect(pages[0].text.toLowerCase()).toContain('veille');
  });

  it('est désactivable par variable d’environnement', async () => {
    const previous = process.env.PDF_OCR_ENABLED;
    process.env.PDF_OCR_ENABLED = 'false';
    try {
      const disabled = new OcrService();
      expect(disabled.enabled).toBe(false);
      expect(await disabled.isAvailable()).toBe(false);
      expect(await disabled.ocrPdfPages(scanned, [1])).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.PDF_OCR_ENABLED;
      else process.env.PDF_OCR_ENABLED = previous;
    }
  });
});
