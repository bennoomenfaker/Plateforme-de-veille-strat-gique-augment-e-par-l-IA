/**
 * Confiance informationnelle d'un risque : axe séparé de P×I.
 *
 * Cette règle ne transforme jamais la confiance en probabilité ou en impact.
 * Elle agrège uniquement les preuves vérifiées déjà liées au risque :
 * - les groupes d'indépendance sont dédupliqués par independence_key ;
 * - les grades A/B sont de qualité élevée, C acceptable, D/E faible ;
 * - une contradiction plafonne la confiance à MOYENNE ;
 * - l'absence de preuve vérifiée rend le niveau non déterminable.
 *
 * Les seuils sont prudents et versionnés ; ils devront être calibrés sur les
 * validations humaines du lot 7 avant toute modification en production.
 */
export const RISK_CONFIDENCE_RULES = {
  version: 'risk-confidence-v1',
  minIndependentForMedium: 2,
  minIndependentForHigh: 3,
  minHighQualityForHigh: 2,
} as const;

export type RiskConfidenceLevel = 'NON_DETERMINABLE' | 'FAIBLE' | 'MOYENNE' | 'ELEVEE';

export interface RiskEvidenceForConfidence {
  verified: boolean;
  reliability_grade: string | null;
  independence_key: string | null;
  polarity: string | null;
}

export interface RiskConfidence {
  level: RiskConfidenceLevel;
  independent_source_count: number;
  verified_evidence_count: number;
  high_quality_source_count: number;
  contradictory_evidence: boolean;
  rules_version: string;
  rationale: string;
}

export function assessRiskConfidence(
  evidences: readonly RiskEvidenceForConfidence[],
): RiskConfidence {
  const verified = evidences.filter((e) => e.verified);
  const groups = new Set(
    verified.map((e) => e.independence_key?.trim()).filter(Boolean) as string[],
  );
  const highQuality = new Set(
    verified
      .filter((e) => ['A', 'B'].includes((e.reliability_grade ?? '').toUpperCase()))
      .map((e) => e.independence_key?.trim())
      .filter(Boolean) as string[],
  );
  const polarities = new Set(verified.map((e) => e.polarity).filter(Boolean));
  const contradictory = polarities.has('SUPPORT') && polarities.has('CONTRADICT');
  const independent = groups.size;
  const high = highQuality.size;

  let level: RiskConfidenceLevel;
  if (verified.length === 0) level = 'NON_DETERMINABLE';
  else if (independent < RISK_CONFIDENCE_RULES.minIndependentForMedium) level = 'FAIBLE';
  else if (
    independent >= RISK_CONFIDENCE_RULES.minIndependentForHigh &&
    high >= RISK_CONFIDENCE_RULES.minHighQualityForHigh &&
    !contradictory
  ) level = 'ELEVEE';
  else level = 'MOYENNE';

  const reasons = [
    `${independent} source(s) indépendante(s)`,
    `${verified.length} preuve(s) vérifiée(s)`,
    `${high} source(s) de qualité élevée`,
  ];
  if (contradictory) reasons.push('preuves contradictoires : niveau plafonné à MOYENNE');
  if (verified.some((e) => !e.independence_key)) reasons.push('source(s) sans clé d’indépendance explicite');

  return {
    level,
    independent_source_count: independent,
    verified_evidence_count: verified.length,
    high_quality_source_count: high,
    contradictory_evidence: contradictory,
    rules_version: RISK_CONFIDENCE_RULES.version,
    rationale: reasons.join(' ; '),
  };
}
