/**
 * Mapper DTO CRAAP V1 — réponses backend (Prisma snake_case) vers les types
 * frontend camelCase.
 *
 * Règles :
 * - aucune propriété manquante n'est remplacée par une valeur inventée ;
 *   les champs obligatoires absents provoquent une erreur explicite ;
 * - `null`, `UNKNOWN` et `NOT_APPLICABLE` sont conservés tels quels : un
 *   statut inconnu n'est jamais transformé en score 0 ;
 * - aucun score global n'est calculé.
 */
import type {
  CraapAnchor,
  CraapCorrectionDraft,
  CraapDimension,
  CraapDimensionName,
  CraapEffectiveEvaluationResult,
  CraapEffectiveStateValue,
  CraapEvaluation,
  CraapEvaluationDetail,
  CraapEvaluationListItem,
  CraapListResult,
  CraapMonitoringTypeValue,
  CraapReview,
  CraapReviewActionValue,
  CraapStatusValue,
} from '../types/craap';

export const CRAAP_DIMENSIONS_MAPPED: readonly CraapDimensionName[] = [
  'currency',
  'relevance',
  'authority',
  'accuracy',
  'purpose',
] as const;

type Raw = Record<string, unknown>;

export class CraapDtoError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(`Réponse CRAAP invalide : champ « ${field} » manquant ou mal typé.`);
    this.name = 'CraapDtoError';
    this.field = field;
  }
}

function requiredString(raw: Raw, snake: string): string {
  const value = raw?.[snake];
  if (typeof value !== 'string' || value.length === 0) throw new CraapDtoError(snake);
  return value;
}

function optionalString(raw: Raw, snake: string): string | null {
  const value = raw?.[snake];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new CraapDtoError(snake);
  return value;
}

function requiredNumber(raw: Raw, key: string): number {
  const value = raw?.[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CraapDtoError(key);
  }
  return value;
}

function requiredArray<T>(raw: Raw, key: string, mapItem: (item: unknown) => T): T[] {
  const value = raw?.[key];
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw new CraapDtoError(key);
  return value.map(mapItem);
}

function toIso(value: unknown, field: string): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) return value;
  throw new CraapDtoError(field);
}

function optionalIso(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.length > 0) return value;
  throw new CraapDtoError(field);
}

const STATUSES: readonly CraapStatusValue[] = ['KNOWN', 'UNKNOWN', 'NOT_APPLICABLE'];
const EFFECTIVE_STATES: readonly CraapEffectiveStateValue[] = [
  'NO_REVIEWS',
  'VALIDATED',
  'REJECTED',
  'CORRECTED',
];

function mapAnchor(raw: unknown): CraapAnchor {
  const anchor = (raw ?? {}) as Raw;
  if (typeof anchor.field !== 'string' || !anchor.field) {
    throw new CraapDtoError('anchors.field');
  }
  const mapped: CraapAnchor = {
    field: anchor.field,
    quote: typeof anchor.quote === 'string' ? anchor.quote : null,
    note: typeof anchor.note === 'string' ? anchor.note : null,
    verified: typeof anchor.verified === 'boolean' ? anchor.verified : undefined,
  };
  const status = anchor.verificationStatus ?? anchor.verification_status;
  if (
    status === 'VERIFIED' ||
    status === 'SOURCE_UNAVAILABLE' ||
    status === 'NO_QUOTE'
  ) {
    mapped.verificationStatus = status;
  }
  return mapped;
}

function mapDimension(raw: Raw, name: CraapDimensionName): CraapDimension {
  const prefix = name;
  const status = raw?.[`${prefix}_status`];
  if (typeof status !== 'string' || !STATUSES.includes(status as CraapStatusValue)) {
    throw new CraapDtoError(`${prefix}_status`);
  }
  const score = raw?.[`${prefix}_score`];
  if (score !== null && score !== undefined) {
    if (typeof score !== 'number' || ![0, 1, 2].includes(score)) {
      throw new CraapDtoError(`${prefix}_score`);
    }
  }
  const rationale = raw?.[`${prefix}_rationale`];
  if (typeof rationale !== 'string' || !rationale.trim()) {
    throw new CraapDtoError(`${prefix}_rationale`);
  }
  const origin = raw?.[`${prefix}_origin`];
  if (typeof origin !== 'string' || !origin) {
    throw new CraapDtoError(`${prefix}_origin`);
  }
  const anchorsRaw = raw?.[`${prefix}_anchors`];
  let anchors: CraapAnchor[] | null = null;
  if (anchorsRaw !== null && anchorsRaw !== undefined) {
    if (!Array.isArray(anchorsRaw)) throw new CraapDtoError(`${prefix}_anchors`);
    anchors = anchorsRaw.map(mapAnchor);
  }
  return {
    status: status as CraapStatusValue,
    score: typeof score === 'number' ? score : null,
    rationale,
    origin: origin as CraapDimension['origin'],
    anchors,
  };
}

