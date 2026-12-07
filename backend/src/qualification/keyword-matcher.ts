/**
 * Correspondance des mots-clés REQUIRED / CONTEXT / EXCLUDED.
 *
 * Pur : aucune I/O, aucun accès DB. Les textes reçus sont déjà normalisés
 * (et éventuellement foldés) par l'appelant.
 */
import {
  compareStrings,
  findPhraseOffsets,
  foldDiacritics,
  snippetAt,
} from '../common/text-normalize';
import {
  EffectiveKeyword,
  KeywordMatchProof,
} from './qualification.types';

export interface TextField {
  field: 'title' | 'content';
  text: string;
}

export interface KeywordMatchResult {
  proofs: KeywordMatchProof[];
  matchedKeywords: EffectiveKeyword[];
  incompatible: EffectiveKeyword[];
  foundRequired: string[];
  foundContext: string[];
  foundExcluded: string[];
}

const MAX_OCCURRENCES_PER_TERM = 5;
const MAX_PROOFS = 200;

export function matchKeywords(
  keywords: EffectiveKeyword[],
  fields: TextField[],
  documentLanguage: string,
  accentInsensitive: boolean,
): KeywordMatchResult {
  const proofs: KeywordMatchProof[] = [];
  const matched: EffectiveKeyword[] = [];
  const incompatible: EffectiveKeyword[] = [];
  const required = new Set<string>();
  const context = new Set<string>();
  const excluded = new Set<string>();

  for (const keyword of keywords) {
    const languageCompatible =
      keyword.language === 'und' || keyword.language === documentLanguage;
    if (!languageCompatible) {
      incompatible.push(keyword);
      continue;
    }

    const terms = Array.from(new Set([keyword.normalized, ...keyword.aliases]))
      .filter(Boolean)
      .map((term) => (accentInsensitive ? foldDiacritics(term) : term));
    let keywordMatched = false;

    for (const term of terms) {
      for (const field of fields) {
        if (!field.text) continue;
        const offsets = findPhraseOffsets(
          field.text,
          term,
          keyword.matchMode,
          MAX_OCCURRENCES_PER_TERM,
        );
        if (offsets.length === 0) continue;

        keywordMatched = true;
        for (const offset of offsets) {
          if (proofs.length >= MAX_PROOFS) break;
          proofs.push({
            phrase: keyword.phrase,
            normalized: term,
            group: keyword.group,
            mode: keyword.matchMode,
            field: field.field,
            offset,
            snippet: snippetAt(field.text, offset, term.length, 40),
            weight: keyword.weight,
          });
        }
      }
    }

    if (!keywordMatched) continue;
    matched.push(keyword);
    if (keyword.group === 'REQUIRED') required.add(keyword.phrase);
    else if (keyword.group === 'CONTEXT') context.add(keyword.phrase);
    else if (keyword.group === 'EXCLUDED') excluded.add(keyword.phrase);
  }

  proofs.sort(
    (a, b) =>
      compareStrings(a.group, b.group) ||
      compareStrings(a.normalized, b.normalized) ||
      compareStrings(a.field, b.field) ||
      a.offset - b.offset,
  );

  return {
    proofs,
    matchedKeywords: matched,
    incompatible,
    foundRequired: Array.from(required).sort(compareStrings),
    foundContext: Array.from(context).sort(compareStrings),
    foundExcluded: Array.from(excluded).sort(compareStrings),
  };
}
