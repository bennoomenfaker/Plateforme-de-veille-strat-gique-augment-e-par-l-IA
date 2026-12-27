import { analyzeMonotonicTrend, detectCusumChanges, TimeSeriesPoint } from './time-series-analysis';

const daily = (values: number[]): TimeSeriesPoint[] =>
  values.map((value, i) => ({ date: new Date(Date.UTC(2025, 0, i + 1)), value }));

describe('time-series analysis — controlled synthetic series', () => {
  it('identifies a clear monotonic increase and reports Sen slope with an interval', () => {
    const result = analyzeMonotonicTrend(daily([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    expect(result.direction).toBe('UP');
    expect(result.statisticS).toBe(45);
    expect(result.kendallTauB).toBe(1);
    expect(result.pValue).toBeLessThan(0.01);
    expect(result.senSlopePerDay).toBeCloseTo(1, 8);
    expect(result.senSlopeCi95PerDay?.[0]).toBeLessThanOrEqual(1);
    expect(result.senSlopeCi95PerDay?.[1]).toBeGreaterThanOrEqual(1);
  });

  it('identifies a clear monotonic decrease', () => {
    const result = analyzeMonotonicTrend(daily([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]));
    expect(result.direction).toBe('DOWN');
    expect(result.senSlopePerDay).toBeCloseTo(-1, 8);
  });

  it('does not call a one-off pulse a statistically significant monotonic trend', () => {
    const result = analyzeMonotonicTrend(daily([1, 1, 1, 9, 1, 1, 1, 1, 1, 1]));
    expect(result.direction).toBe('NO_MONOTONIC_TREND');
  });

  it('handles tied frequencies without manufacturing an increasing trend', () => {
    const result = analyzeMonotonicTrend(daily([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]));
    expect(result.direction).toBe('UP');
    expect(result.kendallTauB).toBeGreaterThan(0.9);
  });

  it('returns insufficient history below the documented minimum of eight observations', () => {
    const result = analyzeMonotonicTrend(daily([1, 2, 3, 4, 5, 6, 7]));
    expect(result.direction).toBe('INSUFFICIENT_HISTORY');
    expect(result.pValue).toBeNull();
  });

  it('deduplicates equal timestamps and excludes non-finite values', () => {
    const result = analyzeMonotonicTrend([
      ...daily([1, 2, 3, 4, 5, 6, 7, 8]),
      { date: new Date(Date.UTC(2025, 0, 8)), value: 80 },
      { date: new Date(Date.UTC(2025, 0, 9)), value: Number.NaN },
    ]);
    expect(result.observations).toBe(8);
    expect(result.direction).toBe('UP');
  });

  it('reports CUSUM unavailable when the baseline variance is zero', () => {
    const result = detectCusumChanges(daily([10, 10, 10, 10, 10, 10, 10, 10, 14, 14, 14]));
    expect(result.status).toBe('ZERO_BASELINE_VARIANCE');
    // A constant baseline cannot be standardized; the method reports unavailable, not an artificial alarm.
    expect(result.alarms).toEqual([]);
  });

  it('detects an upward shift when the baseline has non-zero variance', () => {
    const result = detectCusumChanges(daily([9, 10, 11, 9, 10, 11, 9, 10, 15, 15, 15]));
    expect(result.status).toBe('AVAILABLE');
    expect(result.alarms.some((alarm) => alarm.direction === 'UP')).toBe(true);
    expect(result.calibration).toBe('UNVALIDATED_DEFAULTS');
  });

  it('does not mark a single moderate pulse as a persistent CUSUM change', () => {
    const result = detectCusumChanges(daily([9, 10, 11, 9, 10, 11, 9, 10, 14, 10, 10, 10]));
    expect(result.status).toBe('AVAILABLE');
    expect(result.alarms).toEqual([]);
  });

  it('does not report a change when there is not enough history to form baseline and monitored observations', () => {
    const result = detectCusumChanges(daily([9, 10, 11, 9, 10, 11, 9, 10]));
    expect(result.status).toBe('INSUFFICIENT_HISTORY');
  });

  it('does not silently invent a CUSUM result for a zero-variance baseline', () => {
    const result = detectCusumChanges(daily([4, 4, 4, 4, 4, 4, 4, 4, 8]));
    expect(result.status).toBe('ZERO_BASELINE_VARIANCE');
    expect(result.baselineMean).toBe(4);
  });
});
