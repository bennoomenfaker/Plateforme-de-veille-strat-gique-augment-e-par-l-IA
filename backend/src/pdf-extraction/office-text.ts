/**
 * Extraction du texte des classeurs Excel (.xlsx) et des présentations
 * PowerPoint (.pptx), sans dépendance ajoutée : ce sont des archives ZIP
 * d'XML (OOXML), lues avec les bornes de `zip-entries.ts`.
 *
 * - XLSX : les chaînes partagées (`xl/sharedStrings.xml`) sont résolues, les
 *   feuilles sont lues dans l'ordre du classeur (`xl/workbook.xml` +
 *   `xl/_rels/workbook.xml.rels`), une feuille devient un bloc de texte dont
 *   les lignes correspondent aux lignes du tableur et les cellules sont
 *   séparées par des tabulations.
 * - PPTX : les diapositives sont lues dans l'ordre de la présentation
 *   (`ppt/presentation.xml` + relations), chaque diapositive devient un bloc,
 *   chaque paragraphe (`a:p`) une ligne.
 *
 * Ce module ne produit que du texte ; la normalisation et les statuts sont
 * gérés par l'extracteur commun (`buildPdfText`).
 */
import * as cheerio from 'cheerio';
import { OoxmlError, decodeXmlEntities, isDocxSignature } from './ooxml-text';
import { readNamedZipEntry, readZipEntriesMatching } from './zip-entries';

const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

/** Détecte une signature ZIP (début d'archive PK). */
export function isZipSignature(head: Buffer): boolean {
  return isDocxSignature(head);
}

function attr(xml: string, name: string): string | null {
  const match = new RegExp(`${name}="([^"]*)"`).exec(xml);
  return match ? match[1] : null;
}

/** Toutes les valeurs d'un attribut XML, dans l'ordre du document. */
function attrAll(xml: string, name: string): string[] {
  const values: string[] = [];
  const pattern = new RegExp(`${name}="([^"]*)"`, 'g');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) values.push(match[1]);
  return values;
}

/** Texte visible d'un fragment XML : concaténation des `<t>` et `<a:t>`. */
function richText(fragment: string): string {
  const parts: string[] = [];
  const pattern = /<(?:[A-Za-z0-9]+:)?t[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?t>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(fragment)) !== null) {
    parts.push(decodeXmlEntities(match[1]));
  }
  return parts.join('');
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const pattern = /<si>([\s\S]*?)<\/si>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    strings.push(richText(match[1]));
  }
  return strings;
}

function sheetCellText(
  cellXml: string,
  type: string | null,
  shared: string[],
): string {
  if (type === 'inlineStr') {
    const isMatch = /<is>([\s\S]*?)<\/is>/.exec(cellXml);
    return isMatch ? richText(isMatch[1]) : '';
  }
  const valueMatch = /<v>([\s\S]*?)<\/v>/.exec(cellXml);
  if (!valueMatch) return '';
  const raw = decodeXmlEntities(valueMatch[1]).trim();
  if (type === 's') {
    const index = Number.parseInt(raw, 10);
    return Number.isInteger(index) && index >= 0 && index < shared.length
      ? shared[index]
      : '';
  }
  if (type === 'b') return raw === '1' ? 'true' : raw === '0' ? 'false' : raw;
  return raw;
}

function worksheetToText(xml: string, shared: string[]): string {
  const lines: string[] = [];
  const rowPattern = /<row[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowPattern.exec(xml)) !== null) {
    const cells: string[] = [];
    const cellPattern = /<c\s[^>]*>([\s\S]*?)<\/c>|<c\s[^>]*\/>/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellPattern.exec(rowMatch[1])) !== null) {
      const opening = /<c\s([^>]*?)\/?>/.exec(cellMatch[0]);
      const type = opening ? attr(opening[1], 't') : null;
      cells.push(sheetCellText(cellMatch[0], type, shared));
    }
    // Ligne entièrement vide : conservée comme ligne vide (bornée ensuite).
    lines.push(cells.join('\t'));
  }
  return lines.join('\n');
}

/**
 * Noms des feuilles dans l'ordre du classeur, résolus via les relations.
 * Repli : l'ordre alphabétique des fichiers `xl/worksheets/sheet*.xml`.
 */
function orderedWorksheetNames(archive: Buffer): string[] | null {
  const workbook = readNamedZipEntry(archive, 'xl/workbook.xml', MAX_ENTRY_BYTES);
  const rels = readNamedZipEntry(archive, 'xl/_rels/workbook.xml.rels', MAX_ENTRY_BYTES);
  if (!workbook || !rels) return null;
  const workbookXml = workbook.toString('utf8');
  const relsXml = rels.toString('utf8');

  const relTarget = new Map<string, string>();
  const relPattern = /<Relationship\b[^>]*>/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relPattern.exec(relsXml)) !== null) {
    const id = attr(relMatch[0], 'Id');
    const target = attr(relMatch[0], 'Target');
    if (id && target) relTarget.set(id, target);
  }

  const names: string[] = [];
  const sheetPattern = /<sheet\b[^>]*>/g;
  let sheetMatch: RegExpExecArray | null;
  while ((sheetMatch = sheetPattern.exec(workbookXml)) !== null) {
    const rid = attr(sheetMatch[0], 'r:id');
    const target = rid ? relTarget.get(rid) : null;
    if (!target) continue;
    const normalized = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    names.push(normalized);
  }
  return names.length > 0 ? names : null;
}

