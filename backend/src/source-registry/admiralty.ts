export type AdmiraltyRating = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type CredibilityRating = 1 | 2 | 3 | 4 | 5 | 6;
export type EvidenceLevel = 'PRIMARY' | 'SECONDARY' | 'TERTIARY';

const SOURCE_SCORE: Record<AdmiraltyRating, number> = { A: 1, B: 0.8, C: 0.6, D: 0.4, E: 0.2, F: 0 };
const INFORMATION_SCORE: Record<CredibilityRating, number> = { 1: 0, 2: 0.2, 3: 0.4, 4: 0.6, 5: 0.8, 6: 1 };

export function admiraltyComposite(reliability: AdmiraltyRating, credibility: CredibilityRating): number {
  return SOURCE_SCORE[reliability] * INFORMATION_SCORE[credibility];
}

export function canConfirmFact(sources: Array<{ group: string; reliability: AdmiraltyRating; credibility: CredibilityRating }>) {
  const qualified = sources.filter((source) => admiraltyComposite(source.reliability, source.credibility) >= 0.48);
  const groups = new Set(qualified.map((source) => source.group));
  return {
    confirmed: groups.size >= 2,
    confidence: groups.size >= 2 ? Math.max(...qualified.map((source) => admiraltyComposite(source.reliability, source.credibility))) : 0,
    sourcesUsed: qualified,
    independentGroups: groups.size,
  };
}

export function detectEvidenceLevel(input: { sourceCategory?: string | null; isOfficial?: boolean | null; sourceUrl?: string | null; content?: string | null }): { level: EvidenceLevel; rationale: string } {
  const url = (input.sourceUrl ?? '').toLowerCase();
  const content = (input.content ?? '').toLowerCase();
  if (input.sourceCategory === 'BLOG' || /reddit|forum|facebook\.com|x\.com|twitter\.com/.test(url) || /selon une rumeur|on dit que|il paraît que/.test(content)) {
    return { level: 'TERTIARY', rationale: 'Source d’opinion, de discussion ou information non vérifiée détectée.' };
  }
  if (input.isOfficial || input.sourceCategory === 'OFFICIAL' || /\.gouv\.[a-z.]+|\.gov\b|europa\.eu/.test(url)) {
    return { level: 'PRIMARY', rationale: 'Source officielle identifiée; vérifier que le document est bien une source originale.' };
  }
  return { level: 'SECONDARY', rationale: 'Article ou analyse; niveau par défaut à confirmer par le lecteur.' };
}

export function canDecide(evidences: Array<{ level: EvidenceLevel; verified: boolean; group: string | null }>, decisionType: 'STRATEGIC' | 'OPERATIONAL' | 'SIGNAL') {
  const verified = evidences.filter((evidence) => evidence.verified);
  const groups = new Set(verified.map((evidence) => evidence.group).filter((group): group is string => !!group));
  const hasPrimary = verified.some((evidence) => evidence.level === 'PRIMARY');
  if (decisionType === 'STRATEGIC' && (!hasPrimary || groups.size < 2)) {
    return { allowed: false, reason: 'Risque stratégique : une preuve primaire vérifiée et deux sources indépendantes sont requises.', independentSources: groups.size, hasPrimary };
  }
  if (decisionType === 'OPERATIONAL' && verified.length === 0) {
    return { allowed: false, reason: 'Décision opérationnelle : au moins une preuve vérifiée est requise.', independentSources: groups.size, hasPrimary };
  }
  return { allowed: true, reason: 'Preuves suffisantes selon la règle sélectionnée.', independentSources: groups.size, hasPrimary };
}
