/**
 * Vérification des citations — logique pure, sans I/O.
 *
 * Règle : une citation n'est valide que si elle est réellement présente dans le
 * contenu du document, mot pour mot, après une normalisation contrôlée
 * (apostrophes et espaces uniquement). Toute reformulation, traduction ou
 * invention est rejetée.
 *
 * T-5.10 : la recherche et les offsets sont partagés avec
 * `common/quote-range.ts` afin de rattacher la citation à un paragraphe sans
 * dupliquer la règle de vérification.
 */
import { findQuoteRange } from '../common/quote-range';

export { normalizeForQuoteMatch } from '../common/quote-range';

/**
 * Retrouve la citation exacte dans le texte source.
 * Retourne le fragment original (espaces conservés) ou `null` si la citation
 * a été reformulée, traduite ou inventée. C'est le garde-fou anti-hallucination.
 */
export function findExactQuote(content: string, quote: string): string | null {
  return findQuoteRange(content, quote)?.found ?? null;
}
