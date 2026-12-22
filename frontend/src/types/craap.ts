/**
 * Types CRAAP V1 côté frontend.
 * Contrat aligné sur le schéma Prisma et les types du service backend
 * `backend/src/qualification/craap/craap.types.ts` (A9 inclus).
 * Aucun appel réseau n'est implémenté dans F1 : la couche service est mockée.
 */

export type CraapStatusValue = 'KNOWN' | 'UNKNOWN' | 'NOT_APPLICABLE';
export type CraapDimensionOriginValue = 'RULE' | 'LLM' | 'HUMAN' | 'MIXED';
export type CraapEvaluationOriginValue =
  | 'PROPOSED_RULE'
  | 'PROPOSED_LLM'
  | 'PROPOSED_MIXED'
  | 'HUMAN_CORRECTION';
export type CraapReviewActionValue = 'VALIDATED' | 'REJECTED' | 'CORRECTED';
export type CraapEffectiveStateValue =
  | 'NO_REVIEWS'
  | 'VALIDATED'
  | 'REJECTED'
  | 'CORRECTED';

export type CraapAnchorVerificationStatus =
  | 'VERIFIED'
  | 'SOURCE_UNAVAILABLE'
  | 'NO_QUOTE';

/** Signaux déterministes exposés par GET .../signals (lecture seule). */
export interface CraapDeterministicSignal {
  dimension: 'currency' | 'relevance';
  status: CraapStatusValue;
  score: number | null;
  rationale: string;
  origin: 'RULE';
  anchors: CraapAnchor[];
  unknowns: string[];
  limitations: string[];
  signals: string[];
  profile: { name: string; version: string } | null;
  qualificationId: string | null;
  rulesetVersion: string;
}

export interface CraapSignalsResponse {
  projectId: string;
  processedItemId: string;
  currency: CraapDeterministicSignal;
  relevance: CraapDeterministicSignal;
  qualificationId: string | null;
  unknowns: string[];
  limitations: string[];
  rulesetVersion: string;
  currencyProfilesVersion: string;
}

export type CraapDimensionName =
  | 'currency'
  | 'relevance'
  | 'authority'
  | 'accuracy'
  | 'purpose';

export interface CraapAnchor {
  field: string;
  quote?: string | null;
  note?: string | null;
  verified?: boolean;
  verificationStatus?: CraapAnchorVerificationStatus;
}

export interface CraapDimension {
  status: CraapStatusValue;
  score: number | null;
  rationale: string;
  origin: CraapDimensionOriginValue;
  anchors?: CraapAnchor[] | null;
}

export interface CraapEvaluation {
  id: string;
  projectId: string;
  processedItemId: string;
  qualificationId: string | null;
  currency: CraapDimension;
  relevance: CraapDimension;
  authority: CraapDimension;
  accuracy: CraapDimension;
  purpose: CraapDimension;
  unknowns: string[];
  limitations: string[];
  origin: CraapEvaluationOriginValue;
  inputFingerprint: string;
  rulesetVersion: string;
  promptVersion: string | null;
  modelUsed: string | null;
  createdAt: string;
  createdByUserId: string | null;
}

export interface CraapReview {
  id: string;
  projectId: string;
  processedItemId: string;
  craapEvaluationId: string;
  action: CraapReviewActionValue;
  reviewerUserId: string;
  /** Affichage uniquement (fourni par le futur contrat de lecture). */
  reviewerName?: string | null;
  comment: string | null;
  idempotencyKey: string;
  correctedEvaluationId: string | null;
  createdAt: string;
}

export type CraapResolutionIssue = 'CYCLE' | 'INVALID_REFERENCE' | null;
export type CraapResolutionDetail = 'MISSING' | 'OUT_OF_SCOPE' | 'BAD_ORIGIN' | null;

/** Arête CORRECTED écartée par la règle D7 (dernière arête retenue). */
export interface CraapSupersededEdge {
  originId: string;
  targetId: string | null;
  createdAt: string | null;
}

