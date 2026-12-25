import * as cheerio from 'cheerio';

/**
 * Lot 3 — nettoyage de contenu commun, versionné et traçable.
 *
 * Le comportement reprend exactement le nettoyage T-5.10 :
 *  - HTML : retrait des éléments non éditoriaux, frontières de blocs conservées ;
 *  - texte brut/PDF : normalisation des retours ligne et espaces ;
 *  - aucune suppression du contenu original (`RawItem.content_raw` reste intact).
 */
export const CLEANING_VERSION = 'lot3-v1';

export type CleaningInputKind = 'html' | 'text';

export interface CleanedContent {
  text: string;
  kind: CleaningInputKind;
  version: typeof CLEANING_VERSION;
  metrics: {
    inputChars: number;
    outputChars: number;
    removedChars: number;
    blocks: number;
  };
}

export function normalizeBlockText(value: string): string {
  return (value || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanHtml(raw: string): string {
  if (!raw) return '';
  try {
    const $ = cheerio.load(raw);
    $(
      'script, style, nav, footer, header, aside, iframe, noscript, .ad, .advertisement, .cookie, .cookie-banner, .popup, .modal, .sidebar, .menu, .share, .social-share',
    ).remove();
    $('br').replaceWith('\n');
    $(
      'p, div, li, h1, h2, h3, h4, h5, h6, section, article, blockquote, tr, table, ul, ol',
    ).each((_index, element) => {
      $(element).append('\n\n');
    });
    let text = $('body').text();
    if (!text || text.trim().length < 50) {
      text = $.root().text();
    }
    return normalizeBlockText(text);
  } catch {
    return normalizeBlockText(
      raw
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6]|section|article|blockquote)>/gi, '\n\n')
        .replace(/<[^>]+>/g, ' '),
    );
  }
}

export function looksLikeHtml(raw: string): boolean {
  return /<\/?[a-zA-Z!][^>]*>/.test(raw || '');
}

export function cleanPlainText(raw: string): string {
  if (!raw) return '';
  return looksLikeHtml(raw) ? cleanHtml(raw) : normalizeBlockText(raw);
}

/** Nettoie un contenu et retourne les compteurs de transformation. */
export function cleanContent(raw: string | null | undefined): CleanedContent {
  const input = raw || '';
  const kind: CleaningInputKind = looksLikeHtml(input) ? 'html' : 'text';
  const text = kind === 'html' ? cleanHtml(input) : normalizeBlockText(input);
  return {
    text,
    kind,
    version: CLEANING_VERSION,
    metrics: {
      inputChars: input.length,
      outputChars: text.length,
      removedChars: Math.max(0, input.length - text.length),
      blocks: text ? text.split(/\n{2,}/).filter(Boolean).length : 0,
    },
  };
}
