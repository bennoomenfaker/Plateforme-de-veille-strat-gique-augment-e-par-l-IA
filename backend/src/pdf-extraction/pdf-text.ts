import type { PdfPageRange } from './pdf-extraction.types';

/**
 * Assemblage du texte de référence (logique pure, sans I/O).
 *
 * Règles :
 *  - le texte de chaque page est normalisé **avant** assemblage ;
 *  - les pages sont séparées par exactement `PDF_PAGE_SEPARATOR` ;
 *  - les offsets stockés décrivent le texte renvoyé, séparateur compris ;
 *  - la troncature ne déplace jamais un offset déjà calculé.
 *
 * La normalisation est idempotente : la repasser sur le texte assemblé ne
 * change rien. Les offsets restent donc valides après le nettoyage du
 * pipeline (`ProcessingService`).
 */

export const PDF_PAGE_SEPARATOR = '\n\n';

/**
 * Normalise le texte d'une page : fins de ligne Unix, espaces compactés,
 * caractères de contrôle retirés, lignes vides bornées.
 *
 * Aucun caractère de contenu n'est supprimé : seuls les blancs sont compactés.
 */
export function normalizePageText(raw: string | null | undefined): string {
  if (!raw) return '';
  return String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0\u2000-\u200a]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface BuildPdfTextOptions {
  maxCharsPerPage: number;
  maxChars: number;
}

export interface BuiltPdfText {
  text: string;
  pages: PdfPageRange[];
  totalCharacters: number;
  /** Vrai dès qu'une page ou le document a été coupé. */
  truncated: boolean;
  emptyPages: number[];
}

/**
 * Assemble les pages en un seul texte et calcule les offsets.
 *
 * `pages[].start` / `end` sont des index absolus dans `text`, fin exclusive.
 * Pour une page entièrement coupée par la limite globale, `start === end`
 * et `chars === 0`.
 */
export function buildPdfText(
  pages: Array<{ n: number; text: string | null | undefined }>,
  options: BuildPdfTextOptions,
): BuiltPdfText {
  const maxCharsPerPage = Math.max(0, Math.floor(options.maxCharsPerPage));
  const maxChars = Math.max(0, Math.floor(options.maxChars));

  let text = '';
  let truncated = false;
  const ranges: PdfPageRange[] = [];
  const emptyPages: number[] = [];

  for (const page of pages) {
    const normalized = normalizePageText(page.text);
    const pageWasEmpty = normalized.length === 0;
    if (pageWasEmpty) emptyPages.push(page.n);

    let content = normalized;
    if (content.length > maxCharsPerPage) {
      content = content.slice(0, maxCharsPerPage);
      truncated = true;
    }

    const separator = ranges.length > 0 ? PDF_PAGE_SEPARATOR : '';
    const room = maxChars - text.length - separator.length;
    if (content.length > room) {
      content = room > 0 ? content.slice(0, room) : '';
      truncated = true;
    }

    if (content.length === 0 && separator.length > 0) {
      // Page sans place restante : aucun caractère ajouté, aucun séparateur
      // orphelin. Les offsets restent contigus.
      ranges.push({
        n: page.n,
        start: text.length,
        end: text.length,
        chars: 0,
        empty: pageWasEmpty,
      });
      continue;
    }

    text += separator;
    const start = text.length;
    text += content;
    ranges.push({
      n: page.n,
      start,
      end: text.length,
      chars: content.length,
      empty: pageWasEmpty,
    });
  }

  return {
    text,
    pages: ranges,
    totalCharacters: text.length,
    truncated,
    emptyPages,
  };
}

/**
 * Vérifie que les offsets décrivent exactement le texte fourni.
 * Utilisé par les tests et par les contrôles de cohérence internes.
 */
export function rangesMatchText(
  text: string,
  ranges: PdfPageRange[],
): boolean {
  if (!Array.isArray(ranges)) return false;
  if (ranges.length === 0) return text.length === 0;
  let previousEnd = 0;
  for (const range of ranges) {
    // Entre deux pages : soit les offsets sont contigus (page vide non
    // représentée), soit le séparateur exact est présent.
    if (range.start !== previousEnd) {
      if (text.slice(previousEnd, range.start) !== PDF_PAGE_SEPARATOR) {
        return false;
      }
    }
    if (range.end !== range.start + range.chars) return false;
    if (range.end > text.length) return false;
    previousEnd = range.end;
  }
  return previousEnd === text.length;
}