/** Résultat de lecture A9 (équivalent de CraapEffectiveEvaluationResult backend). */
export interface CraapEffectiveEvaluationResult {
  state: CraapEffectiveStateValue;
  reviews: CraapReview[];
  latestReview: CraapReview | null;
  effectiveEvaluationId: string | null;
  effectiveEvaluation: CraapEvaluation | null;
  originEvaluationId: string | null;
  correctedEvaluationId: string | null;
  /** C2 : diagnostic additif, jamais un nouvel état. */
  resolutionIssue?: CraapResolutionIssue;
  resolutionDetail?: CraapResolutionDetail;
  supersededEdges?: CraapSupersededEdge[];
}

/**
 * Types de veille réels de l'enum Prisma `MonitoringType` (22 valeurs).
 * Toute valeur ajoutée côté backend doit être ajoutée ici et dans
 * `CRAAP_MONITORING_TYPE_LABEL` (vérifié par `scripts/craap-ui-check.mjs`).
 */
export type CraapMonitoringTypeValue =
  | 'STRATEGIC'
  | 'COMPETITIVE'
  | 'SECTORAL'
  | 'COMMERCIAL'
  | 'CUSTOMER'
  | 'PRODUCT'
  | 'TECHNOLOGICAL'
  | 'INNOVATION'
  | 'SCIENTIFIC'
  | 'REGULATORY_LEGAL'
  | 'STANDARDIZATION'
  | 'ENVIRONMENTAL'
  | 'ECONOMIC'
  | 'SOCIETAL'
  | 'POLITICAL'
  | 'GEOPOLITICAL'
  | 'REPUTATION'
  | 'MEDIA_PRESS'
  | 'SOCIAL_MEDIA'
  | 'ORGANIZATIONAL'
  | 'SUPPLY_CHAIN'
  | 'CYBERSECURITY';

export interface CraapMonitoredDocument {
  id: string;
  title: string;
  sourceName: string;
  publishedAt: string | null;
  monitoringType: CraapMonitoringTypeValue;
}

export interface CraapEvaluationListItem extends CraapMonitoredDocument {
  projectId: string;
  projectName: string;
  evaluationId: string;
  evaluatedAt: string;
  effectiveState: CraapEffectiveStateValue;
}

/** Ligne renvoyée par la liste paginée P0.2 (DTO backend snake_case). */
export interface CraapProjectEvaluationRowDto {
  id: string;
  title: string | null;
  source_name: string | null;
  published_at: string | null;
  monitoring_type: CraapMonitoringTypeValue;
  evaluation_id: string;
  evaluated_at: string | null;
  effective_state: CraapEffectiveStateValue;
}

/** Enveloppe paginée (contrat aligné sur `ProcessingService.getByProject`). */
export interface CraapProjectEvaluationListDto {
  data: CraapProjectEvaluationRowDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  counts: Record<CraapEffectiveStateValue, number>;
  project_name: string;
  monitoring_type: CraapMonitoringTypeValue;
}

/** Résultat typé consommé par la page (compteurs et pagination serveur). */
export interface CraapListResult {
  data: CraapEvaluationListItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  counts: Record<CraapEffectiveStateValue, number>;
}

export interface CraapEvaluationDetail {
  document: CraapMonitoredDocument;
  projectId: string;
  evaluations: CraapEvaluation[];
  effective: CraapEffectiveEvaluationResult;
}

export interface CraapListFilters {
  projectId?: string;
  state?: CraapEffectiveStateValue | '';
  monitoringType?: CraapMonitoringTypeValue | '';
}

/** Brouillon de correction (formulaire frontend uniquement). */
export interface CraapCorrectionDraft {
  /** C4 : obligatoire dès que relevance.status = KNOWN. */
  qualificationId: string | null;
  /** Repris de l'évaluation corrigée, jamais inventés. */
  unknowns?: string[];
  limitations?: string[];
  rulesetVersion?: string;
  currency: { status: CraapStatusValue; score: number | null; rationale: string };
  relevance: { status: CraapStatusValue; score: number | null; rationale: string };
  authority: { status: CraapStatusValue; score: number | null; rationale: string };
  accuracy: { status: CraapStatusValue; score: number | null; rationale: string };
  purpose: { status: CraapStatusValue; score: number | null; rationale: string };
}
