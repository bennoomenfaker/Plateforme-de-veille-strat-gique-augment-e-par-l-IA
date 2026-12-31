/**
 * Calculs sur les preuves d'une hypothèse (logique pure).
 * L'unité est la source indépendante, pas la citation : dix citations d'un même
 * éditeur comptent pour une voix.
 */

/** Intervalle de Wilson à 95 %, adapté aux petits effectifs (Brown, Cai, DasGupta 2001). */
export function wilson(successes: number, n: number, z = 1.96): { low: number; high: number } | null {
  if (n <= 0) return null;
  const p = successes / n;
  const z2 = z * z;
  const center = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/** Règle de succession de Laplace : moyenne a posteriori avec a priori uniforme. */
export const laplace = (successes: number, n: number) => (successes + 1) / (n + 2);

/** Diversité : entropie de Shannon normalisée (0 à 1) et concentration de Herfindahl. */
export function diversity(counts: number[]) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return { entropy: null, hhi: null };
  const shares = counts.filter((c) => c > 0).map((c) => c / total);
  const hhi = shares.reduce((sum, s) => sum + s * s, 0);
  const entropy =
    shares.length < 2 ? 0 : -shares.reduce((sum, s) => sum + s * Math.log(s), 0) / Math.log(shares.length);
  return { entropy, hhi };
}

export const MIN_SOURCES_FOR_VERDICT = 3;

export function hypothesisMetrics(evidence: { group: string; polarity: string }[]) {
  const groups = new Map<string, { support: boolean; contradict: boolean; count: number }>();
  for (const e of evidence) {
    const g = groups.get(e.group) ?? { support: false, contradict: false, count: 0 };
    if (e.polarity === 'SUPPORT') g.support = true;
    if (e.polarity === 'CONTRADICT') g.contradict = true;
    g.count++;
    groups.set(e.group, g);
  }
  const values = [...groups.values()];
  const support = values.filter((g) => g.support && !g.contradict).length;
  const contradict = values.filter((g) => g.contradict && !g.support).length;
  const mixed = values.filter((g) => g.support && g.contradict).length;
  const decided = support + contradict;
  const interval = wilson(support, decided);
  const verdict =
    decided < MIN_SOURCES_FOR_VERDICT || !interval
      ? 'PREUVES_INSUFFISANTES'
      : interval.low > 0.5
        ? 'SOUTENUE'
        : interval.high < 0.5
          ? 'CONTREDITE'
          : 'INCERTAINE';
  return {
    evidence: evidence.length,
    sources: groups.size,
    support,
    contradict,
    mixed,
    posteriorSupport: laplace(support, decided),
    interval,
    ...diversity(values.map((g) => g.count)),
    verdict,
  };
}
