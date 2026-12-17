import {
  DEFAULT_QCV_CONFIG,
  normalizeQcvConfig,
  toStoredQcvConfig,
  validateQcvConfigPatch,
} from './qcv-config';

describe('qcv-config — défauts et normalisation', () => {
  it('reproduit exactement le comportement historique par défaut', () => {
    expect(normalizeQcvConfig(null)).toEqual({
      minIndependent: 3,
      allowSingleOfficial: true,
      officialMinGrade: 'A',
      minRelevance: 0.5,
      minExploitable: 1,
      thresholds: { supported: 0.4, partiallySupported: 0.1, contradicted: -0.4 },
    });
  });

  it('lit indifféremment le format stocké snake_case et le format camelCase', () => {
    const cfg = normalizeQcvConfig({
      minIndependent: 2,
      allowSingleOfficial: false,
      officialMinGrade: 'B',
      minRelevance: 0.8,
      minExploitable: 2,
      thresholds: { supported: 0.6, partiallySupported: 0.2, contradicted: -0.3 },
    });
    expect(cfg).toEqual({
      minIndependent: 2,
      allowSingleOfficial: false,
      officialMinGrade: 'B',
      minRelevance: 0.8,
      minExploitable: 2,
      thresholds: { supported: 0.6, partiallySupported: 0.2, contradicted: -0.3 },
    });
  });

  it('normalise vers un stockage canonique snake_case', () => {
    expect(toStoredQcvConfig(DEFAULT_QCV_CONFIG)).toEqual({
      min_independent: 3,
      allow_single_official: true,
      official_min_grade: 'A',
      min_relevance: 0.5,
      min_exploitable: 1,
      thresholds: {
        supported: 0.4,
        partially_supported: 0.1,
        contradicted: -0.4,
      },
    });
  });

  it('retombe sur les défauts si la config stockée est invalide', () => {
    const cfg = normalizeQcvConfig({
      min_independent: -1,
      min_relevance: 2,
      min_exploitable: 0,
      official_min_grade: 'Z',
      thresholds: { supported: 0.1, partially_supported: 0.4, contradicted: 0 },
    });
    expect(cfg).toEqual(DEFAULT_QCV_CONFIG);
  });
});

describe('qcv-config — validation des patchs', () => {
  it('accepte un patch valide et fusionne avec la config courante', () => {
    const result = validateQcvConfigPatch(DEFAULT_QCV_CONFIG, {
      minIndependent: 2,
      minExploitable: 2,
      thresholds: { supported: 0.6 },
    });
    expect(result.valid).toBe(true);
    expect(result.config).toEqual({
      minIndependent: 2,
      allowSingleOfficial: true,
      officialMinGrade: 'A',
      minRelevance: 0.5,
      minExploitable: 2,
      thresholds: { supported: 0.6, partiallySupported: 0.1, contradicted: -0.4 },
    });
  });

  it('refuse un corps vide ou non objet', () => {
    expect(validateQcvConfigPatch(DEFAULT_QCV_CONFIG, {}).issues).toContain(
      'Aucun champ QCV à mettre à jour.',
    );
    expect(validateQcvConfigPatch(DEFAULT_QCV_CONFIG, []).valid).toBe(false);
  });

  it('refuse les champs inconnus (top-level et seuils)', () => {
    const result = validateQcvConfigPatch(DEFAULT_QCV_CONFIG, {
      unknown: 1,
      thresholds: { mystery: 0.2 },
    });
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('Champ QCV inconnu');
    expect(result.issues.join(' ')).toContain('Seuil QCV inconnu');
  });

  it.each([
    ['minIndependent', 0],
    ['minIndependent', 21],
    ['minIndependent', 2.5],
    ['minExploitable', 0],
    ['minExploitable', 101],
    ['minRelevance', 0],
    ['minRelevance', 1.1],
    ['allowSingleOfficial', 'oui'],
    ['officialMinGrade', 'C'],
  ])('refuse %s invalide (%p) avec un message explicite', (key, value) => {
    const result = validateQcvConfigPatch(DEFAULT_QCV_CONFIG, { [key]: value });
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain(key);
  });

  it('refuse des seuils hors bornes ou incohérents', () => {
    const outOfRange = validateQcvConfigPatch(DEFAULT_QCV_CONFIG, {
      thresholds: { supported: 1.2 },
    });
    expect(outOfRange.valid).toBe(false);
    expect(outOfRange.issues.join(' ')).toContain('thresholds.supported');

    const negativePartial = validateQcvConfigPatch(DEFAULT_QCV_CONFIG, {
      thresholds: { partiallySupported: -0.1 },
    });
    expect(negativePartial.valid).toBe(false);
    expect(negativePartial.issues.join(' ')).toContain(
      'thresholds.partiallySupported',
    );

    const positiveContradicted = validateQcvConfigPatch(DEFAULT_QCV_CONFIG, {
      thresholds: { contradicted: 0.1 },
    });
    expect(positiveContradicted.valid).toBe(false);
    expect(positiveContradicted.issues.join(' ')).toContain(
      'thresholds.contradicted',
    );

    const unordered = validateQcvConfigPatch(DEFAULT_QCV_CONFIG, {
      thresholds: { supported: 0.3, partiallySupported: 0.4 },
    });
    expect(unordered.valid).toBe(false);
    expect(unordered.issues.join(' ')).toContain('ordonnés');

    const equal = validateQcvConfigPatch(DEFAULT_QCV_CONFIG, {
      thresholds: { partiallySupported: 0.4 },
    });
    expect(equal.valid).toBe(false);
    expect(equal.issues.join(' ')).toContain('ordonnés');
  });
});
