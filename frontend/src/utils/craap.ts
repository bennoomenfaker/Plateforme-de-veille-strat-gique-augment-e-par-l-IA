/**
 * Logique pure CRAAP V1 (F1) : dérivation de l'état effectif A9, affichage
 * des dimensions et validation des formulaires. Aucun accès réseau.
 * Ne produit jamais de score CRAAP global ni de moyenne.
 */
import type {
  CraapCorrectionDraft,
  CraapDimension,
  CraapDimensionName,
  CraapEffectiveEvaluationResult,
  CraapEffectiveStateValue,
  CraapEvaluation,
  CraapMonitoringTypeValue,
  CraapResolutionDetail,
  CraapResolutionIssue,
  CraapReview,
  CraapReviewActionValue,
  CraapStatusValue,
  CraapSupersededEdge,
} from '../types/craap';

export const CRAAP_DIMENSION_ORDER: readonly CraapDimensionName[] = [
  'currency',
  'relevance',
  'authority',
  'accuracy',
  'purpose',
] as const;

export const CRAAP_DIMENSION_META: Record<
  CraapDimensionName,
  { label: string; description: string }
> = {
  currency: {
    label: 'Currency',
    description: 'Actualité de la date de publication.',
  },
  relevance: {
    label: 'Relevance',
    description: 'Pertinence pour le projet (qualification existante).',
  },
  authority: {
    label: 'Authority',
    description: "Autorité de l'auteur ou de la source.",
  },
  accuracy: {
    label: 'Accuracy',
    description: 'Exactitude et vérifiabilité des informations.',
  },
  purpose: {
    label: 'Purpose',
    description: 'Intention du document (information, promotion, etc.).',
  },
};

export const CRAAP_STATUS_LABEL: Record<CraapStatusValue, string> = {
  KNOWN: 'Connu',
  UNKNOWN: 'Non évalué',
  NOT_APPLICABLE: 'Non applicable',
};

export const CRAAP_ORIGIN_LABEL: Record<string, string> = {
  PROPOSED_RULE: 'Proposition déterministe',
  PROPOSED_LLM: 'Proposition LLM',
  PROPOSED_MIXED: 'Proposition mixte',
  HUMAN_CORRECTION: 'Correction humaine',
  RULE: 'Règle',
  LLM: 'LLM',
  HUMAN: 'Humain',
  MIXED: 'Mixte',
};

export const CRAAP_ACTION_LABEL: Record<CraapReviewActionValue, string> = {
  VALIDATED: 'Validée',
  REJECTED: 'Rejetée',
  CORRECTED: 'Corrigée',
};

export const CRAAP_STATE_LABEL: Record<CraapEffectiveStateValue, string> = {
  NO_REVIEWS: 'Aucune review',
  VALIDATED: 'Validée',
  REJECTED: 'Rejetée',
  CORRECTED: 'Corrigée',
};

export const CRAAP_STATE_STYLE: Record<
  CraapEffectiveStateValue,
  { color: string; bg: string; border: string }
> = {
  NO_REVIEWS: {
    color: 'var(--va-text-secondary)',
    bg: 'rgba(156,163,175,0.1)',
    border: 'rgba(156,163,175,0.25)',
  },
  VALIDATED: {
    color: 'var(--va-success)',
    bg: 'rgba(16,185,129,0.12)',
    border: 'rgba(16,185,129,0.3)',
  },
  REJECTED: {
    color: 'var(--va-danger)',
    bg: 'rgba(239,68,68,0.12)',
    border: 'rgba(239,68,68,0.3)',
  },
  CORRECTED: {
    color: 'var(--va-warning)',
    bg: 'rgba(251,191,36,0.12)',
    border: 'rgba(251,191,36,0.3)',
  },
};

/**
 * Libellés des 22 valeurs réelles de l'enum Prisma `MonitoringType`.
 * L'ordre suit l'enum backend ; `scripts/craap-ui-check.ts` vérifie
 * l'exhaustivité et la correspondance avec le schéma Prisma.
 */
