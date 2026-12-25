/**
 * Pré-extraction déterministe structurée pour préparer l'enrichissement et
 * l'analyse aval (sans appel LLM, aucune donnée inventée).
 *
 * Chaque élément extrait conserve son extrait textuel exact et son offset.
 */

export interface ExtractedFigure {
  value: string;
  kind: 'PERCENT' | 'CURRENCY' | 'QUANTITY';
  quote: string;
  char_start: number;
}

export interface ExtractedDateRef {
  raw: string;
  normalized_utc: string | null;
  char_start: number;
}

export interface CitationAnchor {
  paragraph_index: number;
  char_start: number;
  char_end: number;
  text: string;
}

export interface PreparedDocumentSignals {
  version: 'fact-prep-v1';
  figures: ExtractedFigure[];
  dates: ExtractedDateRef[];
  acronyms: string[];
  citation_anchors: CitationAnchor[];
}

function snippetAround(text: string, index: number, length: number, pad = 35): string {
  const start = Math.max(0, index - pad);
  const end = Math.min(text.length, index + length + pad);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

export function extractStructuredSignals(
  contentClean: string | null | undefined,
): PreparedDocumentSignals {
  const text = (contentClean || '').trim();
  if (!text) {
    return {
      version: 'fact-prep-v1',
      figures: [],
      dates: [],
      acronyms: [],
      citation_anchors: [],
    };
  }

  // 1. Chiffres et données quantitatives
  const figures: ExtractedFigure[] = [];
  const figPatterns: Array<{ regex: RegExp; kind: ExtractedFigure['kind'] }> = [
    { regex: /\b\d{1,3}(?:[.,]\d{1,2})?\s?%/g, kind: 'PERCENT' },
    {
      regex:
        /\b\d{1,3}(?:[\s.,]\d{3})*(?:[.,]\d+)?\s?(?:milliards?|millions?|Md|M|k)?\s?(?:€|\$|£|(?:EUR|USD|TND|DT|GBP|MAD|DZD)(?![\p{L}]))/giu,
      kind: 'CURRENCY',
    },
    {
      regex:
        /\b\d{1,3}(?:[\s.,]\d{3})*(?:[.,]\d+)?\s?(?:MW|GW|kW|MWh|GWh|tonnes?|km|utilisateurs?|clients?|emplois?|brevets?|sites?)\b/gi,
      kind: 'QUANTITY',
    },
  ];

  const seenFig = new Set<string>();
  for (const { regex, kind } of figPatterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null && figures.length < 30) {
      const val = m[0].replace(/\s+/g, ' ').trim();
      const key = `${kind}:${val}:${m.index}`;
      if (seenFig.has(key)) continue;
      seenFig.add(key);
      figures.push({
        value: val,
        kind,
        quote: snippetAround(text, m.index, m[0].length),
        char_start: m.index,
      });
    }
  }

  // 2. Dates explicites (ISO YYYY-MM-DD et FR DD/MM/YYYY)
  const dates: ExtractedDateRef[] = [];
  const seenDates = new Set<string>();

  const isoRegex = /\b(20\d{2}|19\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g;
  let dm: RegExpExecArray | null;
  while ((dm = isoRegex.exec(text)) !== null && dates.length < 20) {
    if (seenDates.has(dm[0])) continue;
    seenDates.add(dm[0]);
    const parsed = new Date(`${dm[0]}T00:00:00.000Z`);
    dates.push({
      raw: dm[0],
      normalized_utc: Number.isNaN(parsed.getTime()) ? null : parsed.toISOString(),
      char_start: dm.index,
    });
  }

  const frRegex = /\b(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])\/(20\d{2}|19\d{2})\b/g;
  while ((dm = frRegex.exec(text)) !== null && dates.length < 20) {
    if (seenDates.has(dm[0])) continue;
    seenDates.add(dm[0]);
    const dd = dm[1].padStart(2, '0');
    const mm = dm[2].padStart(2, '0');
    const yyyy = dm[3];
    const parsed = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000Z`);
    dates.push({
      raw: dm[0],
      normalized_utc: Number.isNaN(parsed.getTime()) ? null : parsed.toISOString(),
      char_start: dm.index,
    });
  }

  // 3. Acronymes / organisations probables (hors mots courts usuels)
  const IGNORE_ACRONYMS = new Set([
    'LES', 'DES', 'QUE', 'QUI', 'DANS', 'POUR', 'AVEC', 'SANS', 'SUR',
    'THE', 'AND', 'FOR', 'NOT', 'BUT', 'ALL', 'ONE', 'TWO', 'NEW',
    'HTML', 'HTTP', 'HTTPS', 'PDF', 'RSS', 'XML', 'JSON', 'URL', 'API',
  ]);
  const acrRegex = /\b[A-Z]{2,6}\b/g;
  const acrSet = new Set<string>();
  let am: RegExpExecArray | null;
  while ((am = acrRegex.exec(text)) !== null && acrSet.size < 25) {
    if (!IGNORE_ACRONYMS.has(am[0])) acrSet.add(am[0]);
  }

  // 4. Ancres de paragraphes (offsets absolus)
  const citationAnchors: CitationAnchor[] = [];
  const paragraphs = text.split(/\n{2,}/);
  let cursor = 0;
  for (let i = 0; i < paragraphs.length && citationAnchors.length < 15; i++) {
    const rawPara = paragraphs[i];
    const idx = text.indexOf(rawPara, cursor);
    const start = idx >= 0 ? idx : cursor;
    const trimmed = rawPara.trim();
    if (trimmed.length >= 40) {
      citationAnchors.push({
        paragraph_index: i,
        char_start: start,
        char_end: start + rawPara.length,
        text: trimmed.slice(0, 280),
      });
    }
    cursor = start + rawPara.length;
  }

  return {
    version: 'fact-prep-v1',
    figures,
    dates,
    acronyms: Array.from(acrSet),
    citation_anchors: citationAnchors,
  };
}