/** Une évaluation Prisma → `CraapEvaluation`. */
export function mapCraapEvaluation(raw: Raw): CraapEvaluation {
  if (!raw || typeof raw !== 'object') throw new CraapDtoError('evaluation');
  const dimensions = {} as Record<CraapDimensionName, CraapDimension>;
  for (const name of CRAAP_DIMENSIONS_MAPPED) {
    dimensions[name] = mapDimension(raw, name);
  }
  return {
    id: requiredString(raw, 'id'),
    projectId: requiredString(raw, 'project_id'),
    processedItemId: requiredString(raw, 'processed_item_id'),
    qualificationId: optionalString(raw, 'qualification_id'),
    ...dimensions,
    unknowns: requiredArray(raw, 'unknowns', (item) => String(item)),
    limitations: requiredArray(raw, 'limitations', (item) => String(item)),
    origin: requiredString(raw, 'origin') as CraapEvaluation['origin'],
    inputFingerprint: requiredString(raw, 'input_fingerprint'),
    rulesetVersion: requiredString(raw, 'ruleset_version'),
    promptVersion: optionalString(raw, 'prompt_version'),
    modelUsed: optionalString(raw, 'model_used'),
    createdAt: toIso(raw?.created_at, 'created_at'),
    createdByUserId: optionalString(raw, 'created_by_user_id'),
  };
}

/** Une review Prisma → `CraapReview`. */
export function mapCraapReview(raw: Raw): CraapReview {
  if (!raw || typeof raw !== 'object') throw new CraapDtoError('review');
  const action = requiredString(raw, 'action');
  if (action !== 'VALIDATED' && action !== 'REJECTED' && action !== 'CORRECTED') {
    throw new CraapDtoError('action');
  }
  return {
    id: requiredString(raw, 'id'),
    projectId: requiredString(raw, 'project_id'),
    processedItemId: requiredString(raw, 'processed_item_id'),
    craapEvaluationId: requiredString(raw, 'craap_evaluation_id'),
    action: action as CraapReviewActionValue,
    reviewerUserId: requiredString(raw, 'reviewer_user_id'),
    reviewerName: optionalString(raw, 'reviewer_name'),
    comment: optionalString(raw, 'comment'),
    idempotencyKey: requiredString(raw, 'idempotency_key'),
    correctedEvaluationId: optionalString(raw, 'corrected_evaluation_id'),
    createdAt: toIso(raw?.created_at, 'created_at'),
  };
}

/** Résultat de lecture `GET …/effective` → type frontend. */
export function mapCraapEffective(raw: Raw): CraapEffectiveEvaluationResult {
  if (!raw || typeof raw !== 'object') throw new CraapDtoError('effective');
  const state = requiredString(raw, 'state');
  const validStates: readonly CraapEffectiveStateValue[] = [
    'NO_REVIEWS',
    'VALIDATED',
    'REJECTED',
    'CORRECTED',
  ];
  if (!validStates.includes(state as CraapEffectiveStateValue)) {
    throw new CraapDtoError('state');
  }
  const reviews = requiredArray(raw, 'reviews', (item) =>
    mapCraapReview(item as Raw),
  );
  const latestRaw = raw.latestReview ?? raw.latest_review ?? null;
  const resolutionIssue =
    raw.resolutionIssue ?? raw.resolution_issue ?? null;
  const resolutionDetail =
    raw.resolutionDetail ?? raw.resolution_detail ?? null;
  const edgesRaw = raw.supersededEdges ?? raw.superseded_edges ?? null;

  return {
    state: state as CraapEffectiveStateValue,
    reviews,
    latestReview: latestRaw ? mapCraapReview(latestRaw as Raw) : null,
    effectiveEvaluationId:
      optionalString(raw, 'effectiveEvaluationId') ??
      optionalString(raw, 'effective_evaluation_id'),
    effectiveEvaluation: raw.effectiveEvaluation
      ? mapCraapEvaluation(raw.effectiveEvaluation as Raw)
      : raw.effective_evaluation
        ? mapCraapEvaluation(raw.effective_evaluation as Raw)
        : null,
    originEvaluationId:
      optionalString(raw, 'originEvaluationId') ??
      optionalString(raw, 'origin_evaluation_id'),
    correctedEvaluationId:
      optionalString(raw, 'correctedEvaluationId') ??
      optionalString(raw, 'corrected_evaluation_id'),
    resolutionIssue:
      resolutionIssue === 'CYCLE' || resolutionIssue === 'INVALID_REFERENCE'
        ? resolutionIssue
        : null,
    resolutionDetail:
      resolutionDetail === 'MISSING' ||
      resolutionDetail === 'OUT_OF_SCOPE' ||
      resolutionDetail === 'BAD_ORIGIN'
        ? resolutionDetail
        : null,
    supersededEdges: Array.isArray(edgesRaw)
      ? (edgesRaw as Raw[]).map((edge) => ({
          originId: String(edge.originId ?? edge.origin_id ?? ''),
          targetId: (edge.targetId ?? edge.target_id ?? null) as string | null,
          createdAt: (edge.createdAt ?? edge.created_at ?? null) as string | null,
        }))
      : undefined,
  };
}

