import { diversity, hypothesisMetrics, laplace, wilson } from '../evidence-math';

const ev = (group: string, polarity = 'SUPPORT') => ({ group, polarity });

describe('calculs sur les preuves', () => {
  it('Wilson : valeurs de référence pour 4 sur 4', () => {
    expect(wilson(4, 4)!.low).toBeCloseTo(0.51, 2);
    expect(wilson(4, 4)!.high).toBeCloseTo(1, 5);
    expect(wilson(0, 0)).toBeNull();
  });
  it('Laplace sans observation vaut 0,5', () => expect(laplace(0, 0)).toBe(0.5));
  it('dix citations d’une source ne font pas un verdict', () => {
    const result = hypothesisMetrics(Array.from({ length: 10 }, () => ev('a')));
    expect(result).toMatchObject({ sources: 1, support: 1, verdict: 'PREUVES_INSUFFISANTES', hhi: 1 });
  });
  it('quatre sources concordantes : soutenue ; partagées : incertaine', () => {
    expect(hypothesisMetrics(['a', 'b', 'c', 'd'].map((g) => ev(g))).verdict).toBe('SOUTENUE');
    expect(
      hypothesisMetrics([ev('a'), ev('b'), ev('c', 'CONTRADICT'), ev('d', 'CONTRADICT')]).verdict,
    ).toBe('INCERTAINE');
  });
  it('diversité maximale quand les sources sont équilibrées', () => {
    expect(diversity([2, 2]).entropy).toBeCloseTo(1);
    expect(diversity([2, 2]).hhi).toBeCloseTo(0.5);
  });
});
