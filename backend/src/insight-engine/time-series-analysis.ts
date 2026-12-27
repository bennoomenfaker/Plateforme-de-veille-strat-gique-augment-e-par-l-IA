/**
 * Diagnostics statistiques des snapshots de tendance.
 *
 * Mann–Kendall/Sen suppose des observations temporellement indépendantes et
 * une tendance monotone. Les séries autocorrélées/saisonnières ne sont pas
 * corrigées ici : l'API expose explicitement cette limite.
 */
export interface TimeSeriesPoint {
  date: Date | string;
  value: number;
}

export type TrendDirection = 'UP' | 'DOWN' | 'NO_MONOTONIC_TREND' | 'INSUFFICIENT_HISTORY';

export interface MannKendallResult {
  direction: TrendDirection;
  observations: number;
  statisticS: number | null;
  kendallTauB: number | null;
  z: number | null;
  pValue: number | null;
  senSlopePerDay: number | null;
  senSlopeCi95PerDay: [number, number] | null;
  alpha: 0.05;
  minimumObservations: 8;
  assumptions: string[];
}

export interface CusumOptions {
  /** Number of earliest observations used as the in-control reference baseline. */
  baselineObservations?: number;
  /** Allowance k in standard deviations; conventional rule-of-thumb starting point. */
  allowanceSigma?: number;
  /** Decision interval h in standard deviations; requires domain calibration. */
  thresholdSigma?: number;
}

export interface CusumAlarm {
  index: number;
  date: string;
  direction: 'UP' | 'DOWN';
  positiveCusumSigma: number;
  negativeCusumSigma: number;
}

export interface CusumResult {
  status: 'AVAILABLE' | 'INSUFFICIENT_HISTORY' | 'ZERO_BASELINE_VARIANCE';
  observations: number;
  baselineObservations: number;
  baselineMean: number | null;
  baselineStandardDeviation: number | null;
  allowanceSigma: number;
  thresholdSigma: number;
  alarms: CusumAlarm[];
  calibration: 'UNVALIDATED_DEFAULTS';
  interpretation: string;
}

const MIN_TREND_OBSERVATIONS = 8;
const DEFAULT_BASELINE_OBSERVATIONS = 8;
const DEFAULT_CUSUM_ALLOWANCE = 0.5;
const DEFAULT_CUSUM_THRESHOLD = 5;
const Z_975 = 1.959963984540054;

/** Mann–Kendall S, tie-adjusted variance, normal-approximation p and Sen CI. */
export function analyzeMonotonicTrend(input: TimeSeriesPoint[]): MannKendallResult {
  const points = normalizePoints(input);
  const n = points.length;
  const assumptions = [
    'Observations are assumed independent; serial autocorrelation is not corrected.',
    'Mann–Kendall tests a monotonic trend; cyclic/seasonal behavior is not modeled.',
    'Normal approximation is used for the tie-adjusted S statistic.',
    'Sen slope and its approximate 95% interval use all pairwise slopes; the interval is not bootstrap-calibrated.',
  ];
  if (n < MIN_TREND_OBSERVATIONS) {
    return {
      direction: 'INSUFFICIENT_HISTORY', observations: n, statisticS: null,
      kendallTauB: null, z: null, pValue: null, senSlopePerDay: null,
      senSlopeCi95PerDay: null, alpha: 0.05, minimumObservations: MIN_TREND_OBSERVATIONS,
      assumptions,
    };
  }

  let s = 0;
  const slopes: number[] = [];
  const valueCounts = new Map<number, number>();
  for (const point of points) valueCounts.set(point.value, (valueCounts.get(point.value) ?? 0) + 1);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const delta = points[j].value - points[i].value;
      if (delta > 0) s++;
      else if (delta < 0) s--;
      const elapsedDays = (points[j].time.getTime() - points[i].time.getTime()) / 86_400_000;
      if (elapsedDays > 0) slopes.push(delta / elapsedDays);
    }
  }

  const tieCorrection = [...valueCounts.values()].reduce(
    (sum, t) => sum + t * (t - 1) * (2 * t + 5), 0,
  );
  const varianceS = (n * (n - 1) * (2 * n + 5) - tieCorrection) / 18;
  const z = varianceS <= 0 ? 0 : s > 0 ? (s - 1) / Math.sqrt(varianceS) : s < 0 ? (s + 1) / Math.sqrt(varianceS) : 0;
  const pValue = Math.min(1, 2 * (1 - normalCdf(Math.abs(z))));
  const pairCount = (n * (n - 1)) / 2;
  const tiedPairs = [...valueCounts.values()].reduce((sum, t) => sum + (t * (t - 1)) / 2, 0);
  const tauDenominator = Math.sqrt(pairCount * (pairCount - tiedPairs));
  const kendallTauB = tauDenominator > 0 ? s / tauDenominator : 0;
  const sortedSlopes = slopes.sort((a, b) => a - b);
  const senSlopePerDay = median(sortedSlopes);
  const ciRadius = Z_975 * Math.sqrt(Math.max(0, varianceS));
  const lowerRank0 = Math.max(0, Math.min(sortedSlopes.length - 1, Math.ceil((pairCount - ciRadius) / 2) - 1));
  const upperRank0 = Math.max(0, Math.min(sortedSlopes.length - 1, Math.floor((pairCount + ciRadius) / 2)));
  const senSlopeCi95PerDay: [number, number] = [sortedSlopes[lowerRank0], sortedSlopes[upperRank0]];
  const direction: TrendDirection = pValue < 0.05
    ? s > 0 ? 'UP' : s < 0 ? 'DOWN' : 'NO_MONOTONIC_TREND'
    : 'NO_MONOTONIC_TREND';

  return {
    direction, observations: n, statisticS: s, kendallTauB, z, pValue,
    senSlopePerDay, senSlopeCi95PerDay, alpha: 0.05,
    minimumObservations: MIN_TREND_OBSERVATIONS, assumptions,
  };
}