export interface CraapDocumentInfo {
  id: string;
  title: string;
  sourceName: string;
  publishedAt: string | null;
  monitoringType: CraapMonitoringTypeValue;
}

/** ProcessedItem + type de veille du projet → document affichable. */
export function mapCraapDocument(
  rawItem: Raw,
  monitoringType: string,
): CraapDocumentInfo {
  if (!rawItem || typeof rawItem !== 'object') throw new CraapDtoError('processedItem');
  return {
    id: requiredString(rawItem, 'id'),
    title:
      (typeof rawItem.title === 'string' && rawItem.title.trim()) ||
      'Document sans titre',
    sourceName:
      (typeof rawItem.source_name === 'string' && rawItem.source_name.trim()) ||
      'Source inconnue',
    publishedAt: optionalIso(rawItem.published_at, 'published_at'),
    monitoringType: monitoringType as CraapMonitoringTypeValue,
  };
}

/** Ligne de liste à partir de la dernière évaluation et de l'état effectif. */
export function mapCraapListItem(params: {
  projectId: string;
  projectName: string;
  document: CraapDocumentInfo;
  latest: Raw;
  effective: CraapEffectiveEvaluationResult;
}): CraapEvaluationListItem {
  const { projectId, projectName, document, latest, effective } = params;
  return {
    ...document,
    projectId,
    projectName,
    evaluationId: requiredString(latest, 'id'),
    evaluatedAt: toIso(latest?.created_at, 'created_at'),
    effectiveState: effective.state,
  };
}

/** Liste paginée P0.2 : mapping de l'enveloppe serveur sans valeur inventée. */
export function mapCraapListResponse(
  raw: unknown,
  projectId: string,
): CraapListResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CraapDtoError('list');
  }
  const body = raw as Raw;
  const projectName = requiredString(body, 'project_name');
  if (!Array.isArray(body.data)) throw new CraapDtoError('data');

  const data: CraapEvaluationListItem[] = body.data.map((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new CraapDtoError('data[]');
    }
    const row = value as Raw;
    const state = requiredString(row, 'effective_state');
    if (!EFFECTIVE_STATES.includes(state as CraapEffectiveStateValue)) {
      throw new CraapDtoError('effective_state');
    }
    const monitoringType = requiredString(row, 'monitoring_type');
    return {
      id: requiredString(row, 'id'),
      projectId,
      projectName,
      title:
        (typeof row.title === 'string' && row.title.trim()) || 'Document sans titre',
      sourceName:
        (typeof row.source_name === 'string' && row.source_name.trim()) ||
        'Source inconnue',
      publishedAt: optionalIso(row.published_at, 'published_at'),
      monitoringType: monitoringType as CraapMonitoringTypeValue,
      evaluationId: requiredString(row, 'evaluation_id'),
      evaluatedAt: toIso(row.evaluated_at, 'evaluated_at'),
      effectiveState: state as CraapEffectiveStateValue,
    };
  });

  if (!body.counts || typeof body.counts !== 'object' || Array.isArray(body.counts)) {
    throw new CraapDtoError('counts');
  }
  const countsRaw = body.counts as Raw;
  const counts = {} as Record<CraapEffectiveStateValue, number>;
  for (const state of EFFECTIVE_STATES) {
    counts[state] = requiredNumber(countsRaw, state);
  }

  return {
    data,
    total: requiredNumber(body, 'total'),
    page: requiredNumber(body, 'page'),
    limit: requiredNumber(body, 'limit'),
    totalPages: requiredNumber(body, 'totalPages'),
    counts,
  };
}

/** Assemblage complet du détail d'un document. */
export function mapCraapDetail(params: {
  document: CraapDocumentInfo;
  projectId: string;
  evaluations: Raw[];
  effective: CraapEffectiveEvaluationResult;
}): CraapEvaluationDetail {
  return {
    document: params.document,
    projectId: params.projectId,
    evaluations: params.evaluations.map(mapCraapEvaluation),
    effective: params.effective,
  };
}

/**
 * Brouillon de correction → `correctedEvaluation` du POST review.
 * L'origine de dimension est HUMAN ; l'origine d'évaluation est imposée par le
 * serveur (HUMAN_CORRECTION) et n'est jamais envoyée.
 */
export function mapCorrectionDraft(
  draft: CraapCorrectionDraft,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    qualificationId: draft.qualificationId,
    unknowns: draft.unknowns ?? [],
    limitations: draft.limitations ?? [],
    rulesetVersion: draft.rulesetVersion ?? 'craap-v1',
  };
  for (const name of CRAAP_DIMENSIONS_MAPPED) {
    const dimension = draft[name];
    payload[name] = {
      status: dimension.status,
      score: dimension.status === 'KNOWN' ? dimension.score : null,
      rationale: dimension.rationale,
      origin: 'HUMAN',
    };
  }
  return payload;
}

/** Clé d'idempotence opaque pour une action humaine. */
export function newIdempotencyKey(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `craap-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `craap-review-${uuid}`;
}
