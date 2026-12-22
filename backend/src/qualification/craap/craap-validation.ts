import { BadRequestException } from '@nestjs/common';
import {
  CRAAP_ANCHOR_FIELDS,
  CRAAP_DIMENSIONS,
  CRAAP_DIMENSION_ORIGINS,
  CRAAP_EVALUATION_ORIGINS,
  CRAAP_REVIEW_ACTIONS,
  CRAAP_STATUSES,
  CraapAnchor,
  CraapDimensionInput,
  CraapDimensionName,
  CraapEvaluationInput,
  CraapReviewInput,
  NormalizeCraapEvaluationOptions,
} from './craap.types';

const MAX_RATIONALE = 4000;
const MAX_TEXT = 500;
const MAX_IDEMPOTENCY_KEY = 200;
const MAX_LIST_ITEMS = 50;
const MAX_ANCHORS = 20;

const MAX_JSON_BYTES = 32 * 1024;
const MAX_JSON_DEPTH = 8;
const MAX_JSON_ARRAY_ITEMS = 200;
const MAX_JSON_OBJECT_KEYS = 100;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Clé opaque : 8 à 200 caractères, caractères simples (UUID v4 recommandé côté client).
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asTrimmedString(value: unknown, field: string, max = MAX_TEXT): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} doit être une chaîne`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new BadRequestException(`${field} est obligatoire`);
  }
  if (trimmed.length > max) {
    throw new BadRequestException(`${field} dépasse ${max} caractères`);
  }
  return trimmed;
}

function asUuid(value: unknown, field: string): string {
  const trimmed = asTrimmedString(value, field, 64);
  if (!UUID_PATTERN.test(trimmed)) {
    throw new BadRequestException(`${field} doit être un UUID valide`);
  }
  return trimmed;
}

function asOptionalUuid(value: unknown, field: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return asUuid(value, field);
}

function asIdempotencyKey(value: unknown): string {
  const trimmed = asTrimmedString(value, 'idempotencyKey', MAX_IDEMPOTENCY_KEY);
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new BadRequestException(
      'idempotencyKey doit contenir 8 à 200 caractères parmi A-Z a-z 0-9 . _ : -',
    );
  }
  return trimmed;
}

function asOptionalTrimmedString(
  value: unknown,
  field: string,
  max = MAX_TEXT,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} doit être une chaîne`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) {
    throw new BadRequestException(`${field} dépasse ${max} caractères`);
  }
  return trimmed;
}

function asEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new BadRequestException(`${field} invalide`);
  }
  return value as T;
}

function asStringArray(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new BadRequestException(`${field} doit être un tableau de chaînes`);
  }
  if (value.length > MAX_LIST_ITEMS) {
    throw new BadRequestException(`${field} contient trop d'éléments`);
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new BadRequestException(`${field} doit contenir uniquement des chaînes`);
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_TEXT) {
      throw new BadRequestException(`${field} contient une valeur trop longue`);
    }
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

function normalizeJsonValue(
  value: unknown,
  field: string,
  depth: number,
  seen: WeakSet<object>,
): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new BadRequestException(`${field} contient un nombre non fini`);
    }
    return value;
  }
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
    throw new BadRequestException(`${field} doit être un JSON valide`);
  }
  if (depth > MAX_JSON_DEPTH) {
    throw new BadRequestException(`${field} dépasse une profondeur de ${MAX_JSON_DEPTH}`);
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_JSON_ARRAY_ITEMS) {
      throw new BadRequestException(`${field} contient trop d'éléments`);
    }
    if (seen.has(value)) {
      throw new BadRequestException(`${field} contient une référence circulaire`);
    }
    seen.add(value);
    const out = value.map((item, index) =>
      normalizeJsonValue(item, `${field}[${index}]`, depth + 1, seen),
    );
    seen.delete(value);
    return out;
  }
  if (isObject(value)) {
    const keys = Object.keys(value);
    if (keys.length > MAX_JSON_OBJECT_KEYS) {
      throw new BadRequestException(`${field} contient trop de clés`);
    }
    if (seen.has(value)) {
      throw new BadRequestException(`${field} contient une référence circulaire`);
    }
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      if (key.length > 120) {
        throw new BadRequestException(`${field} contient une clé trop longue`);
      }
      out[key] = normalizeJsonValue(value[key], `${field}.${key}`, depth + 1, seen);
    }
    seen.delete(value);
    return out;
  }
  throw new BadRequestException(`${field} doit être un JSON valide`);
}

