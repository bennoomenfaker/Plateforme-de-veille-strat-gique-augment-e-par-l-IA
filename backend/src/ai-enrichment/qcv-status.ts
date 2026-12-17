/**
 * Évaluation QCV (Qualité / Confiance / Valeur) — logique pure, sans accès base.
 *
 * Principes :
 *  - E = Σ(wᵢ·pᵢ)/Σwᵢ avec w = fiabilité × pertinence, p ∈ {-1, 0, +1}.
 *  - Une preuve dont la pertinence est inférieure au seuil du projet n'entre pas
 *    dans le calcul : une source fiable peut parler d'autre chose.
 *  - L'indépendance se compte par groupes de sources ; deux domaines qui citent
 *    mot pour mot le même passage (même quote_hash) sont une seule voix.
 *  - Le motif du statut est toujours explicite : « aucune preuve » n'est pas
 *    « preuves neutres » ni « sources insuffisantes ».
 */
import {
  DEFAULT_QCV_CONFIG as SHARED_DEFAULT_QCV_CONFIG,
  DEFAULT_QCV_THRESHOLDS,
  type QcvConfig,
  type QcvThresholds,
} from '../common/qcv-config';

export type { QcvConfig, QcvThresholds };

export type QcvStatus =
  | 'OPEN'
  | 'PARTIALLY_SUPPORTED'
  | 'SUPPORTED'
  | 'CONTRADICTED'
  | 'NEEDS_MORE_RESEARCH';

export type QcvStatusReason =
  | 'NO_EVIDENCE'
  | 'LOW_RELEVANCE_ONLY'
  | 'INSUFFICIENT_EXPLOITABLE_EVIDENCE'
  | 'NO_EXPLOITABLE_EVIDENCE'
  | 'NEUTRAL_ONLY'
  | 'MIXED'
  | 'SINGLE_SOURCE_ONLY'
  | 'INSUFFICIENT_INDEPENDENT_SOURCES'
  | 'NON_CONCLUSIVE'
  | 'PARTIALLY_SUPPORTED'
  | 'SUPPORTED'
  | 'CONTRADICTED';

export interface QcvEvidenceInput {
  polarity: 'SUPPORT' | 'CONTRADICT' | 'NEUTRAL' | string;
  weight: number;
  relevance?: number | null;
  independence_key?: string | null;
  quote_hash?: string | null;
  is_official?: boolean | null;
  reliability_grade?: string | null;
}

export interface QcvOutcome {
  status: QcvStatus;
  statusReason: QcvStatusReason;
  weightedScore: number | null;
  evidenceCount: number;
  exploitableCount: number;
  excludedLowRelevance: number;
  supportCount: number;
  againstCount: number;
  neutralCount: number;
  independentCount: number;
}

const GRADE_RANK: Record<string, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 4,
  UNKNOWN: 5,
};

export const DEFAULT_QCV_CONFIG: QcvConfig = {
  ...SHARED_DEFAULT_QCV_CONFIG,
  thresholds: { ...SHARED_DEFAULT_QCV_CONFIG.thresholds },
};

/**
 * Nombre de voix indépendantes : chaque domaine est une voix, mais deux
 * domaines qui partagent une citation identique (reprise d'un même communiqué)
 * sont fusionnés. Les preuves sans clé d'indépendance sont ignorées.
 */
