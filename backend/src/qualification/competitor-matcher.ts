/**
 * Correspondance des concurrents.
 *
 * Pur. Compare le nom, les alias et le hostname des URL du document (jamais le
 * chemin), conformément au plan P3.3 §5.3.
 */
import {
  canonicalizeUrl,
  compareStrings,
  findPhraseOffsets,
  foldDiacritics,
  snippetAt,
} from '../common/text-normalize';
import { CompetitorMatchProof, EffectiveCompetitor } from './qualification.types';
import { TextField } from './keyword-matcher';

export interface CompetitorMatchResult {
  proofs: CompetitorMatchProof[];
  matchedCompetitors: EffectiveCompetitor[];
  foundCompetitors: string[];
}

const MAX_OCCURRENCES = 5;

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  const canonical = canonicalizeUrl(url);
  if (!canonical) return null;
  try {
    return new URL(canonical).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function matchCompetitors(
  competitors: EffectiveCompetitor[],
  fields: TextField[],
  urls: Array<string | null>,
  accentInsensitive: boolean,
): CompetitorMatchResult {
  const proofs: CompetitorMatchProof[] = [];
  const matched: EffectiveCompetitor[] = [];
  const found = new Set<string>();
  const hosts = Array.from(
    new Set(urls.map((url) => hostOf(url)).filter((host): host is string => !!host)),
  );

  for (const competitor of competitors) {
    const terms = Array.from(
      new Set([competitor.normalizedName, ...competitor.aliases]),
    )
      .filter(Boolean)
      .map((term) => (accentInsensitive ? foldDiacritics(term) : term));
    let competitorMatched = false;

    for (const term of terms) {
      for (const field of fields) {
        if (!field.text) continue;
        const offsets = findPhraseOffsets(field.text, term, 'WORD', MAX_OCCURRENCES);
        if (offsets.length === 0) continue;
        competitorMatched = true;
        for (const offset of offsets) {
          proofs.push({
            name: competitor.name,
            normalized: competitor.normalizedName,
            field: field.field,
            offset,
            snippet: snippetAt(field.text, offset, term.length, 40),
            matchedTerm: term,
          });
        }
      }
    }

    // Hostname : pertinent seulement pour les noms assez spécifiques.
    const compactName = competitor.normalizedName.replace(/[^a-z0-9]/g, '');
    const websiteHost = hostOf(competitor.website);
    for (const host of hosts) {
      const hostMatchesWebsite = !!websiteHost && (host === websiteHost || host.endsWith(`.${websiteHost}`));
      const hostMatchesName = compactName.length >= 3 && host.replace(/[^a-z0-9]/g, '').includes(compactName);
      if (hostMatchesWebsite || hostMatchesName) {
        competitorMatched = true;
        proofs.push({
          name: competitor.name,
          normalized: competitor.normalizedName,
          field: 'host',
          offset: 0,
          snippet: host,
          matchedTerm: websiteHost ?? compactName,
        });
        break;
      }
    }

    if (!competitorMatched) continue;
    matched.push(competitor);
    found.add(competitor.name);
  }

  proofs.sort(
    (a, b) =>
      compareStrings(a.normalized, b.normalized) ||
      compareStrings(a.field, b.field) ||
      a.offset - b.offset,
  );

  return {
    proofs,
    matchedCompetitors: matched,
    foundCompetitors: Array.from(found).sort(compareStrings),
  };
}
