/**
 * Confiance informationnelle (lot 3) : classement par règles, pas un score ni
 * une probabilité. Elle ne modifie jamais la force d'émergence.
 * Les seuils sont des choix prudents NON CALIBRÉS (lot 7).
 */
export const CONFIDENCE_RULES = {
  version: 'confidence-rules-v1',
  minIndependentForMedium: 2,
  minIndependentForHigh: 3,
  minHighQualityForHigh: 2,
  highEmergence: 0.5,
};

export type ConfidenceLevel = 'NON_DETERMINABLE' | 'FAIBLE' | 'MOYENNE' | 'ELEVEE';
export type Quality = 'HIGH' | 'ACCEPTABLE' | 'LOW' | 'UNKNOWN';

export interface ConfidenceDocument {
  group: string | null;
  sourceGrade: string;
  /** Scores CRAAP effectifs (0 à 2) ; null = inconnu, jamais zéro. */
  accuracy: number | null;
  authority: number | null;
  evidence: { hypothesisId: string; polarity: string }[];
}

/** Une réserve (D/E ou CRAAP 0) l'emporte sur un signal favorable. */
export function documentQuality(doc: ConfidenceDocument): Quality {
  if (['D', 'E'].includes(doc.sourceGrade) || doc.accuracy === 0 || doc.authority === 0) return 'LOW';
  if (['A', 'B'].includes(doc.sourceGrade) || (doc.accuracy === 2 && doc.authority === 2)) return 'HIGH';
  if (doc.sourceGrade === 'C' || (doc.accuracy ?? 0) >= 1) return 'ACCEPTABLE';
  return 'UNKNOWN';
}

export function assessConfidence(documents: ConfidenceDocument[], rules = CONFIDENCE_RULES) {
  const groups = new Map<string, Set<Quality>>();
  const polarities = new Map<string, Set<string>>();
  let verifiedEvidence = 0;
  for (const doc of documents) {
    if (doc.group) {
      const set = groups.get(doc.group) ?? new Set<Quality>();
      set.add(documentQuality(doc));
      groups.set(doc.group, set);
    }
    for (const ev of doc.evidence) {
      verifiedEvidence++;
      const set = polarities.get(ev.hypothesisId) ?? new Set<string>();
      set.add(ev.polarity);
      polarities.set(ev.hypothesisId, set);
    }
  }
  const independent = groups.size;
  const count = (...wanted: Quality[]) =>
    [...groups.values()].filter((set) => wanted.some((q) => set.has(q))).length;
  const highQuality = count('HIGH');
  const usableQuality = count('HIGH', 'ACCEPTABLE');
  const contradictedHypotheses = [...polarities]
    .filter(([, set]) => set.has('SUPPORT') && set.has('CONTRADICT'))
    .map(([id]) => id);

  const reasons = [
    `${independent} source(s) indépendante(s)`,
    `${highQuality} de qualité élevée, ${usableQuality} au moins acceptable(s)`,
    `${verifiedEvidence} preuve(s) vérifiée(s)`,
  ];
  if (contradictedHypotheses.length) reasons.push('preuves contradictoires : niveau plafonné à MOYENNE');
  const unknown = documents.filter((d) => documentQuality(d) === 'UNKNOWN').length;
  if (unknown) reasons.push(`${unknown} document(s) de qualité inconnue`);
  const low = documents.filter((d) => documentQuality(d) === 'LOW').length;
  if (low) reasons.push(`${low} document(s) avec réserve (source D/E ou CRAAP à 0)`);

  let level: ConfidenceLevel;
  if (!documents.length) level = 'NON_DETERMINABLE';
  else if (independent < rules.minIndependentForMedium || (!usableQuality && !verifiedEvidence)) level = 'FAIBLE';
  else if (
    independent >= rules.minIndependentForHigh &&
    highQuality >= rules.minHighQualityForHigh &&
    verifiedEvidence > 0 &&
    !contradictedHypotheses.length
  ) level = 'ELEVEE';
  else level = 'MOYENNE';

  return { level, reasons, contradictedHypotheses, rulesVersion: rules.version };
}

export type Orientation =
  | 'RELANCER_DETECTION'
  | 'OBSERVER_OU_ECARTER_AVEC_JUSTIFICATION'
  | 'SURVEILLER'
  | 'VERIFIER_ET_CORROBORER'
  | 'INVESTIGATION_PRIORITAIRE'
  | 'SOUMETTRE_A_VALIDATION';

/** Matrice émergence × confiance : une orientation, jamais une validation. */
export function orientation(score: number, level: ConfidenceLevel, rules = CONFIDENCE_RULES): Orientation {
  if (level === 'NON_DETERMINABLE') return 'RELANCER_DETECTION';
  if (score < rules.highEmergence) {
    return level === 'FAIBLE' ? 'OBSERVER_OU_ECARTER_AVEC_JUSTIFICATION' : 'SURVEILLER';
  }
  if (level === 'FAIBLE') return 'VERIFIER_ET_CORROBORER';
  return level === 'MOYENNE' ? 'INVESTIGATION_PRIORITAIRE' : 'SOUMETTRE_A_VALIDATION';
}