export const CRAAP_MONITORING_TYPE_LABEL: Record<CraapMonitoringTypeValue, string> = {
  STRATEGIC: 'Stratégique',
  COMPETITIVE: 'Concurrentielle',
  SECTORAL: 'Sectorielle',
  COMMERCIAL: 'Commerciale',
  CUSTOMER: 'Client',
  PRODUCT: 'Produit',
  TECHNOLOGICAL: 'Technologique',
  INNOVATION: 'Innovation',
  SCIENTIFIC: 'Scientifique',
  REGULATORY_LEGAL: 'Réglementaire / juridique',
  STANDARDIZATION: 'Normalisation',
  ENVIRONMENTAL: 'Environnementale',
  ECONOMIC: 'Économique',
  SOCIETAL: 'Sociétale',
  POLITICAL: 'Politique',
  GEOPOLITICAL: 'Géopolitique',
  REPUTATION: 'Réputation',
  MEDIA_PRESS: 'Presse / médias',
  SOCIAL_MEDIA: 'Réseaux sociaux',
  ORGANIZATIONAL: 'Organisationnelle',
  SUPPLY_CHAIN: 'Chaîne d’approvisionnement',
  CYBERSECURITY: 'Cybersécurité',
};

/** Liste ordonnée des types de veille, pour les filtres et les tests. */
export const CRAAP_MONITORING_TYPES = Object.keys(
  CRAAP_MONITORING_TYPE_LABEL,
) as CraapMonitoringTypeValue[];

export const CRAAP_EFFECTIVE_STATES: readonly CraapEffectiveStateValue[] = [
  'NO_REVIEWS',
  'VALIDATED',
  'REJECTED',
  'CORRECTED',
] as const;