function countIndependenceGroups(evidence: QcvEvidenceInput[]): number {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    const p = parent.get(key) ?? key;
    if (p === key) return key;
    const root = find(p);
    parent.set(key, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  const keyByQuote = new Map<string, string>();
  for (const ev of evidence) {
    const key = ev.independence_key?.trim();
    if (!key) continue;
    if (!parent.has(key)) parent.set(key, key);
    const quote = ev.quote_hash?.trim();
    if (!quote) continue;
    const existing = keyByQuote.get(quote);
    if (existing) union(existing, key);
    else keyByQuote.set(quote, key);
  }
  const roots = new Set<string>();
  for (const key of parent.keys()) roots.add(find(key));
  return roots.size;
}

export function evaluateQcv(
  evidence: QcvEvidenceInput[],
  config: Partial<QcvConfig> = {},
): QcvOutcome {
  const cfg: QcvConfig = {
    ...DEFAULT_QCV_CONFIG,
    ...config,
    thresholds: {
      ...DEFAULT_QCV_THRESHOLDS,
      ...(config.thresholds ?? {}),
    },
  };
  const minRelevance = Number.isFinite(cfg.minRelevance)
    ? cfg.minRelevance
    : DEFAULT_QCV_CONFIG.minRelevance;
  const minExploitable =
    Number.isInteger(cfg.minExploitable) && cfg.minExploitable >= 1
      ? cfg.minExploitable
      : DEFAULT_QCV_CONFIG.minExploitable;

  const supportCount = evidence.filter((e) => e.polarity === 'SUPPORT').length;
  const againstCount = evidence.filter(
    (e) => e.polarity === 'CONTRADICT',
  ).length;
  const neutralCount = evidence.filter((e) => e.polarity === 'NEUTRAL').length;
  const evidenceCount = evidence.length;

  // Une preuve sans pertinence suffisante n'évalue pas l'hypothèse, même si la
  // source est excellente : elle reste stockée et affichée, mais hors QCV.
  const exploitable = evidence.filter((e) => {
    const relevance = Number(e.relevance ?? 1);
    return (
      Number.isFinite(relevance) &&
      relevance >= minRelevance &&
      (Number(e.weight) || 0) > 0
    );
  });
  const excludedLowRelevance = evidenceCount - exploitable.length;

  const exploitableSupport = exploitable.filter(
    (e) => e.polarity === 'SUPPORT',
  ).length;
  const exploitableAgainst = exploitable.filter(
    (e) => e.polarity === 'CONTRADICT',
  ).length;
  const exploitableNeutral = exploitable.filter(
    (e) => e.polarity === 'NEUTRAL',
  ).length;

  let weightSum = 0;
  let polaritySum = 0;
  for (const ev of exploitable) {
    const weight = Number(ev.weight) || 0;
    const polarity =
      ev.polarity === 'SUPPORT' ? 1 : ev.polarity === 'CONTRADICT' ? -1 : 0;
    weightSum += weight;
    polaritySum += weight * polarity;
  }
  const weightedScore = weightSum > 0 ? polaritySum / weightSum : null;
  const independentCount = countIndependenceGroups(exploitable);

  const officialOnly =
    exploitable.length > 0 &&
    exploitable.every(
      (ev) =>
        ev.is_official === true &&
        (GRADE_RANK[ev.reliability_grade || 'UNKNOWN'] ?? 5) <=
          (GRADE_RANK[cfg.officialMinGrade] ?? 0),
    );
  const officialException =
    cfg.allowSingleOfficial &&
    independentCount === 1 &&
    officialOnly &&
    exploitable.length > 0;
  const insufficientIndependence =
    independentCount < cfg.minIndependent && !officialException;

  let status: QcvStatus;
  if (evidenceCount === 0) {
    status = 'OPEN';
  } else if (exploitable.length === 0) {
    status = 'NEEDS_MORE_RESEARCH';
  } else if (exploitable.length < minExploitable) {
    status = 'NEEDS_MORE_RESEARCH';
  } else if (weightedScore === null) {
    status = 'NEEDS_MORE_RESEARCH';
  } else if (insufficientIndependence) {
    status = 'NEEDS_MORE_RESEARCH';
  } else if (weightedScore >= cfg.thresholds.supported) {
    status = 'SUPPORTED';
  } else if (weightedScore >= cfg.thresholds.partiallySupported) {
    status = 'PARTIALLY_SUPPORTED';
  } else if (weightedScore <= cfg.thresholds.contradicted) {
    status = 'CONTRADICTED';
  } else {
    status = 'NEEDS_MORE_RESEARCH';
  }

  let statusReason: QcvStatusReason;
  if (evidenceCount === 0) {
    statusReason = 'NO_EVIDENCE';
  } else if (exploitable.length === 0) {
    statusReason = 'LOW_RELEVANCE_ONLY';
  } else if (exploitable.length < minExploitable) {
    statusReason = 'INSUFFICIENT_EXPLOITABLE_EVIDENCE';
  } else if (weightedScore === null) {
    statusReason = 'NO_EXPLOITABLE_EVIDENCE';
  } else if (exploitableNeutral === exploitable.length) {
    statusReason = 'NEUTRAL_ONLY';
  } else if (exploitableSupport > 0 && exploitableAgainst > 0) {
    statusReason = 'MIXED';
  } else if (insufficientIndependence) {
    statusReason =
      independentCount <= 1
        ? 'SINGLE_SOURCE_ONLY'
        : 'INSUFFICIENT_INDEPENDENT_SOURCES';
  } else if (status === 'SUPPORTED') {
    statusReason = 'SUPPORTED';
  } else if (status === 'PARTIALLY_SUPPORTED') {
    statusReason = 'PARTIALLY_SUPPORTED';
  } else if (status === 'CONTRADICTED') {
    statusReason = 'CONTRADICTED';
  } else {
    statusReason = 'NON_CONCLUSIVE';
  }

  return {
    status,
    statusReason,
    weightedScore,
    evidenceCount,
    exploitableCount: exploitable.length,
    excludedLowRelevance,
    supportCount,
    againstCount,
    neutralCount,
    independentCount,
  };
}
