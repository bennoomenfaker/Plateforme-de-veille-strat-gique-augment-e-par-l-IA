/**
 * Snapshot d'auditabilité versionné, construit par le serveur (D19(b)/D18, N17).
 *
 * Le champ client `config_snapshot` est refusé : il n'est pas une source
 * fiable. Ce snapshot est une reproduction **lisible** des entrées appliquées
 * par une évaluation ; il n'est ni un score ni un agrégat, et il n'emporte
 * aucune sortie calculée (statut, score, rationales, ancrages, signaux).
 *
 * Stockage : colonne additive `config_snapshot_v2` (jsonb), proposée mais non
 * appliquée dans ce lot. La colonne historique `config_snapshot` reste en
 * lecture seule, sans réécriture rétroactive (D11).
 */
import { CurrencyProfile } from './craap-currency-profiles';
import { CraapEvaluationOriginValue } from './craap.types';
import {
  CraapFingerprintInput,
  currencyThresholdsHash,
} from './craap-fingerprint';

/** Version du schéma interne du snapshot. Toute évolution doit l'incrémenter. */
export const CRAAP_CONFIG_SNAPSHOT_VERSION = 1;

export interface CraapConfigSnapshot {
  snapshot_version: number;
  project_id: string;
  processed_item_id: string;
  document_hash: string | null;
  published_at: string | null;
  monitoring_type: string;
  currency_profile: {
    name: string;
    version: string;
    thresholds_hash: string;
    fresh_max_months: number;
    review_max_months: number | null;
  };
  temporal_key: string;
  qualification: {
    id: string | null;
    decision: string | null;
    config_hash: string | null;
    config_version: number | null;
    evaluated_at: string | null;
  };
  ruleset_version: string;
  origin: CraapEvaluationOriginValue;
  operation_id: string | null;
  input_fingerprint: string;
}

export interface BuildCraapConfigSnapshotInput extends CraapFingerprintInput {
  profile: CurrencyProfile;
  fingerprint: string;
}

/**
 * Construit le snapshot serveur. Tous les champs sont des scalaires ou des
 * objets plats de scalaires : aucune métadonnée de vérification d'ancrage,
 * aucune sortie de moteur, aucune horloge d'exécution.
 */
export function buildCraapConfigSnapshot(
  input: BuildCraapConfigSnapshotInput,
): CraapConfigSnapshot {
  return {
    snapshot_version: CRAAP_CONFIG_SNAPSHOT_VERSION,
    project_id: input.projectId,
    processed_item_id: input.processedItemId,
    document_hash: input.documentHash ?? null,
    published_at: input.publishedAt ?? null,
    monitoring_type: input.monitoringType,
    currency_profile: {
      name: input.currencyProfileName,
      version: input.currencyProfileVersion,
      thresholds_hash: input.thresholdsHash || currencyThresholdsHash(input.profile),
      fresh_max_months: input.profile.freshMaxMonths,
      review_max_months: input.profile.reviewMaxMonths,
    },
    temporal_key: input.temporalKey,
    qualification: {
      id: input.qualificationId ?? null,
      decision: input.qualificationDecision ?? null,
      config_hash: input.qualificationConfigHash ?? null,
      config_version: input.qualificationConfigVersion ?? null,
      evaluated_at: input.qualificationEvaluatedAt ?? null,
    },
    ruleset_version: input.rulesetVersion,
    origin: input.origin,
    operation_id: input.operationId ?? null,
    input_fingerprint: input.fingerprint,
  };
}
