/**
 * Index de paragraphes d'un document (T-5.10) — logique pure, sans I/O.
 *
 * Objectif : découper `ProcessedItem.content_clean` en paragraphes tout en
 * conservant des **offsets absolus** (`charStart`, `charEnd`). Le texte n'est
 * jamais réécrit : `content.slice(charStart, charEnd)` restitue exactement le
 * paragraphe. On peut donc rattacher une citation vérifiée à son paragraphe sans
 * dupliquer le contenu ni inventer de référence.
 *
 * L'index est sérialisable dans `ProcessedItem.metadata.paragraphs` (champ JSON
 * existant) : aucune migration n'est nécessaire. Un hash du texte source permet
 * de détecter un index périmé si `content_clean` changeait.
 *
 * Limite : la pagination PDF n'est pas disponible dans le contenu nettoyé
 * actuel ; `pageNumber` vaut `null` (voir documentation T-5.10).
 */
import { createHash } from 'crypto';
import { findQuoteRange } from './quote-range';

/** Version du format d'index : à incrémenter si la segmentation change. */
export const PARAGRAPH_SEGMENTATION_VERSION = 1;

/** Garde-fous de taille : un document ne doit pas produire un index illimité. */
export const MAX_PARAGRAPHS = 1000;
export const MAX_PARAGRAPH_CHARS = 4000;

export interface DocumentParagraph {
  /** Position 0-based dans l'index. */
  index: number;
  /** Offset absolu inclusif dans `content_clean`. */
  charStart: number;
  /** Offset absolu exclusif dans `content_clean`. */
  charEnd: number;
  /** Page PDF si connue ; `null` aujourd'hui (contenu nettoyé sans pagination). */
  pageNumber: number | null;
}

export interface ParagraphIndex {
  version: number;
  sourceCharCount: number;
  sourceHash: string;
  paragraphs: DocumentParagraph[];
}

export interface ParagraphQuoteLocation {
  paragraphIndex: number;
  charStart: number;
  charEnd: number;
  pageNumber: number | null;
  /** La citation traverse plusieurs paragraphes (offset de départ conservé). */
  spansParagraphs: boolean;
}

export interface DocumentParagraphsResult {
  index: ParagraphIndex | null;
  /** L'index a été recalculé (absent, invalide ou périmé). */
  computed: boolean;
  /** Un index stocké existait mais ne correspond plus au contenu. */
  stale: boolean;
}

interface Range {
  start: number;
  end: number;
}

/** Hash stable du texte indexé (détection d'index périmé). */
export function hashDocumentText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function trimRange(text: string, range: Range): Range | null {
  let { start, end } = range;
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return end > start ? { start, end } : null;
}

/**
 * Découpe en blocs : priorité aux lignes vides (paragraphes HTML), sinon aux
 * retours à la ligne simples (texte brut / RSS). Les offsets restent absolus.
 */
function blockRanges(text: string): Range[] {
  const hasBlankLine = /\n[ \t\r]*\n/.test(text);
  const separator = hasBlankLine ? /\n[ \t\r]*\n+/g : /\n+/g;
  const ranges: Range[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = separator.exec(text))) {
    const trimmed = trimRange(text, { start: cursor, end: match.index });
    if (trimmed) ranges.push(trimmed);
    cursor = match.index + match[0].length;
  }

  const last = trimRange(text, { start: cursor, end: text.length });
  if (last) ranges.push(last);
  return ranges;
}

const SENTENCE_END_MARKERS = ['. ', '! ', '? ', '; ', '.\n', '!\n', '?\n'];

/**
 * Un bloc trop long est sous-découpé de façon déterministe, en préférant une
 * fin de phrase puis un espace. Aucun caractère n'est supprimé : seuls les
 * offsets changent, le texte reste intégralement couvert.
 */
function splitLongRange(text: string, range: Range): Range[] {
  if (range.end - range.start <= MAX_PARAGRAPH_CHARS) return [range];

  const parts: Range[] = [];
  let start = range.start;

  while (start < range.end) {
    const hardEnd = Math.min(start + MAX_PARAGRAPH_CHARS, range.end);
    if (hardEnd >= range.end) {
      const tail = trimRange(text, { start, end: range.end });
      if (tail) parts.push(tail);
      break;
    }

    const window = text.slice(start, hardEnd);
    let cut = -1;
    for (const marker of SENTENCE_END_MARKERS) {
      const index = window.lastIndexOf(marker);
      if (index >= 0) cut = Math.max(cut, index + marker.length);
    }
    if (cut < window.length * 0.4) {
      const space = window.lastIndexOf(' ');
      cut = space > window.length * 0.4 ? space : window.length;
    }

    const chunk =
      trimRange(text, { start, end: start + cut }) ??
      trimRange(text, { start, end: hardEnd });
    if (!chunk) {
      start = hardEnd;
      continue;
    }

    parts.push(chunk);
    start = chunk.end;
    while (start < range.end && /\s/.test(text[start])) start++;
  }

  return parts;
}

