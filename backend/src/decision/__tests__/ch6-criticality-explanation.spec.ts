import { explainCriticality, computeCriticality } from '../risk-math';

describe('CH-6 — explicabilité de la criticité P×I', () => {
  it('explique les facteurs contributifs et la formule', () => {
    const e = explainCriticality(4, 3);
    expect(e.criticality).toBe(12);
    expect(e.formula).toContain('Probabilité (4) × Impact (3) = 12/25');
    expect(e.factors).toHaveLength(2);
    expect(e.factors[0]).toMatchObject({ key: 'probability', value: 4, normalized: 0.8 });
    expect(e.factors[1]).toMatchObject({ key: 'impact', value: 3, normalized: 0.6 });
    expect(e.factors[0].contribution).toContain('×3');
    expect(e.factors[1].contribution).toContain('×4');
  });

  it('reste cohérent avec computeCriticality (aucun nouveau calcul divergent)', () => {
    for (const [p, i] of [[1, 1], [5, 5], [2, 4], [3, 3]] as const) {
      expect(explainCriticality(p, i).criticality).toBe(computeCriticality(p, i).criticality);
      expect(explainCriticality(p, i).level).toBe(computeCriticality(p, i).level);
    }
  });

  it('indique la distance au niveau supérieur, null en CRITICAL', () => {
    const low = explainCriticality(1, 1);
    expect(low.level).toBe('LOW');
    expect(low.next_level).toBe('MODERATE');
    expect(low.distance_to_next_level).toBeGreaterThan(0);
    const crit = explainCriticality(5, 5);
    expect(crit.level).toBe('CRITICAL');
    expect(crit.next_level).toBeNull();
    expect(crit.distance_to_next_level).toBeNull();
  });

  it('respecte les seuils personnalisés du projet', () => {
    const e = explainCriticality(2, 3, { lowMax: 2, moderateMax: 5, highMax: 10, criticalMax: 25 });
    expect(e.criticality).toBe(6);
    expect(e.level).toBe('HIGH');
    expect(e.thresholds.lowMax).toBe(2);
  });
});