/** R1 : ordre created_at ASC puis id ASC, sans mutation de l'entrée. */
export function sortReviews(reviews: readonly CraapReview[]): CraapReview[] {
  return [...reviews].sort((a, b) => {
    const ta = new Date(a.createdAt).getTime();
    const tb = new Date(b.createdAt).getTime();
    const diff = (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

export interface CraapEffectiveDerivation {
  state: CraapEffectiveStateValue;
  reviews: CraapReview[];
  latestReview: CraapReview | null;
  effectiveEvaluationId: string | null;
  originEvaluationId: string | null;
  correctedEvaluationId: string | null;
  resolutionIssue: CraapResolutionIssue;
  resolutionDetail: CraapResolutionDetail;
  supersededEdges: CraapSupersededEdge[];
}

/**
 * C2 : résolution déterministe de la chaîne de corrections.
 *
 * Miroir exact du backend (`craap.service.ts#computeEffectiveEvaluation`) :
 * dernier état = dernière review ; une seule arête retenue par origin (la
 * dernière selon created_at ASC / id ASC) ; marche jusqu'au terminal ;
 * `INVALID_REFERENCE` prioritaire sur `CYCLE`. `OUT_OF_SCOPE` est détecté par
 * le backend seul (le jeu d'évaluations fourni ici est déjà scopé).
 */
export function deriveEffectiveState(
  reviews: readonly CraapReview[],
  evaluations: readonly CraapEvaluation[] = [],
): CraapEffectiveDerivation {
  const sorted = sortReviews(reviews);
  if (sorted.length === 0) {
    return {
      state: 'NO_REVIEWS',
      reviews: [],
      latestReview: null,
      effectiveEvaluationId: null,
      originEvaluationId: null,
      correctedEvaluationId: null,
      resolutionIssue: null,
      resolutionDetail: null,
      supersededEdges: [],
    };
  }

  const byId = new Map(evaluations.map((evaluation) => [evaluation.id, evaluation]));
  const classify = (
    targetId: string,
  ): CraapResolutionDetail => {
    const target = byId.get(targetId);
    if (!target) return 'MISSING';
    return target.origin === 'HUMAN_CORRECTION' ? null : 'BAD_ORIGIN';
  };

  const byOrigin = new Map<string, CraapReview[]>();
  for (const review of sorted) {
    if (review.action !== 'CORRECTED' || !review.correctedEvaluationId) continue;
    const list = byOrigin.get(review.craapEvaluationId) ?? [];
    list.push(review);
    byOrigin.set(review.craapEvaluationId, list);
  }

  const validEdges = new Map<string, string>();
  const invalidEdges = new Map<string, CraapResolutionDetail>();
  const supersededEdges: CraapSupersededEdge[] = [];
  for (const [originId, list] of byOrigin) {
    const last = list[list.length - 1];
    for (const earlier of list.slice(0, -1)) {
      supersededEdges.push({
        originId,
        targetId: earlier.correctedEvaluationId ?? null,
        createdAt: earlier.createdAt ?? null,
      });
    }
    const targetId = last.correctedEvaluationId as string;
    const reason = classify(targetId);
    if (reason === null) validEdges.set(originId, targetId);
    else invalidEdges.set(originId, reason);
  }

  const latestReview = sorted[sorted.length - 1];
  const state = latestReview.action;
  const originEvaluationId = latestReview.craapEvaluationId ?? null;
  let correctedEvaluationId: string | null = null;
  let start: string | null = null;
  if (state === 'VALIDATED') {
    start = originEvaluationId;
  } else if (state === 'CORRECTED') {
    correctedEvaluationId = latestReview.correctedEvaluationId ?? null;
    start = originEvaluationId;
  }

  let resolutionIssue: CraapResolutionIssue = null;
  let resolutionDetail: CraapResolutionDetail = null;
  const visited = new Set<string>();
  let current: string | null = start;
  while (current) {
    const invalid = invalidEdges.get(current);
    if (invalid) {
      resolutionIssue = 'INVALID_REFERENCE';
      resolutionDetail = invalid;
      current = null;
      break;
    }
    if (visited.has(current)) {
      resolutionIssue = 'CYCLE';
      current = null;
      break;
    }
    if (!byId.has(current)) {
      resolutionIssue = 'INVALID_REFERENCE';
      resolutionDetail = 'MISSING';
      current = null;
      break;
    }
    visited.add(current);
    const target = validEdges.get(current);
    if (!target) break;
    current = target;
  }

  return {
    state,
    reviews: sorted,
    latestReview,
    effectiveEvaluationId: resolutionIssue === null ? current : null,
    originEvaluationId,
    correctedEvaluationId,
    resolutionIssue,
    resolutionDetail,
    supersededEdges,
  };
}

/** Assemblage du résultat de lecture A9 à partir des évaluations et reviews. */
export function buildEffectiveResult(
  evaluations: readonly CraapEvaluation[],
  reviews: readonly CraapReview[],
): CraapEffectiveEvaluationResult {
  const derived = deriveEffectiveState(reviews, evaluations);
  const effectiveEvaluation =
    derived.effectiveEvaluationId !== null
      ? evaluations.find((e) => e.id === derived.effectiveEvaluationId) ?? null
      : null;
  return {
    ...derived,
    effectiveEvaluation,
  };
}

/**
 * R3 : une évaluation est remplacée si une review CORRECTED la référence
 * comme origine et pointe vers une évaluation HUMAN_CORRECTION existante.
 * Vérifie la relation réelle, pas un simple statut.
 */
export function findReplacement(
  evaluationId: string,
  reviews: readonly CraapReview[],
  evaluations: readonly CraapEvaluation[],
): string | null {
  // D7/N6b : la dernière arête de cet origin est la seule retenue.
  const edges = sortReviews(reviews).filter(
    (review) =>
      review.action === 'CORRECTED' &&
      review.craapEvaluationId === evaluationId &&
      review.correctedEvaluationId,
  );
  const last = edges[edges.length - 1];
  if (!last || !last.correctedEvaluationId) return null;
  const target = evaluations.find((e) => e.id === last.correctedEvaluationId);
  return target && target.origin === 'HUMAN_CORRECTION' ? target.id : null;
}

/** R3/R4 : une review sur une évaluation remplacée n'est jamais autorisée. */
export function reviewBlockedReason(
  evaluationId: string,
  reviews: readonly CraapReview[],
  evaluations: readonly CraapEvaluation[],
): string | null {
  const replacementId = findReplacement(evaluationId, reviews, evaluations);
  if (!replacementId) return null;
  return `Cette évaluation a été remplacée par la correction ${replacementId}. Aucune nouvelle review n'est autorisée : consultez l'évaluation corrigée.`;
}

/**
 * Sélection déterministe de l'évaluation la plus récente d'un document.
 * Ordre : created_at DESC puis id DESC (même ordre que l'API), sans mutation.
 * Retourne null si le document n'a aucune évaluation (jamais d'invention).
 */
export function pickLatestEvaluation(
  evaluations: readonly CraapEvaluation[],
): CraapEvaluation | null {
  if (evaluations.length === 0) return null;
  const sorted = [...evaluations].sort((a, b) => {
    const ta = new Date(a.createdAt).getTime();
    const tb = new Date(b.createdAt).getTime();
    const diff = (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    if (diff !== 0) return diff;
    return b.id.localeCompare(a.id);
  });
  return sorted[0] ?? null;
}

export interface CraapDimensionDisplay {
  statusLabel: string;
  scoreText: string;
  color: string;
  /** Un statut UNKNOWN n'affiche jamais 0. */
  isScored: boolean;
}

export function getDimensionDisplay(dimension: CraapDimension): CraapDimensionDisplay {
  if (dimension.status === 'KNOWN') {
    const score =
      typeof dimension.score === 'number' && Number.isFinite(dimension.score)
        ? String(dimension.score)
        : '—';
    return {
      statusLabel: CRAAP_STATUS_LABEL.KNOWN,
      scoreText: score,
      color: 'var(--va-text)',
      isScored: true,
    };
  }
  if (dimension.status === 'NOT_APPLICABLE') {
    return {
      statusLabel: CRAAP_STATUS_LABEL.NOT_APPLICABLE,
      scoreText: 'Non applicable',
      color: 'var(--va-text-secondary)',
      isScored: false,
    };
  }
  return {
    statusLabel: CRAAP_STATUS_LABEL.UNKNOWN,
    scoreText: 'Non évalué',
    color: 'var(--va-warning)',
    isScored: false,
  };
}

/** Seuls PROPRIETAIRE et MANAGER peuvent valider, rejeter ou corriger. */
export function canReviewRole(
  role: string | null | undefined,
): boolean {
  return role === 'PROPRIETAIRE' || role === 'MANAGER';
}

export interface ReviewFormError {
  field: string;
  message: string;
}

export function validateCommentForAction(
  action: CraapReviewActionValue,
  comment: string | null | undefined,
): ReviewFormError | null {
  if (action === 'REJECTED' && !(comment ?? '').trim()) {
    return { field: 'comment', message: 'Un commentaire est obligatoire pour un rejet.' };
  }
  return null;
}

export function validateCorrectionDraft(
  draft: CraapCorrectionDraft,
): ReviewFormError[] {
  const errors: ReviewFormError[] = [];
  for (const name of CRAAP_DIMENSION_ORDER) {
    const dim = draft[name];
    if (!dim.rationale.trim()) {
      errors.push({
        field: `${name}.rationale`,
        message: `${CRAAP_DIMENSION_META[name].label} : la justification est obligatoire.`,
      });
    }
    if (dim.status === 'KNOWN') {
      if (dim.score !== 0 && dim.score !== 1 && dim.score !== 2) {
        errors.push({
          field: `${name}.score`,
          message: `${CRAAP_DIMENSION_META[name].label} : un score (0, 1 ou 2) est obligatoire quand le statut est Connu.`,
        });
      }
    } else if (dim.score !== null) {
      errors.push({
        field: `${name}.score`,
        message: `${CRAAP_DIMENSION_META[name].label} : le score doit être vide quand le statut est ${CRAAP_STATUS_LABEL[dim.status]}.`,
      });
    }
  }
  return errors;
}

/** Construit un brouillon éditable à partir d'une évaluation existante. */
export function draftFromEvaluation(evaluation: CraapEvaluation): CraapCorrectionDraft {
  const pick = (name: CraapDimensionName) => {
    const dim = evaluation[name];
    return {
      status: dim.status,
      score: dim.status === 'KNOWN' ? dim.score : null,
      rationale: dim.rationale,
    };
  };
  return {
    qualificationId: evaluation.qualificationId,
    currency: pick('currency'),
    relevance: pick('relevance'),
    authority: pick('authority'),
    accuracy: pick('accuracy'),
    purpose: pick('purpose'),
    unknowns: [...evaluation.unknowns],
    limitations: [...evaluation.limitations],
    rulesetVersion: evaluation.rulesetVersion,
  };
}

export function formatCraapDate(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
