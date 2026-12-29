import { BadRequestException } from '@nestjs/common';
import { RiskLevel } from '../../generated/prisma';

export interface RiskThresholds {
  lowMax: number;
  moderateMax: number;
  highMax: number;
  criticalMax: number;
}

export const DEFAULT_RISK_THRESHOLDS: RiskThresholds = {
  lowMax: 4,
  moderateMax: 9,
  highMax: 14,
  criticalMax: 25,
};

export const PROBABILITY_SCALE: ReadonlyArray<{
  value: number;
  label: string;
  definition: string;
}> = [
  { value: 1, label: 'Rare', definition: 'Événement très improbable (< 10 % sur l’horizon étudié).' },
  { value: 2, label: 'Peu probable', definition: 'Événement plausible mais occasionnel (10–30 %).' },
  { value: 3, label: 'Modérée', definition: 'Événement possible avec signaux partiels (30–60 %).' },
  { value: 4, label: 'Probable', definition: 'Événement probable appuyé par plusieurs signaux (60–85 %).' },
  { value: 5, label: 'Quasi certain', definition: 'Événement en cours ou quasi inévitable (> 85 %).' },
];

export const IMPACT_SCALE: ReadonlyArray<{
  value: number;
  label: string;
  definition: string;
}> = [
  { value: 1, label: 'Négligeable', definition: 'Effet marginal sans perturbation notable de l’activité.' },
  { value: 2, label: 'Mineur', definition: 'Effet limité absorbable avec ajustements mineurs.' },
  { value: 3, label: 'Modéré', definition: 'Impact sensible sur la performance, les coûts ou les délais.' },
  { value: 4, label: 'Majeur', definition: 'Dégradation significative de la position stratégique ou opérationnelle.' },
  { value: 5, label: 'Critique', definition: 'Menace existentielle, perte lourde ou rupture majeure du modèle.' },
];

export function normalizeRiskThresholds(raw: unknown): RiskThresholds {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_RISK_THRESHOLDS };
  }
  const obj = raw as Record<string, unknown>;
  const lowMax = Number(obj.lowMax ?? DEFAULT_RISK_THRESHOLDS.lowMax);
  const moderateMax = Number(obj.moderateMax ?? DEFAULT_RISK_THRESHOLDS.moderateMax);
  const highMax = Number(obj.highMax ?? DEFAULT_RISK_THRESHOLDS.highMax);
  const criticalMax = 25;

  if (
    !Number.isInteger(lowMax) ||
    !Number.isInteger(moderateMax) ||
    !Number.isInteger(highMax) ||
    lowMax < 1 ||
    lowMax >= moderateMax ||
    moderateMax >= highMax ||
    highMax >= criticalMax
  ) {
    return { ...DEFAULT_RISK_THRESHOLDS };
  }
  return { lowMax, moderateMax, highMax, criticalMax };
}

export function assertProbabilityAndImpact(
  probability: unknown,
  impact: unknown,
): { probability: number; impact: number } {
  const p = Number(probability);
  const i = Number(impact);
  if (!Number.isInteger(p) || p < 1 || p > 5) {
    throw new BadRequestException(
      'La probabilité doit être un entier compris entre 1 et 5.',
    );
  }
  if (!Number.isInteger(i) || i < 1 || i > 5) {
    throw new BadRequestException(
      'L’impact doit être un entier compris entre 1 et 5.',
    );
  }
  return { probability: p, impact: i };
}

/**
 * Calcul déterministe strictement côté backend :
 * Criticité = Probabilité × Impact (1..25).
 * Le LLM ne fournit jamais une criticité définitive.
 */
export interface CriticalityFactor {
  key: 'probability' | 'impact';
  label: string;
  value: number;
  scaleMax: number;
  normalized: number;
  definition: string;
  contribution: string;
}

export interface CriticalityExplanation {
  criticality: number;
  level: RiskLevel;
  thresholds: RiskThresholds;
  formula: string;
  factors: CriticalityFactor[];
  distance_to_next_level: number | null;
  next_level: RiskLevel | null;
}

/** Explication déterministe des facteurs contributifs (aucun LLM). */
export function explainCriticality(probability: number, impact: number, thresholdsRaw?: unknown): CriticalityExplanation {
  const { criticality, level, thresholds } = computeCriticality(probability, impact, thresholdsRaw);
  const pScale = PROBABILITY_SCALE.find((s) => s.value === probability);
  const iScale = IMPACT_SCALE.find((s) => s.value === impact);
  const bounds: Array<{ level: RiskLevel; max: number }> = [
    { level: 'LOW', max: thresholds.lowMax },
    { level: 'MODERATE', max: thresholds.moderateMax },
    { level: 'HIGH', max: thresholds.highMax },
    { level: 'CRITICAL', max: thresholds.criticalMax },
  ];
  const idx = bounds.findIndex((b) => b.level === level);
  const next = idx >= 0 && idx < bounds.length - 1 ? bounds[idx + 1] : null;
  return {
    criticality,
    level,
    thresholds,
    formula: `Criticité = Probabilité (${probability}) × Impact (${impact}) = ${criticality}/25`,
    factors: [
      {
        key: 'probability',
        label: pScale?.label ?? '',
        value: probability,
        scaleMax: 5,
        normalized: Math.round((probability / 5) * 1000) / 1000,
        definition: pScale?.definition ?? '',
        contribution: `P=${probability} multiplie directement la criticité (×${impact}).`,
      },
      {
        key: 'impact',
        label: iScale?.label ?? '',
        value: impact,
        scaleMax: 5,
        normalized: Math.round((impact / 5) * 1000) / 1000,
        definition: iScale?.definition ?? '',
        contribution: `I=${impact} multiplie directement la criticité (×${probability}).`,
      },
    ],
    distance_to_next_level: next ? Math.max(0, next.max - criticality + 1) : null,
    next_level: next?.level ?? null,
  };
}

export function computeCriticality(
  probability: number,
  impact: number,
  thresholdsRaw?: unknown,
): { criticality: number; level: RiskLevel; thresholds: RiskThresholds } {
  const { probability: p, impact: i } = assertProbabilityAndImpact(
    probability,
    impact,
  );
  const thresholds = normalizeRiskThresholds(thresholdsRaw);
  const criticality = p * i;

  let level: RiskLevel;
  if (criticality <= thresholds.lowMax) level = 'LOW';
  else if (criticality <= thresholds.moderateMax) level = 'MODERATE';
  else if (criticality <= thresholds.highMax) level = 'HIGH';
  else level = 'CRITICAL';

  return { criticality, level, thresholds };
}
