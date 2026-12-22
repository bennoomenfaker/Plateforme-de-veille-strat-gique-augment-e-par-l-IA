import {
  CraapDimensionOrigin,
  CraapEvaluationOrigin,
  CraapReviewAction,
  CraapStatus,
  MonitoringType,
} from '../../../generated/prisma';

export type CraapStatusValue = CraapStatus;
export type CraapDimensionOriginValue = CraapDimensionOrigin;
export type CraapEvaluationOriginValue = CraapEvaluationOrigin;
export type CraapReviewActionValue = CraapReviewAction;

export const CRAAP_STATUSES = ['KNOWN', 'UNKNOWN', 'NOT_APPLICABLE'] as const;
export const CRAAP_DIMENSION_ORIGINS = ['RULE', 'LLM', 'HUMAN', 'MIXED'] as const;
export const CRAAP_EVALUATION_ORIGINS = [
  'PROPOSED_RULE',
  'PROPOSED_LLM',
  'PROPOSED_MIXED',
  'HUMAN_CORRECTION',
] as const;
export const CRAAP_REVIEW_ACTIONS = ['VALIDATED', 'REJECTED', 'CORRECTED'] as const;

/** Types de veille exposés par la liste CRAAP (alignés sur l'enum Prisma). */
export const CRAAP_MONITORING_TYPES: readonly MonitoringType[] = Object.values(MonitoringType);

/** Champs de document autorisés pour un ancrage CRAAP V1. */
export const CRAAP_ANCHOR_FIELDS = ['title', 'content_clean', 'content_excerpt'] as const;
export type CraapAnchorField = (typeof CRAAP_ANCHOR_FIELDS)[number];

export type CraapAnchorVerificationStatus =
  | 'VERIFIED'
  | 'SOURCE_UNAVAILABLE'
  | 'NO_QUOTE';

export type CraapDimensionName =
  | 'currency'
  | 'relevance'
  | 'authority'
  | 'accuracy'
  | 'purpose';

export const CRAAP_DIMENSIONS: readonly CraapDimensionName[] = [
  'currency',
  'relevance',
  'authority',
  'accuracy',
  'purpose',
] as const;

export interface CraapAnchor {
  field: string;
  quote?: string;
  note?: string;
  /** Renseigné par le backend après vérification contre le contenu source. */
  verified?: boolean;
  /** Renseigné par le backend : ne jamais faire confiance à une valeur cliente. */
  verificationStatus?: CraapAnchorVerificationStatus;
}

export interface CraapDimensionInput {
  status: CraapStatusValue;
  score: number | null;
  rationale: string;
  origin: CraapDimensionOriginValue;
  anchors?: CraapAnchor[] | null;
}

export interface CraapEvaluationInput {
  projectId: string;
  processedItemId: string;
  qualificationId?: string | null;
  currency: CraapDimensionInput;
  relevance: CraapDimensionInput;
  authority: CraapDimensionInput;
  accuracy: CraapDimensionInput;
  purpose: CraapDimensionInput;
  unknowns?: string[];
  limitations?: string[];
  /** Imposé par le serveur, jamais lu du payload client (N15). */
  origin: CraapEvaluationOriginValue;
  rulesetVersion: string;
  promptVersion?: string | null;
  modelUsed?: string | null;
  llmRawResponse?: unknown;
}

/**
 * Évaluation prête à persister : le payload normalisé enrichi des valeurs
 * calculées par le serveur (C3, D19b). `inputFingerprint` et
 * `configSnapshot` ne viennent jamais du client.
 */
export interface CraapEvaluationCandidate extends CraapEvaluationInput {
  inputFingerprint: string;
  /** Snapshot d'auditabilité versionné (`config_snapshot_v2`). */
  configSnapshot: unknown;
}

/**
 * L'origine et l'identité de l'opération sont fournies par le serveur :
 * `createEvaluation` impose `PROPOSED_RULE`, `createReview(CORRECTED)` impose
 * `HUMAN_CORRECTION` (N15). Le payload client ne peut pas les choisir.
 */
export interface NormalizeCraapEvaluationOptions {
  origin: CraapEvaluationOriginValue;
}

export interface CreateCraapEvaluationResult {
  created: boolean;
  evaluation: unknown;
}

export interface CraapReviewInput {
  projectId: string;
  processedItemId: string;
  craapEvaluationId: string;
  action: CraapReviewActionValue;
  comment?: string | null;
  idempotencyKey: string;
  /** Origine imposée par le serveur à la normalisation (N15). */
  correctedEvaluation?: Omit<
    CraapEvaluationInput,
    'projectId' | 'processedItemId'
  >;
}

export interface CreateCraapReviewResult {
  created: boolean;
  review: unknown;
  correctedEvaluation?: unknown;
}

export const CRAAP_EFFECTIVE_STATES = [
  'NO_REVIEWS',
  'VALIDATED',
  'REJECTED',
  'CORRECTED',
] as const;
export type CraapEffectiveStateValue = (typeof CRAAP_EFFECTIVE_STATES)[number];

/**
 * Résultat de lecture seul de la politique multi-reviews A9.
 * - NO_REVIEWS : aucune review, aucune évaluation effective.
 * - VALIDATED : la dernière review valide l'évaluation ciblée.
 * - REJECTED : la dernière review rejette, aucune évaluation effective.
 * - CORRECTED : la dernière review corrige vers l'évaluation HUMAN_CORRECTION.
 */
export type CraapResolutionIssue = 'CYCLE' | 'INVALID_REFERENCE' | null;
export type CraapResolutionDetail = 'MISSING' | 'OUT_OF_SCOPE' | 'BAD_ORIGIN' | null;

/** Arête CORRECTED écartée par la règle D7 (dernière arête retenue). */
export interface CraapSupersededEdge {
  originId: string;
  targetId: string | null;
  createdAt: unknown;
}

/**
 * Résultat de lecture A9 (C2). Champs de diagnostic additifs et optionnels :
 * aucun nouvel état, `state` continue de refléter la dernière review globale.
 */
export interface CraapEffectiveEvaluationResult {
  state: CraapEffectiveStateValue;
  reviews: unknown[];
  latestReview: unknown | null;
  effectiveEvaluationId: string | null;
  effectiveEvaluation: unknown | null;
  originEvaluationId: string | null;
  correctedEvaluationId: string | null;
  resolutionIssue?: CraapResolutionIssue;
  resolutionDetail?: CraapResolutionDetail;
  supersededEdges?: CraapSupersededEdge[];
}

/** Ligne de la liste paginée P0.2 (un document évalué par ligne). */
export interface CraapProjectEvaluationListRow {
  id: string;
  title: string | null;
  source_name: string | null;
  published_at: Date | null;
  monitoring_type: MonitoringType;
  evaluation_id: string;
  evaluated_at: Date | null;
  /** État A9/C2 : action de la dernière review, ou NO_REVIEWS. */
  effective_state: CraapEffectiveStateValue;
}

/**
 * Réponse agrégée de la liste. Les compteurs portent sur tous les documents
 * évalués du projet (avant filtre d'état), pas seulement sur la page courante.
 */
export interface CraapProjectEvaluationListResult {
  data: CraapProjectEvaluationListRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  counts: Record<CraapEffectiveStateValue, number>;
  project_name: string;
  monitoring_type: MonitoringType;
}

export interface CraapProjectEvaluationListOptions {
  page?: number;
  limit?: number;
  state?: CraapEffectiveStateValue;
  monitoringType?: MonitoringType;
}
