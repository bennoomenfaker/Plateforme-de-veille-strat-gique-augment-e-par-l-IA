/**
 * Localisation d'une citation exacte dans un texte (T-5.10).
 *
 * Même règle que `findExactQuote` (T-5.9) : la citation doit être présente mot
 * pour mot, après une normalisation contrôlée (apostrophes typographiques,
 * espaces), et rester contiguë. La différence est qu'on retourne aussi les
 * **offsets** du fragment trouvé dans le texte d'origine : ils permettent de le
 * rattacher à un paragraphe sans jamais modifier le texte source.
 *
 * Les remplacements d'apostrophes et de guillemets sont 1→1, donc les indices
 * calculés sur le texte normalisé restent valides dans le texte d'origine.
 */

/** Normalisation utilisée pour la vérification finale de contiguïté. */
export function normalizeForQuoteMatch(value: string): string {
  return (value || '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export interface QuoteRange {
  /** Offset absolu du début du fragment dans le texte fourni. */
  start: number;
  /** Offset absolu de fin (exclu). */
  end: number;
  /** Fragment original (espaces conservés), sans espaces de bord. */
  found: string;
}

/**
 * Retrouve une citation exacte et ses offsets.
 * Retourne `null` si la citation est reformulée, traduite, inventée, trop
 * courte/longue ou non contiguë.
 */
export function findQuoteRange(
  content: string,
  quote: string,
): QuoteRange | null {
  const raw = (quote || '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .trim()
    .replace(/^["'«»\s]+|["'«»\s]+$/g, '');
  if (raw.length < 15 || raw.length > 600) return null;
  if (!content) return null;

  const tokens = raw
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (tokens.length < 3) return null;

  const normalizedContent = content
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"');
  const re = new RegExp(tokens.join('\\s+'), 'i');
  const match = re.exec(normalizedContent);
  if (!match) return null;

  // Les remplacements sont 1→1 : on renvoie le fragment **original** (mêmes
  // indices), pas la version normalisée, pour rester mot pour mot.
  const found = content.slice(match.index, match.index + match[0].length);
  if (
    !normalizeForQuoteMatch(normalizedContent).includes(
      normalizeForQuoteMatch(found),
    )
  ) {
    return null;
  }

  return {
    start: match.index,
    end: match.index + found.length,
    found: found.trim(),
  };
}
