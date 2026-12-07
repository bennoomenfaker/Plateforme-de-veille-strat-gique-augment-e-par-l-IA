/**
 * Correspondance géographique (périmètres `GEOGRAPHIC`).
 *
 * Pur. Les périmètres `SECTORAL` sont ignorés pour `geoDecision` : ils ne
 * participent pas à la couverture géographique (plan P3.3 §5.3, §7).
 *
 * `OUT_OF_SCOPE` nécessite de reconnaître un pays *autre* que les périmètres
 * configurés. Faute de référentiel géographique dans le schéma, une liste
 * volontairement courte de noms de pays (formes pleines, non ambiguës) sert
 * uniquement à distinguer « hors périmètre » de « aucune mention ». Les codes
 * ISO ambigus (`US`, `IT`, `DE`…) sont exclus de cette liste pour éviter les
 * faux positifs.
 */
import { compareStrings, findPhraseOffsets, foldDiacritics, normalizeForMatch, snippetAt } from '../common/text-normalize';
import {
  EffectivePerimeter,
  GeoDecisionName,
  PerimeterMatchProof,
} from './qualification.types';
import { TextField } from './keyword-matcher';

export interface GeoMatchResult {
  proofs: PerimeterMatchProof[];
  foundPerimeters: string[];
  geoDecision: GeoDecisionName;
  configured: boolean;
  outOfScopeTerm: string | null;
}

const MAX_OCCURRENCES = 5;

/** Formes pleines et non ambiguës, déjà normalisées (sans accents). */
const KNOWN_COUNTRY_TERMS: string[] = [
  'algerie',
  'arabie saoudite',
  'belgique',
  'canada',
  'cote d ivoire',
  'egypte',
  'emirats arabes unis',
  'espagne',
  'etats unis',
  'france',
  'grece',
  'italie',
  'libye',
  'luxembourg',
  'maroc',
  'mauritanie',
  'pays bas',
  'portugal',
  'qatar',
  'royaume uni',
  'senegal',
  'suisse',
  'tunisie',
  'turquie',
];

function fold(value: string, accentInsensitive: boolean): string {
  const base = normalizeForMatch(value);
  return accentInsensitive ? foldDiacritics(base) : base;
}

function candidatesFor(perimeter: EffectivePerimeter, accentInsensitive: boolean): string[] {
  const raw = [perimeter.normalizedValue, ...perimeter.aliases, perimeter.isoCode].filter(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  );
  return Array.from(new Set(raw.map((value) => fold(value, accentInsensitive)))).filter(Boolean);
}

export function matchGeography(
  perimeters: EffectivePerimeter[],
  fields: TextField[],
  accentInsensitive: boolean,
): GeoMatchResult {
  const geographic = perimeters.filter((perimeter) => perimeter.type === 'GEOGRAPHIC');
  const configured = geographic.length > 0;
  const proofs: PerimeterMatchProof[] = [];
  const found = new Set<string>();

  for (const perimeter of geographic) {
    const candidates = candidatesFor(perimeter, accentInsensitive);
    const displayName = perimeter.normalizedValue ?? perimeter.name ?? perimeter.value ?? '';
    let matched = false;

    for (const term of candidates) {
      for (const field of fields) {
        if (!field.text) continue;
        const offsets = findPhraseOffsets(field.text, term, 'WORD', MAX_OCCURRENCES);
        if (offsets.length === 0) continue;
        matched = true;
        for (const offset of offsets) {
          proofs.push({
            name: displayName,
            normalized: displayName,
            type: perimeter.type,
            field: field.field,
            offset,
            snippet: snippetAt(field.text, offset, term.length, 40),
            matchedTerm: term,
          });
        }
      }
    }

    if (matched) found.add(displayName);
  }

  proofs.sort(
    (a, b) =>
      compareStrings(a.normalized, b.normalized) ||
      compareStrings(a.field, b.field) ||
      a.offset - b.offset,
  );

  if (found.size > 0) {
    return {
      proofs,
      foundPerimeters: Array.from(found).sort(compareStrings),
      geoDecision: 'DIRECT',
      configured,
      outOfScopeTerm: null,
    };
  }

  if (!configured) {
    return {
      proofs: [],
      foundPerimeters: [],
      geoDecision: 'UNKNOWN',
      configured: false,
      outOfScopeTerm: null,
    };
  }

  let outOfScopeTerm: string | null = null;
  for (const country of KNOWN_COUNTRY_TERMS) {
    const term = accentInsensitive ? foldDiacritics(country) : country;
    for (const field of fields) {
      if (field.text && findPhraseOffsets(field.text, term, 'WORD', 1).length > 0) {
        outOfScopeTerm = term;
        break;
      }
    }
    if (outOfScopeTerm) break;
  }

  return {
    proofs: [],
    foundPerimeters: [],
    geoDecision: outOfScopeTerm ? 'OUT_OF_SCOPE' : 'UNKNOWN',
    configured: true,
    outOfScopeTerm,
  };
}
