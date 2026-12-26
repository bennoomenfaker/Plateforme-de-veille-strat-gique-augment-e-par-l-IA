export const QUALIFICATION_LABELS = ['KEEP', 'REVIEW', 'EXCLUDE'] as const;

export type QualificationLabel = (typeof QUALIFICATION_LABELS)[number];

export interface LabeledQualificationCase {
  item_id: string;
  reference: QualificationLabel;
  prediction: QualificationLabel;
}

export interface AnnotatedLabel {
  item_id: string;
  label: QualificationLabel;
}

export interface PerClassMetrics {
  label: QualificationLabel;
  support: number;
  predicted: number;
  true_positive: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface ClassificationMetrics {
  status: 'MEASURED' | 'NOT_MEASURED';
  sample_size: number;
  correct: number;
  accuracy: number | null;
  macro_f1: number | null;
  macro_f1_classes: number;
  confusion_matrix: Record<QualificationLabel, Record<QualificationLabel, number>>;
  per_class: PerClassMetrics[];
}

export interface AgreementMetrics {
  status: 'MEASURED' | 'NOT_MEASURED' | 'UNDEFINED_NO_VARIANCE';
  sample_size: number;
  observed_agreement: number | null;
  expected_agreement: number | null;
  cohens_kappa: number | null;
}

const labelSet = new Set<string>(QUALIFICATION_LABELS);

function assertLabel(label: string, field: string): asserts label is QualificationLabel {
  if (!labelSet.has(label)) {
    throw new Error(`${field} must be one of: ${QUALIFICATION_LABELS.join(', ')}.`);
  }
}

function emptyMatrix(): Record<QualificationLabel, Record<QualificationLabel, number>> {
  return {
    KEEP: { KEEP: 0, REVIEW: 0, EXCLUDE: 0 },
    REVIEW: { KEEP: 0, REVIEW: 0, EXCLUDE: 0 },
    EXCLUDE: { KEEP: 0, REVIEW: 0, EXCLUDE: 0 },
  };
}

/**
 * Compare predictions with independent human reference labels.
 * Empty input deliberately returns null rates instead of fabricated zero scores.
 */
export function evaluateClassification(
  cases: readonly LabeledQualificationCase[],
): ClassificationMetrics {
  const seen = new Set<string>();
  const confusion = emptyMatrix();

  for (const row of cases) {
    if (!row.item_id?.trim()) throw new Error('item_id is required.');
    if (seen.has(row.item_id)) throw new Error(`Duplicate item_id: ${row.item_id}.`);
    seen.add(row.item_id);
    assertLabel(row.reference, 'reference');
    assertLabel(row.prediction, 'prediction');
    confusion[row.reference][row.prediction] += 1;
  }

  if (cases.length === 0) {
    return {
      status: 'NOT_MEASURED',
      sample_size: 0,
      correct: 0,
      accuracy: null,
      macro_f1: null,
      macro_f1_classes: 0,
      confusion_matrix: confusion,
      per_class: QUALIFICATION_LABELS.map((label) => ({
        label,
        support: 0,
        predicted: 0,
        true_positive: 0,
        precision: null,
        recall: null,
        f1: null,
      })),
    };
  }

  const perClass = QUALIFICATION_LABELS.map((label): PerClassMetrics => {
    const support = QUALIFICATION_LABELS.reduce(
      (sum, prediction) => sum + confusion[label][prediction],
      0,
    );
    const predicted = QUALIFICATION_LABELS.reduce(
      (sum, reference) => sum + confusion[reference][label],
      0,
    );
    const truePositive = confusion[label][label];
    const precision = predicted === 0 ? null : truePositive / predicted;
    const recall = support === 0 ? null : truePositive / support;
    const f1Denominator = predicted + support;
    const f1 = f1Denominator === 0 ? null : (2 * truePositive) / f1Denominator;

    return {
      label,
      support,
      predicted,
      true_positive: truePositive,
      precision,
      recall,
      f1,
    };
  });

  const correct = perClass.reduce((sum, row) => sum + row.true_positive, 0);
  const supportedF1 = perClass
    .filter((row) => row.support > 0 && row.f1 !== null)
    .map((row) => row.f1 as number);

  return {
    status: 'MEASURED',
    sample_size: cases.length,
    correct,
    accuracy: correct / cases.length,
    macro_f1:
      supportedF1.length === 0
        ? null
        : supportedF1.reduce((sum, value) => sum + value, 0) / supportedF1.length,
    macro_f1_classes: supportedF1.length,
    confusion_matrix: confusion,
    per_class: perClass,
  };
}

/** Cohen's kappa for two independent annotators on the same item IDs. */
export function calculateCohensKappa(
  annotatorA: readonly AnnotatedLabel[],
  annotatorB: readonly AnnotatedLabel[],
): AgreementMetrics {
  if (annotatorA.length !== annotatorB.length) {
    throw new Error('Annotators must label the same number of items.');
  }

  const labelsA = new Map<string, QualificationLabel>();
  const labelsB = new Map<string, QualificationLabel>();
  for (const row of annotatorA) {
    if (!row.item_id?.trim()) throw new Error('item_id is required.');
    if (labelsA.has(row.item_id)) throw new Error(`Duplicate item_id for annotator A: ${row.item_id}.`);
    assertLabel(row.label, 'annotatorA.label');
    labelsA.set(row.item_id, row.label);
  }
  for (const row of annotatorB) {
    if (!row.item_id?.trim()) throw new Error('item_id is required.');
    if (labelsB.has(row.item_id)) throw new Error(`Duplicate item_id for annotator B: ${row.item_id}.`);
    assertLabel(row.label, 'annotatorB.label');
    labelsB.set(row.item_id, row.label);
  }
  for (const itemId of labelsA.keys()) {
    if (!labelsB.has(itemId)) throw new Error(`Missing paired annotation for item_id: ${itemId}.`);
  }

  const sampleSize = labelsA.size;
  if (sampleSize === 0) {
    return {
      status: 'NOT_MEASURED',
      sample_size: 0,
      observed_agreement: null,
      expected_agreement: null,
      cohens_kappa: null,
    };
  }

  let agreements = 0;
  const countsA = new Map<QualificationLabel, number>();
  const countsB = new Map<QualificationLabel, number>();
  for (const label of QUALIFICATION_LABELS) {
    countsA.set(label, 0);
    countsB.set(label, 0);
  }
  for (const [itemId, labelA] of labelsA) {
    const labelB = labelsB.get(itemId) as QualificationLabel;
    if (labelA === labelB) agreements += 1;
    countsA.set(labelA, (countsA.get(labelA) ?? 0) + 1);
    countsB.set(labelB, (countsB.get(labelB) ?? 0) + 1);
  }

  const observed = agreements / sampleSize;
  const expected = QUALIFICATION_LABELS.reduce(
    (sum, label) =>
      sum +
      ((countsA.get(label) ?? 0) / sampleSize) *
        ((countsB.get(label) ?? 0) / sampleSize),
    0,
  );
  if (expected === 1) {
    return {
      status: 'UNDEFINED_NO_VARIANCE',
      sample_size: sampleSize,
      observed_agreement: observed,
      expected_agreement: expected,
      cohens_kappa: null,
    };
  }

  return {
    status: 'MEASURED',
    sample_size: sampleSize,
    observed_agreement: observed,
    expected_agreement: expected,
    cohens_kappa: (observed - expected) / (1 - expected),
  };
}