/**
 * Two-sided tabular CUSUM on standardized values. The first baselineObservations
 * define the reference mean/SD; subsequent values are monitored. It returns
 * candidate change points only, never strategic threat/opportunity labels.
 */
export function detectCusumChanges(input: TimeSeriesPoint[], options: CusumOptions = {}): CusumResult {
  const points = normalizePoints(input);
  const baselineObservations = Math.max(2, Math.floor(options.baselineObservations ?? DEFAULT_BASELINE_OBSERVATIONS));
  const allowanceSigma = options.allowanceSigma ?? DEFAULT_CUSUM_ALLOWANCE;
  const thresholdSigma = options.thresholdSigma ?? DEFAULT_CUSUM_THRESHOLD;
  if (!(allowanceSigma >= 0) || !(thresholdSigma > 0)) {
    throw new Error('CUSUM allowanceSigma must be >= 0 and thresholdSigma must be > 0.');
  }
  const empty = (status: CusumResult['status'], mean: number | null = null, sd: number | null = null): CusumResult => ({
    status, observations: points.length, baselineObservations,
    baselineMean: mean, baselineStandardDeviation: sd,
    allowanceSigma, thresholdSigma, alarms: [], calibration: 'UNVALIDATED_DEFAULTS',
    interpretation: status === 'INSUFFICIENT_HISTORY'
      ? 'Not evaluated: a baseline and at least one subsequent observation are required.'
      : status === 'ZERO_BASELINE_VARIANCE'
        ? 'Not evaluated: baseline standard deviation is zero; standardized CUSUM is undefined.'
        : 'Candidate statistical shift only. Baseline, k and h are not empirically calibrated; interpret and verify before action.',
  });
  if (points.length <= baselineObservations) return empty('INSUFFICIENT_HISTORY');

  const baseline = points.slice(0, baselineObservations).map((p) => p.value);
  const baselineMean = baseline.reduce((sum, v) => sum + v, 0) / baseline.length;
  const variance = baseline.reduce((sum, v) => sum + (v - baselineMean) ** 2, 0) / (baseline.length - 1);
  const baselineStandardDeviation = Math.sqrt(variance);
  if (!(baselineStandardDeviation > 0)) return empty('ZERO_BASELINE_VARIANCE', baselineMean, baselineStandardDeviation);

  let positive = 0;
  let negative = 0;
  const alarms: CusumAlarm[] = [];
  for (let i = baselineObservations; i < points.length; i++) {
    const standardized = (points[i].value - baselineMean) / baselineStandardDeviation;
    positive = Math.max(0, positive + standardized - allowanceSigma);
    negative = Math.max(0, negative - standardized - allowanceSigma);
    if (positive > thresholdSigma || negative > thresholdSigma) {
      alarms.push({
        index: i,
        date: points[i].time.toISOString(),
        direction: positive > thresholdSigma ? 'UP' : 'DOWN',
        positiveCusumSigma: positive,
        negativeCusumSigma: negative,
      });
      positive = 0;
      negative = 0;
    }
  }
  return {
    status: 'AVAILABLE', observations: points.length, baselineObservations,
    baselineMean, baselineStandardDeviation, allowanceSigma, thresholdSigma,
    alarms, calibration: 'UNVALIDATED_DEFAULTS',
    interpretation: 'Candidate statistical shift only. Baseline, k and h are not empirically calibrated; interpret and verify before action.',
  };
}

function normalizePoints(input: TimeSeriesPoint[]): Array<{ time: Date; value: number }> {
  const byTime = new Map<number, number>();
  for (const point of input) {
    const time = new Date(point.date).getTime();
    if (Number.isFinite(time) && Number.isFinite(point.value)) byTime.set(time, point.value);
  }
  return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time: new Date(time), value }));
}

function median(values: number[]): number {
  const middle = Math.floor(values.length / 2);
  return values.length % 2
    ? values[middle]
    : (values[middle - 1] + values[middle]) / 2;
}

/** Abramowitz–Stegun 7.1.26 approximation; absolute error < 8e-8. */
function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}
