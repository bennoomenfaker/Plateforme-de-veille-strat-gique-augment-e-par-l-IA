/**
 * Résolution des secrets API des sources de collecte.
 *
 * Les secrets (`api_key`, `api_headers`) sont chiffrés au repos avec
 * `secrets-cipher.ts` (AES-256-GCM, AAD liée à l'identifiant de la source)
 * et stockés sous `metadata.api_secret_encrypted`. Les anciennes valeurs en
 * clair restent lues tant qu'elles n'ont pas été migrées par une écriture.
 * Aucune fonction de ce module ne journalise ni ne retourne de secret.
 */
import {
  SecretsCipher,
  SecretEnvelope,
  SecretPayload,
  decryptSecretPayload,
  encryptSecretPayload,
} from './secrets-cipher';

export const SECRET_ENVELOPE_KEY = 'api_secret_encrypted';

/** Vrai lorsque l'application tourne en production (`NODE_ENV=production`). */
export function isProductionEnv(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.NODE_ENV === 'production';
}

/** Charge le chiffreur depuis l'environnement ; `null` si non configuré. */
export function resolveSecretsCipher(): SecretsCipher | null {
  try {
    return SecretsCipher.fromEnv();
  } catch {
    return null;
  }
}

/**
 * Garde fail-closed pour l'écriture d'un secret API.
 *
 * En production, le chiffrement au repos est obligatoire : si le chiffreur
 * est absent (clé absente ou invalide), l'écriture doit être refusée plutôt
 * que de retomber sur un stockage en clair. Hors production, le repli
 * historique en clair est conservé pour ne pas bloquer le développement.
 */
export function assertSecretsCipherForWrite(
  cipher: SecretsCipher | null,
  env: NodeJS.ProcessEnv = process.env,
): SecretsCipher | null {
  if (!cipher && isProductionEnv(env)) {
    throw new Error(
      'Chiffrement des secrets API non configuré en production : VEILLE_SECRETS_MASTER_KEY absente ou invalide',
    );
  }
  return cipher;
}

export function isSecretEnvelope(value: unknown): value is SecretEnvelope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const env = value as Record<string, unknown>;
  return (
    env.v === 1 &&
    typeof env.kid === 'string' &&
    typeof env.iv === 'string' &&
    typeof env.tag === 'string' &&
    typeof env.ct === 'string'
  );
}

export function encryptApiSecret(
  cipher: SecretsCipher,
  sourceId: string,
  payload: SecretPayload,
): SecretEnvelope {
  return encryptSecretPayload(cipher, payload, sourceId);
}

export function decryptApiSecret(
  cipher: SecretsCipher,
  envelope: unknown,
  sourceId: string,
): SecretPayload {
  return decryptSecretPayload(cipher, envelope, sourceId);
}

/** Retire les secrets en clair d'un objet metadata (copie superficielle). */
export function stripPlaintextSecrets(
  metadata: Record<string, any>,
): Record<string, any> {
  const { api_key: _apiKey, api_headers: _apiHeaders, ...rest } = metadata ?? {};
  return rest;
}

/** Indique si un secret est configuré (enveloppe chiffrée ou valeur héritée). */
export function hasConfiguredSecret(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return false;
  }
  const meta = metadata as Record<string, any>;
  if (isSecretEnvelope(meta[SECRET_ENVELOPE_KEY])) return true;
  if (typeof meta.api_key === 'string' && meta.api_key.trim()) return true;
  const headers = meta.api_headers;
  return Boolean(
    headers &&
      typeof headers === 'object' &&
      !Array.isArray(headers) &&
      Object.keys(headers).length > 0,
  );
}