function asOptionalBoundedJson(value: unknown, field: string): unknown {
  if (value === undefined || value === null) return undefined;
  const normalized = normalizeJsonValue(value, field, 0, new WeakSet<object>());
  const serialized = JSON.stringify(normalized);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_JSON_BYTES) {
    throw new BadRequestException(`${field} dépasse ${MAX_JSON_BYTES} octets`);
  }
  return normalized;
}

function normalizeAnchors(value: unknown, field: string): CraapAnchor[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) {
    throw new BadRequestException(`${field} doit être un tableau`);
  }
  if (value.length > MAX_ANCHORS) {
    throw new BadRequestException(`${field} contient trop d'ancrages`);
  }
  return value.map((raw, index) => {
    if (!isObject(raw)) {
      throw new BadRequestException(`${field}[${index}] doit être un objet`);
    }
    const allowed = new Set(['field', 'quote', 'note']);
    for (const key of Object.keys(raw)) {
      if (!allowed.has(key)) {
        throw new BadRequestException(`${field}[${index}] contient un champ non autorisé (${key})`);
      }
    }
    const anchorField = asTrimmedString(raw.field, `${field}[${index}].field`, 120);
    if (!(CRAAP_ANCHOR_FIELDS as readonly string[]).includes(anchorField)) {
      throw new BadRequestException(
        `${field}[${index}].field non autorisé (champs autorisés : ${CRAAP_ANCHOR_FIELDS.join(', ')})`,
      );
    }
    const quote = asOptionalTrimmedString(raw.quote, `${field}[${index}].quote`, 2000);
    const note = asOptionalTrimmedString(raw.note, `${field}[${index}].note`, 500);
    const anchor: CraapAnchor = { field: anchorField };
    if (quote) anchor.quote = quote;
    if (note) anchor.note = note;
    return anchor;
  });
}

function normalizeDimension(
  raw: unknown,
  name: CraapDimensionName,
): CraapDimensionInput {
  if (!isObject(raw)) {
    throw new BadRequestException(`${name} doit être un objet`);
  }
  const allowed = new Set(['status', 'score', 'rationale', 'origin', 'anchors']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      throw new BadRequestException(`${name} contient un champ non autorisé (${key})`);
    }
  }

  const status = asEnum(raw.status, CRAAP_STATUSES, `${name}.status`);
  let score: number | null;
  if (raw.score === null || raw.score === undefined) {
    score = null;
  } else if (typeof raw.score === 'number' && Number.isInteger(raw.score) && raw.score >= 0 && raw.score <= 2) {
    score = raw.score;
  } else {
    throw new BadRequestException(`${name}.score doit être 0, 1, 2 ou null`);
  }

  if ((status === 'UNKNOWN' || status === 'NOT_APPLICABLE') && score !== null) {
    throw new BadRequestException(`${name}.score doit être null quand status=${status}`);
  }
  if (status === 'KNOWN' && score === null) {
    throw new BadRequestException(`${name}.score est obligatoire quand status=KNOWN`);
  }

  const rationale = asTrimmedString(raw.rationale, `${name}.rationale`, MAX_RATIONALE);
  const origin = asEnum(raw.origin, CRAAP_DIMENSION_ORIGINS, `${name}.origin`);
  const anchors = normalizeAnchors(raw.anchors, `${name}.anchors`);

  return { status, score, rationale, origin, anchors };
}

/**
 * Normalisation d'une évaluation CRAAP.
 *
 * C3/N8c : `inputFingerprint` est calculé côté serveur et refusé en entrée.
 * N17 : `configSnapshot` est refusé ; le snapshot serveur versionné est
 * construit à partir des données lues en transaction (`config_snapshot_v2`).
 * N15 : `origin` et l'identité de l'opération sont imposés par l'appelant
 * serveur via `options`, jamais lus du payload.
 */
