/**
 * Statistiques temporelles pures (lot 2).
 * f = documents mentionnant le phénomène / documents du corpus sur la période.
 */
export const MIN_CORPUS_DOCUMENTS = 5;
export const MIN_REFERENCE_WEEKS = 6;

/** Variation relative de la part de corpus ; null si non calculable. */
export function shareGrowth(
  current: number,
  currentCorpus: number,
  previous: number,
  previousCorpus: number,
): number | null {
  if (currentCorpus < MIN_CORPUS_DOCUMENTS || previousCorpus < MIN_CORPUS_DOCUMENTS) return null;
  if (previous <= 0) return null;
  const before = previous / previousCorpus;
  return (current / currentCorpus - before) / before;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type RobustZ =
  | { value: number; reason: null }
  | { value: null; reason: 'INSUFFICIENT_HISTORY' | 'MAD_ZERO' };

/** Z robuste = 0,6745 × (x − médiane) / MAD. Indéfini si MAD = 0. */
export function robustZScore(x: number, reference: number[]): RobustZ {
  if (reference.length < MIN_REFERENCE_WEEKS) return { value: null, reason: 'INSUFFICIENT_HISTORY' };
  const center = median(reference);
  const mad = median(reference.map((v) => Math.abs(v - center)));
  if (mad === 0) return { value: null, reason: 'MAD_ZERO' };
  return { value: (0.6745 * (x - center)) / mad, reason: null };
}