/**
 * Segmente un texte en paragraphes indexés.
 * Retourne `null` pour un texte vide (aucun paragraphe inventé).
 */
export function segmentParagraphs(
  text: string,
  options: { maxParagraphs?: number } = {},
): ParagraphIndex | null {
  if (!text || !text.trim()) return null;

  const maxParagraphs = Math.max(
    1,
    Math.min(options.maxParagraphs ?? MAX_PARAGRAPHS, MAX_PARAGRAPHS),
  );
  const ranges = blockRanges(text)
    .flatMap((range) => splitLongRange(text, range))
    .slice(0, maxParagraphs);
  if (ranges.length === 0) return null;

  return {
    version: PARAGRAPH_SEGMENTATION_VERSION,
    sourceCharCount: text.length,
    sourceHash: hashDocumentText(text),
    paragraphs: ranges.map((range, index) => ({
      index,
      charStart: range.start,
      charEnd: range.end,
      pageNumber: null,
    })),
  };
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/** Valide un index stocké avant de lui faire confiance (métadonnée non fiable). */
export function isParagraphIndex(value: unknown): value is ParagraphIndex {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.version !== PARAGRAPH_SEGMENTATION_VERSION) return false;
  if (!isInteger(candidate.sourceCharCount) || candidate.sourceCharCount < 0) {
    return false;
  }
  if (
    typeof candidate.sourceHash !== 'string' ||
    candidate.sourceHash.length !== 64
  ) {
    return false;
  }
  if (!Array.isArray(candidate.paragraphs)) return false;

  let previousEnd = -1;
  for (let position = 0; position < candidate.paragraphs.length; position++) {
    const paragraph = candidate.paragraphs[position] as Record<string, unknown>;
    if (!paragraph || typeof paragraph !== 'object') return false;
    if (paragraph.index !== position) return false;
    if (!isInteger(paragraph.charStart) || !isInteger(paragraph.charEnd)) {
      return false;
    }
    if (paragraph.charStart < 0) return false;
    if (paragraph.charEnd <= paragraph.charStart) return false;
    if (paragraph.charEnd > candidate.sourceCharCount) return false;
    if (paragraph.charStart < previousEnd) return false;
    if (
      paragraph.pageNumber !== null &&
      !(isInteger(paragraph.pageNumber) && paragraph.pageNumber > 0)
    ) {
      return false;
    }
    previousEnd = paragraph.charEnd;
  }
  return true;
}

/** Lit `metadata.paragraphs` sans jamais faire confiance à sa forme. */
export function readParagraphIndex(metadata: unknown): ParagraphIndex | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const candidate = (metadata as Record<string, unknown>).paragraphs;
  return isParagraphIndex(candidate) ? candidate : null;
}

/**
 * Index utilisable pour un document :
 * 1. index stocké et cohérent (même longueur + même hash) ;
 * 2. sinon recalcul à la volée — les documents déjà traités restent exploitables
 *    sans backfill ni réécriture.
 */
export function getDocumentParagraphs(
  content: string | null | undefined,
  metadata: unknown,
  options: { maxParagraphs?: number } = {},
): DocumentParagraphsResult {
  const text = content ?? '';
  const stored = readParagraphIndex(metadata);

  if (
    stored &&
    stored.sourceCharCount === text.length &&
    stored.sourceHash === hashDocumentText(text)
  ) {
    return { index: stored, computed: false, stale: false };
  }

  return {
    index: segmentParagraphs(text, options),
    computed: true,
    stale: stored !== null,
  };
}

/**
 * Rattache une citation exacte à son paragraphe.
 * La citation est d'abord vérifiée mot pour mot (`findQuoteRange`) ; une
 * citation inventée ou reformulée ne reçoit aucun paragraphe.
 */
export function locateQuoteInParagraphs(
  content: string,
  quote: string,
  paragraphs: DocumentParagraph[],
): ParagraphQuoteLocation | null {
  if (!content || paragraphs.length === 0) return null;

  const range = findQuoteRange(content, quote);
  if (!range) return null;

  const startParagraph = paragraphs.find(
    (paragraph) =>
      range.start >= paragraph.charStart && range.start < paragraph.charEnd,
  );
  if (!startParagraph) return null;

  const endParagraph = paragraphs.find(
    (paragraph) =>
      range.end > paragraph.charStart && range.end <= paragraph.charEnd,
  );

  return {
    paragraphIndex: startParagraph.index,
    charStart: range.start,
    charEnd: range.end,
    pageNumber: startParagraph.pageNumber,
    spansParagraphs:
      !endParagraph || endParagraph.index !== startParagraph.index,
  };
}
