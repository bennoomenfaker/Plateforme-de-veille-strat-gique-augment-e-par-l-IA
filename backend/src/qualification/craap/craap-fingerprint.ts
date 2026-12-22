/**
 * Empreinte d'entrées CRAAP calculée côté serveur (C3, D9/N7, D19(a)/N1, N8).
 *
 * Pur : aucune I/O, aucun accès à la base, aucun appel LLM. Toutes les valeurs
 * sont lues par le service dans la transaction d'écriture puis passées ici.
 *
 * Format : `<namespace>:sha256:<64 hex>` — `sha256Canonical` renvoie du hex
 * nu ; l'enveloppe `sha256:` puis le namespace sont ajoutés ici (N8a).
 *
 * L'empreinte identifie des **entrées**, jamais des sorties : statuts, scores,
 * rationales, ancrages, limitations, `unknowns`, signaux et bandeau sont
 * exclus. L'identité de l'opération (D19) fait partie des entrées afin que deux
 * corrections successives `A → B → C` soient distinctes, tandis que le rejeu
 * de la même opération reste idempotent.
 */
import { CURRENCY_PROFILES_VERSION, CurrencyProfile } from './craap-currency-profiles';
import { CraapEvaluationOriginValue } from './craap.types';
import { sha256Canonical } from '../config-canonicalizer';

const MS_PER_DAY = 86_400_000;
const DAYS_PER_MONTH = 30.4375;
const FUTURE_TOLERANCE_MS = MS_PER_DAY;

/** Conversions origine d'évaluation → namespace d'empreinte (D9 + N7). */
export const CRAAP_FINGERPRINT_NAMESPACES: Record<CraapEvaluationOriginValue, string> = {
  PROPOSED_RULE: 'rule',
  PROPOSED_LLM: 'llm',
  PROPOSED_MIXED: 'mixed',
  HUMAN_CORRECTION: 'human',
};

export interface CraapFingerprintInput {
  projectId: string;
  processedItemId: string;
  /** `RawItem.hash`, ou empreinte documentaire de repli déterministe. */
  documentHash: string | null;
  /** `ProcessedItem.published_at` en ISO UTC ; jamais `processed_at`/`fetched_at`. */
  publishedAt: string | null;
  /** `Project.monitoring_type` — entrée obligatoire, y compris pour DEFAULT. */
  monitoringType: string;
  currencyProfileName: string;
  currencyProfileVersion: string;
  thresholdsHash: string;
  /** Dernière frontière temporelle atteinte, dérivée d'une seule `referenceDate`. */
  temporalKey: string;
  qualificationId: string | null;
  qualificationDecision: string | null;
  qualificationConfigHash: string | null;
  qualificationConfigVersion: number | null;
  qualificationEvaluatedAt: string | null;
  rulesetVersion: string;
  /** Origine imposée par le serveur, jamais lue du payload client. */
  origin: CraapEvaluationOriginValue;
  /**
   * Identité de l'opération : `origin_evaluation_id` pour `HUMAN_CORRECTION`,
   * `execution_id` serveur pour `PROPOSED_LLM`/`PROPOSED_MIXED`. Absente pour
   * `PROPOSED_RULE` (déterministe par les seules entrées documentaires).
   */
  operationId?: string | null;
}

export function currencyThresholdsHash(profile: CurrencyProfile): string {
  return sha256Canonical({
    freshMaxMonths: profile.freshMaxMonths,
    reviewMaxMonths: profile.reviewMaxMonths,
  });
}

function isoOrNull(
  value: Date | string | number | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/**
 * Clé temporelle bornée : dernière frontière atteinte à partir d'une **seule**
 * `referenceDate` partagée avec le calcul (N8b). Trois valeurs par profil au
 * plus, aucune horloge interne, aucun bandeau résultant, aucune date brute.
 */
export function deriveCurrencyTemporalKey(input: {
  publishedAt: Date | string | null | undefined;
  profile: CurrencyProfile;
  referenceDate: Date | string;
}): string {
  const published = isoOrNull(input.publishedAt);
  if (published === null) {
    return input.publishedAt === null || input.publishedAt === undefined
      ? 'NO_PUBLISHED_AT'
      : 'INVALID_PUBLISHED_AT';
  }
  const reference = isoOrNull(input.referenceDate);
  if (reference === null) return 'INVALID_REFERENCE_DATE';

  const publishedMs = new Date(published).getTime();
  const referenceMs = new Date(reference).getTime();
  if (referenceMs - publishedMs < -FUTURE_TOLERANCE_MS) return 'FUTURE_PUBLISHED_AT';

  const freshBoundaryMs = publishedMs + input.profile.freshMaxMonths * DAYS_PER_MONTH * MS_PER_DAY;
  const reviewBoundaryMs =
    input.profile.reviewMaxMonths === null
      ? freshBoundaryMs
      : publishedMs + input.profile.reviewMaxMonths * DAYS_PER_MONTH * MS_PER_DAY;

  // Mêmes comparaisons que `computeCurrencyDimension` (engine.ts:196-205).
  if (referenceMs <= freshBoundaryMs) return `boundary:published_at:${published}`;
  if (referenceMs <= reviewBoundaryMs) return `boundary:fresh:${isoOrNull(freshBoundaryMs)}`;
  return `boundary:review:${isoOrNull(reviewBoundaryMs)}`;
}

/** Construit le payload scalaire d'empreinte (aucun tableau, aucun objet imbriqué). */
export function buildCraapFingerprintPayload(
  input: CraapFingerprintInput,
): Record<string, string | number | null> {
  const namespace = CRAAP_FINGERPRINT_NAMESPACES[input.origin];
  if (!namespace) {
    throw new Error(`Origine CRAAP inconnue pour l'empreinte : ${String(input.origin)}`);
  }

  if (input.origin === 'HUMAN_CORRECTION' && !input.operationId) {
    throw new Error('Une correction humaine exige origin_evaluation_id (identité de l\'opération)');
  }
  if (input.origin === 'PROPOSED_RULE' && input.operationId) {
    throw new Error('PROPOSED_RULE est déterministe : aucune identité d\'opération');
  }

  return {
    project_id: input.projectId,
    processed_item_id: input.processedItemId,
    document_hash: input.documentHash ?? null,
    published_at: input.publishedAt ?? null,
    monitoring_type: input.monitoringType,
    currency_profile_name: input.currencyProfileName,
    currency_profile_version: input.currencyProfileVersion || CURRENCY_PROFILES_VERSION,
    thresholds_hash: input.thresholdsHash,
    temporal_key: input.temporalKey,
    qualification_id: input.qualificationId ?? null,
    qualification_decision: input.qualificationDecision ?? null,
    qualification_config_hash: input.qualificationConfigHash ?? null,
    qualification_config_version: input.qualificationConfigVersion ?? null,
    qualification_evaluated_at: input.qualificationEvaluatedAt ?? null,
    ruleset_version: input.rulesetVersion,
    origin: input.origin,
    operation_id: input.operationId ?? null,
  };
}

/** Empreinte finale au format `<namespace>:sha256:<64 hex>`. */
export function computeCraapInputFingerprint(input: CraapFingerprintInput): string {
  const namespace = CRAAP_FINGERPRINT_NAMESPACES[input.origin];
  const digest = sha256Canonical(buildCraapFingerprintPayload(input));
  return `${namespace}:sha256:${digest}`;
}
