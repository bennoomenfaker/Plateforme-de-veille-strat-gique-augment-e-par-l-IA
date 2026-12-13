/**
 * Règles d'étiquetage multi-dimensions (T-5.10, convention §3.4).
 *
 * Principe : **le LLM propose, le backend vérifie, l'analyste valide**.
 * Ce module ne persiste rien et ne dépend pas de la base : il valide une
 * proposition d'étiquette et des offsets de preuve. Il est utilisable avant
 * l'application de la migration, et le restera après.
 *
 * Aucune dimension métier n'est redéfinie ici : `TagDimension`, `TagSource` et
 * `TagTargetType` viennent du schéma Prisma (source unique de vérité).
 */

import {
  TagDimension,
  TagSource,
  TagTargetType,
} from '../../../generated/prisma';

/** Toutes les dimensions admises, dans l'ordre du schéma. */
export const TAG_DIMENSIONS: TagDimension[] = Object.values(TagDimension);
/** Toutes les origines admises. */
export const TAG_SOURCES: TagSource[] = Object.values(TagSource);
/** Toutes les cibles de rattachement admises. */
export const ATTACHMENT_TARGET_TYPES: TagTargetType[] =
  Object.values(TagTargetType);

/**
 * Statuts de revue (dimension REVIEW_STATUS). Ils sont fixés par la convention
 * et non par le schéma, car `tag_value` reste une chaîne validée par les
 * définitions du projet.
 */
export const REVIEW_STATUS_VALUES = [
  'A_EXAMINER',
  'A_CONFIRMER',
  'VALIDE',
  'REJETE',
] as const;
export type ReviewStatus = (typeof REVIEW_STATUS_VALUES)[number];

/** Le LLM ne peut produire que ces deux statuts (convention §3.4). */
export const LLM_ALLOWED_REVIEW_STATUSES: ReviewStatus[] = [
  'A_EXAMINER',
  'A_CONFIRMER',
];

/**
 * Forme canonique de comparaison d'une valeur d'étiquette : minuscules, sans
 * accents, ponctuation remplacée par des espaces. Elle sert à comparer une
 * proposition aux valeurs/alias d'une `ProjectTagDefinition`.
 */
