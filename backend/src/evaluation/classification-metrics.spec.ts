import {
  calculateCohensKappa,
  evaluateClassification,
} from './classification-metrics';

describe('classification metrics', () => {
  // Fixtures synthétiques réservées aux tests de calcul, jamais à un benchmark produit.
  it('expose les supports et dénominateurs de chaque classe', () => {
    const report = evaluateClassification([
      { item_id: 'synthetic-1', reference: 'KEEP', prediction: 'KEEP' },
      { item_id: 'synthetic-2', reference: 'KEEP', prediction: 'REVIEW' },
      { item_id: 'synthetic-3', reference: 'REVIEW', prediction: 'REVIEW' },
      { item_id: 'synthetic-4', reference: 'EXCLUDE', prediction: 'KEEP' },
    ]);

    expect(report.status).toBe('MEASURED');
    expect(report.sample_size).toBe(4);
    expect(report.correct).toBe(2);
    expect(report.accuracy).toBe(0.5);
    expect(report.confusion_matrix.KEEP).toEqual({ KEEP: 1, REVIEW: 1, EXCLUDE: 0 });
    expect(report.per_class).toEqual([
      {
        label: 'KEEP',
        support: 2,
        predicted: 2,
        true_positive: 1,
        precision: 0.5,
        recall: 0.5,
        f1: 0.5,
      },
      {
        label: 'REVIEW',
        support: 1,
        predicted: 2,
        true_positive: 1,
        precision: 0.5,
        recall: 1,
        f1: 2 / 3,
      },
      {
        label: 'EXCLUDE',
        support: 1,
        predicted: 0,
        true_positive: 0,
        precision: null,
        recall: 0,
        f1: 0,
      },
    ]);
  });

  it('ne calcule aucun taux si aucune annotation de référence n’est fournie', () => {
    const report = evaluateClassification([]);

    expect(report.status).toBe('NOT_MEASURED');
    expect(report.sample_size).toBe(0);
    expect(report.accuracy).toBeNull();
    expect(report.macro_f1).toBeNull();
    expect(report.per_class.every((row) => row.precision === null && row.recall === null && row.f1 === null)).toBe(true);
  });

  it('refuse les doublons et les labels hors protocole', () => {
    expect(() =>
      evaluateClassification([
        { item_id: 'same', reference: 'KEEP', prediction: 'KEEP' },
        { item_id: 'same', reference: 'KEEP', prediction: 'KEEP' },
      ]),
    ).toThrow(/Duplicate item_id/);

    expect(() =>
      evaluateClassification([
        { item_id: 'synthetic-invalid', reference: 'UNKNOWN' as any, prediction: 'KEEP' },
      ]),
    ).toThrow(/reference must be one of/);
  });

  it('calcule kappa de Cohen sur les seules paires d’annotations', () => {
    const result = calculateCohensKappa(
      [
        { item_id: 'a', label: 'KEEP' },
        { item_id: 'b', label: 'KEEP' },
        { item_id: 'c', label: 'EXCLUDE' },
        { item_id: 'd', label: 'EXCLUDE' },
      ],
      [
        { item_id: 'a', label: 'KEEP' },
        { item_id: 'b', label: 'REVIEW' },
        { item_id: 'c', label: 'EXCLUDE' },
        { item_id: 'd', label: 'REVIEW' },
      ],
    );

    expect(result.status).toBe('MEASURED');
    expect(result.sample_size).toBe(4);
    expect(result.observed_agreement).toBe(0.5);
    expect(result.expected_agreement).toBe(0.25);
    expect(result.cohens_kappa).toBeCloseTo(1 / 3);
  });

  it('signale un kappa indéfini en absence de variance inter-annotateurs', () => {
    const labels = [
      { item_id: 'a', label: 'KEEP' as const },
      { item_id: 'b', label: 'KEEP' as const },
    ];
    const result = calculateCohensKappa(labels, labels);

    expect(result.status).toBe('UNDEFINED_NO_VARIANCE');
    expect(result.cohens_kappa).toBeNull();
  });

  it('refuse des corpus annotés non appariés', () => {
    expect(() =>
      calculateCohensKappa(
        [{ item_id: 'a', label: 'KEEP' }],
        [{ item_id: 'b', label: 'KEEP' }],
      ),
    ).toThrow(/Missing paired annotation/);
  });
});