export function normalizeCraapEvaluationInput(
  raw: unknown,
  options: NormalizeCraapEvaluationOptions,
): CraapEvaluationInput {
  if (!isObject(raw)) {
    throw new BadRequestException('Payload CRAAP invalide');
  }
  // C3/N8c + N17 + N15 : ces trois champs sont produits par le serveur.
  const serverOnly: Record<string, string> = {
    origin: "origin est imposé par le serveur et ne peut pas être fourni",
    inputFingerprint:
      "inputFingerprint est calculé côté serveur et ne peut pas être fourni",
    configSnapshot:
      "configSnapshot est construit côté serveur et ne peut pas être fourni",
  };
  const allowed = new Set([
    'projectId',
    'processedItemId',
    'qualificationId',
    'currency',
    'relevance',
    'authority',
    'accuracy',
    'purpose',
    'unknowns',
    'limitations',
    'rulesetVersion',
    'promptVersion',
    'modelUsed',
    'llmRawResponse',
  ]);
  for (const key of Object.keys(raw)) {
    if (serverOnly[key]) {
      throw new BadRequestException(`${key} : ${serverOnly[key]}`);
    }
    if (!allowed.has(key)) {
      throw new BadRequestException(`Champ non autorisé (${key})`);
    }
  }

  const projectId = asUuid(raw.projectId, 'projectId');
  const processedItemId = asUuid(raw.processedItemId, 'processedItemId');
  const qualificationId = asOptionalUuid(raw.qualificationId, 'qualificationId') ?? null;
  const origin = options.origin;
  if (!(CRAAP_EVALUATION_ORIGINS as readonly string[]).includes(origin)) {
    throw new BadRequestException("Origine d'évaluation serveur invalide");
  }
  const rulesetVersion = asTrimmedString(raw.rulesetVersion, 'rulesetVersion', 100);
  const promptVersion = asOptionalTrimmedString(raw.promptVersion, 'promptVersion', 100);
  const modelUsed = asOptionalTrimmedString(raw.modelUsed, 'modelUsed', 200);

  const dimensionValues = {} as Record<CraapDimensionName, CraapDimensionInput>;
  for (const name of CRAAP_DIMENSIONS) {
    dimensionValues[name] = normalizeDimension(raw[name], name);
  }

  // C4 : une pertinence connue doit être rattachée à une qualification.
  if (dimensionValues.relevance.status === 'KNOWN' && qualificationId === null) {
    throw new BadRequestException(
      'qualificationId est obligatoire quand relevance.status=KNOWN',
    );
  }

  const llmRawResponse = asOptionalBoundedJson(raw.llmRawResponse, 'llmRawResponse');

  return {
    projectId,
    processedItemId,
    qualificationId,
    ...dimensionValues,
    unknowns: asStringArray(raw.unknowns, 'unknowns'),
    limitations: asStringArray(raw.limitations, 'limitations'),
    origin,
    rulesetVersion,
    promptVersion: promptVersion ?? null,
    modelUsed: modelUsed ?? null,
    llmRawResponse,
  };
}

export function normalizeCraapReviewInput(raw: unknown): CraapReviewInput {
  if (!isObject(raw)) {
    throw new BadRequestException('Payload de review CRAAP invalide');
  }
  const allowed = new Set([
    'projectId', 'processedItemId', 'craapEvaluationId',
    'action', 'comment', 'idempotencyKey', 'correctedEvaluation',
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      throw new BadRequestException(`Champ non autorisé (${key})`);
    }
  }

  const projectId = asUuid(raw.projectId, 'projectId');
  const processedItemId = asUuid(raw.processedItemId, 'processedItemId');
  const craapEvaluationId = asUuid(raw.craapEvaluationId, 'craapEvaluationId');
  const action = asEnum(raw.action, CRAAP_REVIEW_ACTIONS, 'action');
  const comment = asOptionalTrimmedString(raw.comment, 'comment', MAX_RATIONALE);
  const idempotencyKey = asIdempotencyKey(raw.idempotencyKey);

  if (action === 'REJECTED' && !comment) {
    throw new BadRequestException('comment est obligatoire pour un rejet');
  }

  let correctedEvaluation: CraapReviewInput['correctedEvaluation'] | undefined;
  if (action === 'CORRECTED') {
    if (!isObject(raw.correctedEvaluation)) {
      throw new BadRequestException('correctedEvaluation est obligatoire pour une correction');
    }
    // N15 : une correction humaine est toujours HUMAN_CORRECTION, imposé ici.
    const normalized = normalizeCraapEvaluationInput(
      { ...raw.correctedEvaluation, projectId, processedItemId },
      { origin: 'HUMAN_CORRECTION' },
    );
    const { projectId: _p, processedItemId: _i, ...rest } = normalized;
    correctedEvaluation = rest;
  } else if (raw.correctedEvaluation !== undefined && raw.correctedEvaluation !== null) {
    throw new BadRequestException('correctedEvaluation est autorisé uniquement pour CORRECTED');
  }

  return {
    projectId,
    processedItemId,
    craapEvaluationId,
    action,
    comment: comment ?? null,
    idempotencyKey,
    correctedEvaluation,
  };
}