/** Extrait le texte d'un classeur XLSX, une feuille par bloc. */
export function extractXlsxText(archive: Buffer): string {
  const sharedEntry = readNamedZipEntry(archive, 'xl/sharedStrings.xml', MAX_ENTRY_BYTES);
  const shared = sharedEntry ? parseSharedStrings(sharedEntry.toString('utf8')) : [];

  const ordered = orderedWorksheetNames(archive);
  const sheets = readZipEntriesMatching(
    archive,
    (name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name),
    { maxEntryBytes: MAX_ENTRY_BYTES, maxTotalBytes: MAX_TOTAL_BYTES, names: ordered ?? undefined },
  );
  if (sheets.length === 0) {
    throw new OoxmlError('corrupt', 'Classeur Excel illisible (aucune feuille)');
  }
  return sheets
    .map((sheet) => worksheetToText(sheet.content.toString('utf8'), shared))
    .join('\n\n');
}

function slideToText(xml: string): string {
  const lines: string[] = [];
  const paragraphPattern = /<a:p>([\s\S]*?)<\/a:p>/g;
  let match: RegExpExecArray | null;
  while ((match = paragraphPattern.exec(xml)) !== null) {
    const text = richText(match[1]).trim();
    if (text) lines.push(text);
  }
  return lines.join('\n');
}

/** Noms des diapositives dans l'ordre de la présentation. */
function orderedSlideNames(archive: Buffer): string[] | null {
  const presentation = readNamedZipEntry(archive, 'ppt/presentation.xml', MAX_ENTRY_BYTES);
  const rels = readNamedZipEntry(archive, 'ppt/_rels/presentation.xml.rels', MAX_ENTRY_BYTES);
  if (!presentation || !rels) return null;
  const presentationXml = presentation.toString('utf8');
  const relsXml = rels.toString('utf8');

  const relTarget = new Map<string, string>();
  const relPattern = /<Relationship\b[^>]*>/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relPattern.exec(relsXml)) !== null) {
    const id = attr(relMatch[0], 'Id');
    const target = attr(relMatch[0], 'Target');
    if (id && target) relTarget.set(id, target);
  }

  const names: string[] = [];
  const idList = /<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/.exec(presentationXml);
  if (!idList) return null;
  for (const rid of attrAll(idList[1], 'r:id')) {
    const target = relTarget.get(rid);
    if (!target) continue;
    const normalized = target.startsWith('/') ? target.slice(1) : `ppt/${target.replace(/^\.\//, '')}`;
    names.push(normalized);
  }
  return names.length > 0 ? names : null;
}

/** Extrait le texte d'une présentation PPTX, une diapositive par bloc. */
export function extractPptxText(archive: Buffer): string {
  const ordered = orderedSlideNames(archive);
  const slides = readZipEntriesMatching(
    archive,
    (name) => /^ppt\/slides\/slide\d+\.xml$/.test(name),
    { maxEntryBytes: MAX_ENTRY_BYTES, maxTotalBytes: MAX_TOTAL_BYTES, names: ordered ?? undefined },
  );
  if (slides.length === 0) {
    throw new OoxmlError('corrupt', 'Présentation illisible (aucune diapositive)');
  }
  return slides.map((slide) => slideToText(slide.content.toString('utf8'))).join('\n\n');
}

const HTML_DROP_SELECTORS = [
  'script',
  'style',
  'noscript',
  'nav',
  'header',
  'footer',
  'form',
  'button',
  'svg',
  'iframe',
  'aside',
].join(',');

/**
 * Extrait le texte lisible d'un document HTML : le contenu principal
 * (`main`, sinon `article`, sinon `body`) sans script/style/navigation,
 * les blocs (paragraphes, titres, listes, lignes de tableau) séparés par
 * des lignes vides.
 */
export function extractHtmlText(html: string): string {
  if (!html || !html.trim()) return '';
  const $ = cheerio.load(html);
  $('script, style, noscript, svg, iframe').remove();

  let root = $('main').first();
  if (!root.length) root = $('article').first();
  if (!root.length) root = $('body').first();
  if (!root.length) {
    const fallback = $('body').first();
    root = (fallback.length ? fallback : $.root()) as unknown as typeof root;
  }

  const clone = root.clone();
  clone.find(HTML_DROP_SELECTORS).remove();

  const blocks: string[] = [];
  clone
    .find('h1,h2,h3,h4,h5,h6,p,li,tr,blockquote,pre,figcaption')
    .each((_index, element) => {
      const text = $(element).text().replace(/\s+/g, ' ').trim();
      if (text) blocks.push(text);
    });

  if (blocks.length === 0) {
    const fallback = clone.text().replace(/\s+/g, ' ').trim();
    if (fallback) blocks.push(fallback);
  }
  return blocks.join('\n\n');
}
