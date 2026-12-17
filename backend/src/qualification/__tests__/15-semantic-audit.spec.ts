/**
 * Audit de la qualification : correspondance lexicale contre pertinence.
 *
 * Ces tests décrivent le comportement **actuel** du moteur déterministe
 * (`qualifyDocument`). Ils montrent ce que les mots-clés savent faire et ce
 * qu'ils ne savent pas faire.
 *
 * - Aucun appel LLM n'est fait ici : aucune preuve sémantique n'est fabriquée.
 * - Le seul mécanisme de synonymie disponible aujourd'hui est la liste
 *   `aliases` saisie à la main (cas 2b).
 * - Un cas douteux reste en `REVIEW`. Un faux positif lexical est possible
 *   (cas 4) : le moteur ne peut pas savoir que « acquisition de compétences »
 *   n'est pas une « acquisition d'entreprise ».
 */
import { qualifyDocument } from '../qualification.engine';
import {
  buildConfig,
  document,
  keyword,
  perimeter,
  reasonCodes,
} from './test-fixtures';

const TUNISIE = perimeter({
  name: 'Tunisie',
  aliases: ['TN', 'Tunisia'],
  iso_code: 'TN',
});

function baseConfig(extraKeywords: ReturnType<typeof keyword>[] = []) {
  return buildConfig({
    keywords: [
      keyword({ phrase: 'acquisition', group: 'REQUIRED' }),
      keyword({ phrase: 'tourisme', group: 'CONTEXT' }),
      ...extraKeywords,
    ],
    perimeters: [TUNISIE],
  });
}

describe('15. Audit sémantique — mots-clés littéraux', () => {
  it('cas 1 — mots-clés exacts : acquisition + Tunisie → KEEP', () => {
    const result = qualifyDocument({
      projectId: 'p-sem',
      config: baseConfig(),
      document: document({
        title: 'Un groupe annonce une acquisition en Tunisie',
        contentClean:
          'Le groupe hôtelier confirme une acquisition dans le tourisme tunisien.',
      }),
    });

    expect(result.decision).toBe('KEEP');
    expect(result.foundRequired).toEqual(['acquisition']);
    expect(result.geoDecision).toBe('DIRECT');
    expect(reasonCodes(result)).toContain('REQUIRED_SATISFIED');
  });

  it('cas 2a — synonyme « OPA » sans alias : REVIEW, REQUIRED_MISSING', () => {
    const result = qualifyDocument({
      projectId: 'p-sem',
      config: baseConfig(),
      document: document({
        title: 'Une OPA secoue le tourisme en Tunisie',
        contentClean:
          'La banque d’affaires lance une offre publique d’achat sur un opérateur touristique tunisien.',
      }),
    });

    // Le sens est présent, le mot-clé exact est absent : le moteur ne le voit pas.
    expect(result.decision).toBe('REVIEW');
    expect(result.foundRequired).toEqual([]);
    expect(reasonCodes(result)).toContain('REQUIRED_MISSING');
  });

  it('cas 2b — synonyme « OPA » ajouté en alias manuel : KEEP', () => {
    const config = baseConfig([
      keyword({ phrase: 'acquisition', group: 'REQUIRED', aliases: ['opa'] }),
    ]);

    const result = qualifyDocument({
      projectId: 'p-sem',
      config,
      document: document({
        title: 'Une OPA secoue le tourisme en Tunisie',
        contentClean:
          'La banque d’affaires lance une offre publique d’achat sur un opérateur touristique tunisien.',
      }),
    });

    // Le synonyme n'est reconnu que parce qu'il a été déclaré à la main.
    expect(result.decision).toBe('KEEP');
    expect(result.foundRequired).toEqual(['acquisition']);
    expect(result.matches.keywords.some((item) => item.normalized === 'opa')).toBe(true);
  });

  it('cas 3 — même idée sans aucun mot-clé (« prise de contrôle ») : REVIEW', () => {
    const result = qualifyDocument({
      projectId: 'p-sem',
      config: baseConfig(),
      document: document({
        title: 'Prise de contrôle dans l’hôtellerie en Tunisie',
        contentClean:
          'Un fonds d’investissement rachète la majorité d’un groupe d’hébergement tunisien.',
      }),
    });

    expect(result.decision).toBe('REVIEW');
    expect(result.foundRequired).toEqual([]);
    expect(result.foundContext).toEqual([]);
    expect(reasonCodes(result)).toContain('REQUIRED_MISSING');
  });

  it('cas 4 — lexicalement proche mais hors sujet : KEEP (faux positif)', () => {
    const result = qualifyDocument({
      projectId: 'p-sem',
      config: baseConfig(),
      document: document({
        title: 'Acquisition de compétences dans le tourisme en Tunisie',
        contentClean:
          'Un programme de formation aide les jeunes à l’acquisition de compétences pour travailler dans le tourisme.',
      }),
    });

    // Preuve du défaut de la correspondance littérale : le mot est là,
    // le sens attendu (une entreprise en rachète une autre) ne l'est pas.
    expect(result.decision).toBe('KEEP');
    expect(result.foundRequired).toEqual(['acquisition']);
    expect(result.geoDecision).toBe('DIRECT');
  });

  it('cas 5 — ambigu (mot requis + mot exclu) : REVIEW, conflit signalé', () => {
    const config = baseConfig([
      keyword({ phrase: 'rumeur', group: 'EXCLUDED' }),
    ]);

    const result = qualifyDocument({
      projectId: 'p-sem',
      config,
      document: document({
        title: 'Rumeur d’acquisition dans le tourisme en Tunisie',
        contentClean:
          'Des sources non confirmées évoquent une acquisition, démentie par le groupe.',
      }),
    });

    // Cas incertain : le moteur ne tranche pas et le laisse à l'humain.
    expect(result.decision).toBe('REVIEW');
    expect(result.foundRequired).toEqual(['acquisition']);
    expect(result.foundExcluded).toEqual(['rumeur']);
    expect(reasonCodes(result)).toContain('CONFLICT_REQUIRED_EXCLUDED');
  });

  it('cas 6 — texte arabe, mots-clés français : REVIEW, aucun signal', () => {
    const config = buildConfig({
      keywords: [
        keyword({ phrase: 'acquisition', group: 'REQUIRED', language: 'fr' }),
      ],
      perimeters: [TUNISIE],
    });

    const result = qualifyDocument({
      projectId: 'p-sem',
      config,
      document: document({
        language: 'ar',
        title: 'استحواذ في قطاع السياحة بتونس',
        contentClean:
          'أعلنت مجموعة فندقية عن عملية استحواذ في تونس.',
      }),
    });

    // Le mot-clé français est ignoré (langue incompatible) et le nom
    // géographique « Tunisie » n'est pas reconnu dans « تونس ».
    expect(result.decision).toBe('REVIEW');
    expect(result.foundRequired).toEqual([]);
    expect(reasonCodes(result)).toContain('LANGUAGE_MISMATCH');
    expect(reasonCodes(result)).toContain('REQUIRED_MISSING');
    expect(reasonCodes(result)).toContain('GEO_UNKNOWN');
  });
});
