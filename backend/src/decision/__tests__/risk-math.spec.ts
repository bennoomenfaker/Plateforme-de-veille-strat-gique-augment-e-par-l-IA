import { BadRequestException } from '@nestjs/common';
import {
  assertProbabilityAndImpact,
  computeCriticality,
  normalizeRiskThresholds,
} from '../risk-math';

describe('risk-math — criticité 5×5 déterministe', () => {
  it('calcule P × I avec les seuils par défaut (1–4, 5–9, 10–14, 15–25)', () => {
    expect(computeCriticality(1, 4)).toMatchObject({ criticality: 4, level: 'LOW' });
    expect(computeCriticality(2, 3)).toMatchObject({ criticality: 6, level: 'MODERATE' });
    expect(computeCriticality(3, 3)).toMatchObject({ criticality: 9, level: 'MODERATE' });
    expect(computeCriticality(2, 5)).toMatchObject({ criticality: 10, level: 'HIGH' });
    expect(computeCriticality(3, 4)).toMatchObject({ criticality: 12, level: 'HIGH' });
    expect(computeCriticality(3, 5)).toMatchObject({ criticality: 15, level: 'CRITICAL' });
    expect(computeCriticality(5, 5)).toMatchObject({ criticality: 25, level: 'CRITICAL' });
  });

  it('applique des seuils personnalisés valides', () => {
    const custom = { lowMax: 3, moderateMax: 8, highMax: 12 };
    expect(computeCriticality(2, 2, custom)).toMatchObject({ criticality: 4, level: 'MODERATE' });
    expect(computeCriticality(3, 3, custom)).toMatchObject({ criticality: 9, level: 'HIGH' });
    expect(computeCriticality(3, 5, custom)).toMatchObject({ criticality: 15, level: 'CRITICAL' });
  });

  it('retombe sur les seuils par défaut si la configuration stockée est invalide', () => {
    expect(normalizeRiskThresholds({ lowMax: 10, moderateMax: 5, highMax: 20 })).toEqual({
      lowMax: 4,
      moderateMax: 9,
      highMax: 14,
      criticalMax: 25,
    });
  });

  it('rejette toute probabilité ou impact hors bornes [1..5] ou non entier', () => {
    expect(() => assertProbabilityAndImpact(0, 3)).toThrow(BadRequestException);
    expect(() => assertProbabilityAndImpact(6, 3)).toThrow(BadRequestException);
    expect(() => assertProbabilityAndImpact(3, 0)).toThrow(BadRequestException);
    expect(() => assertProbabilityAndImpact(3, 5.5)).toThrow(BadRequestException);
    expect(() => assertProbabilityAndImpact(NaN, 2)).toThrow(BadRequestException);
  });
});
