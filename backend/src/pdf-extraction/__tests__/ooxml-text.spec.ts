import * as fs from 'fs';
import * as path from 'path';
import {
  OoxmlError,
  decodeTextFile,
  decodeXmlEntities,
  docxXmlToText,
  extractDocxText,
  isDocxSignature,
  readZipEntry,
} from '../ooxml-text';

const FIXTURES = path.resolve(__dirname, '../../../test/fixtures/docx');

/**
 * Lecture d'un DOCX sans dépendance externe : une seule entrée de l'archive
 * est lue, avec un plafond de taille décompressée.
 */
describe('ooxml-text — lecture DOCX', () => {
  const read = (name: string) => fs.readFileSync(path.join(FIXTURES, name));

  it('extrait les paragraphes d’un DOCX simple', () => {
    const text = extractDocxText(read('simple.docx'));

    expect(text).toContain('Rapport strategique 2026');
    expect(text).toContain('Croissance & marges en hausse.');
    expect(text).toContain('Deuxieme ligne du paragraphe.');
    expect(text).toContain('Cellule A\tCellule B');
  });

  it('refuse une archive sans document.xml', () => {
    expect(() => extractDocxText(read('corrupt.docx'))).toThrow(OoxmlError);
    expect(() => extractDocxText(read('corrupt.docx'))).toThrow(/document\.xml/);
  });

  it('plafonne la taille décompressée (bombe ZIP)', () => {
    expect(() => extractDocxText(read('simple.docx'), 10)).toThrow(OoxmlError);
  });

  it('renvoie null pour une entrée absente', () => {
    expect(readZipEntry(read('simple.docx'), 'word/inexistant.xml')).toBeNull();
  });

  it('détecte la signature PK d’un DOCX', () => {
    expect(isDocxSignature(read('simple.docx').subarray(0, 4))).toBe(true);
    expect(isDocxSignature(Buffer.from('%PDF-'))).toBe(false);
  });

  it('convertit les entités XML sans inventer de texte', () => {
    expect(decodeXmlEntities('a &amp; b &lt;c&gt; &#233; &#x41;')).toBe('a & b <c> é A');
    expect(decodeXmlEntities('&inconnu;')).toBe('&inconnu;');
  });

  it('garde un saut de ligne interne et sépare les paragraphes', () => {
    const xml =
      '<w:body><w:p><w:r><w:t>Ligne 1</w:t></w:r><w:r><w:br/></w:r>' +
      '<w:r><w:t>Ligne 2</w:t></w:r></w:p><w:p><w:r><w:t>Suite</w:t></w:r></w:p></w:body>';
    const text = docxXmlToText(xml);

    expect(text).toContain('Ligne 1\nLigne 2');
    expect(text).toContain('\n\nSuite');
  });
});

describe('ooxml-text — fichiers texte', () => {
  it('retire le BOM UTF-8', () => {
    const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Bonjour')]);
    expect(decodeTextFile(withBom)).toBe('Bonjour');
  });

  it('lit un fichier UTF-8 sans BOM', () => {
    expect(decodeTextFile(Buffer.from('Rapport — synthèse', 'utf8'))).toBe(
      'Rapport — synthèse',
    );
  });

  it('lit un fichier UTF-16 LE avec BOM', () => {
    const buffer = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Ok', 'utf16le')]);
    expect(decodeTextFile(buffer)).toBe('Ok');
  });
});