export function normalizeTagValue(value: string | null | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Définition projet minimale nécessaire à la résolution d'une étiquette. */
export interface ProjectTagDefinitionLike {
  /** Identifiant de la définition (renseigné pour la FK composite). */
  id?: string;
  projectId: string;
  dimension: TagDimension;
  value: string;
  normalizedValue?: string | null;
  aliases?: string[] | null;
  isActive?: boolean;
}

/**
 * Résout une valeur (ou un alias) vers la définition canonique du **même
 * projet** et de la **même dimension**. Une définition inactive est ignorée.
 * Retourne `null` si aucune définition ne correspond.
 */
export function resolveTagDefinition(
  definitions: ProjectTagDefinitionLike[],
  projectId: string,
  dimension: TagDimension,
  candidate: string,
): ProjectTagDefinitionLike | null {
  const normalizedCandidate = normalizeTagValue(candidate);
  if (!normalizedCandidate) return null;

  return (
    definitions.find((definition) => {
      if (definition.projectId !== projectId) return false;
      if (definition.dimension !== dimension) return false;
      if (definition.isActive === false) return false;

      const canonical = normalizeTagValue(
        definition.normalizedValue || definition.value,
      );
      if (canonical === normalizedCandidate) return true;

      return (definition.aliases || []).some(
        (alias) => normalizeTagValue(alias) === normalizedCandidate,
      );
    }) || null
  );
}

export interface TagValidationIssue {
  field: string;
  code: string;
  message: string;
}

export interface TagProposalInput {
  dimension: TagDimension;
  tagValue: string;
  targetType?: TagTargetType | null;
  targetId?: string | null;
  confidence?: number;
  source?: TagSource;
  validated?: boolean;
  justification?: string | null;
}

export interface TagValidationOptions {
  /** Projet de l'étiquette : indispensable pour résoudre une définition. */
  projectId?: string;
  /** Définitions du projet (déjà filtrées ou non : le projet est re-vérifié). */
  definitions?: ProjectTagDefinitionLike[];
  /** Si vrai, une valeur absente des définitions est refusée. */
  requireDefinition?: boolean;
}

export interface TagValidationResult {
  valid: boolean;
  issues: TagValidationIssue[];
  /** Forme canonique de comparaison de la valeur proposée. */
  normalizedValue: string;
  /** Valeur canonique de la définition trouvée (alias résolu), sinon `null`. */
  canonicalValue: string | null;
  definition: ProjectTagDefinitionLike | null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Valide une proposition d'étiquette avant persistance. Ne corrige jamais
 * silencieusement : elle renvoie les problèmes et, si une définition existe,
 * la valeur canonique à enregistrer.
 */
export function validateTagProposal(
  input: TagProposalInput,
  options: TagValidationOptions = {},
): TagValidationResult {
  const issues: TagValidationIssue[] = [];
  const dimension = input?.dimension;
  const tagValue = String(input?.tagValue ?? '').trim();
  const normalizedValue = normalizeTagValue(tagValue);
  const source = input?.source ?? TagSource.LLM;
  const confidence =
    input?.confidence === undefined || input?.confidence === null
      ? 0
      : input.confidence;
  const targetId = String(input?.targetId ?? '').trim();
  const targetType = input?.targetType ?? null;

  if (!TAG_DIMENSIONS.includes(dimension)) {
    issues.push({
      field: 'dimension',
      code: 'DIMENSION_INVALID',
      message: `Dimension inconnue : ${String(dimension)}`,
    });
  }

  if (!normalizedValue) {
    issues.push({
      field: 'tagValue',
      code: 'TAG_VALUE_EMPTY',
      message: 'La valeur de l’étiquette ne peut pas être vide.',
    });
  }

  if (!TAG_SOURCES.includes(source)) {
    issues.push({
      field: 'source',
      code: 'SOURCE_INVALID',
      message: `Origine inconnue : ${String(source)}`,
    });
  }

  if (!isFiniteNumber(confidence) || confidence < 0 || confidence > 1) {
    issues.push({
      field: 'confidence',
      code: 'CONFIDENCE_RANGE',
      message: 'La confiance doit être un nombre fini entre 0 et 1.',
    });
  }

  if (dimension === TagDimension.ATTACHMENT) {
    if (!targetType || !ATTACHMENT_TARGET_TYPES.includes(targetType)) {
      issues.push({
        field: 'targetType',
        code: 'ATTACHMENT_TARGET_TYPE_REQUIRED',
        message:
          'La dimension ATTACHMENT exige un targetType (OBJECTIF, AXE, HYPOTHESE ou QUESTION).',
      });
    }
    if (!targetId) {
      issues.push({
        field: 'targetId',
        code: 'ATTACHMENT_TARGET_ID_REQUIRED',
        message: 'La dimension ATTACHMENT exige un targetId non vide.',
      });
    }
  } else {
    if (targetType) {
      issues.push({
        field: 'targetType',
        code: 'TARGET_TYPE_NOT_ALLOWED',
        message:
          'targetType n’est autorisé que pour la dimension ATTACHMENT.',
      });
    }
    if (targetId) {
      issues.push({
        field: 'targetId',
        code: 'TARGET_ID_NOT_ALLOWED',
        message: 'targetId n’est autorisé que pour la dimension ATTACHMENT.',
      });
    }
  }

  if (dimension === TagDimension.REVIEW_STATUS && normalizedValue) {
    const matchingStatus = REVIEW_STATUS_VALUES.find(
      (status) => normalizeTagValue(status) === normalizedValue,
    );
    if (!matchingStatus) {
      issues.push({
        field: 'tagValue',
        code: 'REVIEW_STATUS_INVALID',
        message: `Statut de revue inconnu : ${tagValue}`,
      });
    } else if (
      source === TagSource.LLM &&
      !LLM_ALLOWED_REVIEW_STATUSES.includes(matchingStatus)
    ) {
      issues.push({
        field: 'tagValue',
        code: 'LLM_REVIEW_STATUS_FORBIDDEN',
        message:
          'Le LLM ne peut produire que A_EXAMINER ou A_CONFIRMER, jamais VALIDE ni REJETE.',
      });
    }
  }

  if (source === TagSource.LLM && input?.validated === true) {
    issues.push({
      field: 'validated',
      code: 'LLM_CANNOT_VALIDATE',
      message: 'Une étiquette proposée par le LLM ne peut pas être validée par le LLM.',
    });
  }

  let definition: ProjectTagDefinitionLike | null = null;
  if (options.definitions && options.definitions.length > 0) {
    if (!options.projectId) {
      issues.push({
        field: 'projectId',
        code: 'PROJECT_REQUIRED',
        message:
          'Un projectId est requis pour résoudre une étiquette dans les définitions du projet.',
      });
    } else {
      definition = resolveTagDefinition(
        options.definitions,
        options.projectId,
        dimension,
        tagValue,
      );
    }
  }

  if (options.requireDefinition && !definition) {
    issues.push({
      field: 'tagValue',
      code: 'DEFINITION_NOT_FOUND',
      message: `Valeur non autorisée pour la dimension ${String(dimension)} dans ce projet.`,
    });
  }

  return {
    valid: issues.length === 0,
    issues,
    normalizedValue,
    canonicalValue: definition ? definition.value : null,
    definition,
  };
}

export interface EvidenceOffsetsInput {
  paragraphIndex?: number | null;
  charStart?: number | null;
  charEnd?: number | null;
  pageNumber?: number | null;
}

export interface EvidenceOffsets {
  paragraphIndex: number | null;
  charStart: number | null;
  charEnd: number | null;
  pageNumber: number | null;
}

export interface EvidenceOffsetsResult {
  valid: boolean;
  issues: TagValidationIssue[];
  offsets: EvidenceOffsets;
}

const OFFSET_FIELDS = [
  'paragraphIndex',
  'charStart',
  'charEnd',
] as const;

/**
 * Valide les offsets d'une preuve avant persistance :
 * - les trois offsets de paragraphe sont tous absents (preuve historique) ou
 *   tous présents et cohérents ;
 * - `charEnd > charStart` et les positions sont positives ou nulles ;
 * - `pageNumber` est absent ou >= 1 (aucune page inventée).
 */
export function validateEvidenceOffsets(
  input: EvidenceOffsetsInput = {},
): EvidenceOffsetsResult {
  const issues: TagValidationIssue[] = [];
  const raw: EvidenceOffsets = {
    paragraphIndex: input.paragraphIndex ?? null,
    charStart: input.charStart ?? null,
    charEnd: input.charEnd ?? null,
    pageNumber: input.pageNumber ?? null,
  };

  const present = OFFSET_FIELDS.filter(
    (field) => raw[field] !== null && raw[field] !== undefined,
  );

  if (present.length > 0 && present.length < OFFSET_FIELDS.length) {
    issues.push({
      field: 'offsets',
      code: 'OFFSETS_PARTIAL',
      message:
        'Les offsets de paragraphe doivent être tous présents ou tous absents.',
    });
  }

  for (const field of OFFSET_FIELDS) {
    const value = raw[field];
    if (value === null || value === undefined) continue;
    if (!Number.isInteger(value) || value < 0) {
      issues.push({
        field,
        code: 'OFFSET_INVALID',
        message: `${field} doit être un entier positif ou nul.`,
      });
    }
  }

  if (
    Number.isInteger(raw.charStart) &&
    Number.isInteger(raw.charEnd) &&
    (raw.charEnd as number) <= (raw.charStart as number)
  ) {
    issues.push({
      field: 'charEnd',
      code: 'OFFSET_RANGE',
      message: 'charEnd doit être strictement supérieur à charStart.',
    });
  }

  if (
    raw.pageNumber !== null &&
    raw.pageNumber !== undefined &&
    (!Number.isInteger(raw.pageNumber) || raw.pageNumber < 1)
  ) {
    issues.push({
      field: 'pageNumber',
      code: 'PAGE_NUMBER_INVALID',
      message: 'pageNumber doit être un entier >= 1, ou absent.',
    });
  }

  return { valid: issues.length === 0, issues, offsets: raw };
}
