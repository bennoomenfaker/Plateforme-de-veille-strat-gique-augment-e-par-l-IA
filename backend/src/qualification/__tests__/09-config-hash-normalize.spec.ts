import { normalizeForMatch } from '../../common/text-normalize';
import { computeConfigHash } from '../qualification-config';
import { qualifyDocument } from '../qualification.engine';
import {
  buildConfig,
  competitor,
  document,
  keyword,
  perimeter,
  reasonCodes,
} from './test-fixtures';

function referenceNormalizeForMatch(value: string | null | undefined): string {
  return (value || '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

describe('9. config_hash canonique et parité de normalisation', () => {
  it('(a) deux configurations sémantiquement identiques donnent le même hash', () => {
    const baseKeywords = [
      keyword({ id: 'kw-1', phrase: 'Acquisition', group: 'REQUIRED', aliases: ['M&A', 'rachat'] }),
      keyword({ id: 'kw-2', phrase: 'tourisme', group: 'CONTEXT' }),
    ];
    const basePerimeters = [
      perimeter({ id: 'per-1', name: 'Tunisie', aliases: ['TN', 'Tunisia'] }),
    ];
    const baseCompetitors = [
      competitor({ id: 'cmp-1', name: 'Booking.com', aliases: ['Booking'] }),
    ];

    const first = buildConfig({
      project: {
        qualification_config: {
          auto_exclude: false,
          weights: { keyword: 0.5, geo: 0.2, competitor: 0.3 },
          thresholds: { diagnostic_relevance: 0.35 },
        },
        qualification_config_version: 1,
      },
      keywords: baseKeywords,
      perimeters: basePerimeters,
      competitors: baseCompetitors,
    });

    const second = buildConfig({
      project: {
        qualification_config: {
          thresholds: { diagnostic_relevance: 0.35 },
          weights: { competitor: 0.3, geo: 0.2, keyword: 0.5 },
          auto_exclude: false,
        },
        qualification_config_version: 1,
      },
      // Ordre inversé, alias inversés, casse différente.
      keywords: [
        keyword({ id: 'kw-b', phrase: 'TOURISME', group: 'CONTEXT' }),
        keyword({ id: 'kw-a', phrase: 'acquisition', group: 'REQUIRED', aliases: ['rachat', 'M&A'] }),
      ],
      perimeters: [
        perimeter({ id: 'per-b', name: 'Tunisie', aliases: ['Tunisia', 'TN'] }),
      ],
      competitors: [
        competitor({ id: 'cmp-b', name: 'Booking.com', aliases: ['Booking'] }),
      ],
    });

    expect(computeConfigHash(second)).toBe(computeConfigHash(first));
  });

  it('(b) un changement sémantique change le hash', () => {
    const base = buildConfig({
      keywords: [keyword({ phrase: 'acquisition', group: 'REQUIRED', weight: 1 })],
    });
    const weightChanged = buildConfig({
      keywords: [keyword({ phrase: 'acquisition', group: 'REQUIRED', weight: 2 })],
    });
    const thresholdChanged = buildConfig({
      project: {
        qualification_config: { thresholds: { diagnostic_relevance: 0.5 } },
        qualification_config_version: 1,
      },
      keywords: [keyword({ phrase: 'acquisition', group: 'REQUIRED', weight: 1 })],
    });
    const aliasChanged = buildConfig({
      keywords: [keyword({ phrase: 'acquisition', group: 'REQUIRED', aliases: ['rachat'] })],
    });

    const baseHash = computeConfigHash(base);
    expect(computeConfigHash(weightChanged)).not.toBe(baseHash);
    expect(computeConfigHash(thresholdChanged)).not.toBe(baseHash);
    expect(computeConfigHash(aliasChanged)).not.toBe(baseHash);
  });

  it('(e) le référentiel géographique configuré entre dans le hash (T-5.12)', () => {
    const withGeo = (terms: string[]) =>
      buildConfig({
        project: {
          qualification_config: { geo_reference_terms: terms },
          qualification_config_version: 1,
        },
      });

    const japan = computeConfigHash(withGeo(['Japon']));
    const china = computeConfigHash(withGeo(['Chine']));
    // Casse et accents ne changent pas le hash canonique.
    const japanLower = computeConfigHash(withGeo(['japon']));

    expect(china).not.toBe(japan);
    expect(japanLower).toBe(japan);
  });

  it('(c) parité exacte avec la normalisation de référence', () => {
    const corpus = [
      '  Hôtellerie   & Tourisme  ',
      'L’Algérie et la “Tunisie”',
      'A.B  C++   D',
      '',
      null,
      'ÉTÉ 2026',
      'multiple\t\nespaces',
    ];

    for (const value of corpus) {
      expect(normalizeForMatch(value)).toBe(referenceNormalizeForMatch(value));
    }
  });

  it('(d) le folding des accents ne modifie pas la valeur persistée', () => {
    const config = buildConfig({
      keywords: [keyword({ phrase: 'hôtellerie', group: 'CONTEXT' })],
    });
    const result = qualifyDocument({
      projectId: 'p-accent',
      config,
      document: document({
        title: 'Le marché de l’hotellerie',
        contentClean: 'Le secteur de l’hotellerie progresse.',
      }),
    });

    // Valeur stockée inchangée (accents conservés)…
    expect(config.keywords[0].normalized).toBe('hôtellerie');
    // …mais la comparaison tolère l'absence d'accent.
    expect(result.foundContext).toEqual(['hôtellerie']);
    expect(reasonCodes(result)).toContain('CONTEXT_ONLY');
  });
});
