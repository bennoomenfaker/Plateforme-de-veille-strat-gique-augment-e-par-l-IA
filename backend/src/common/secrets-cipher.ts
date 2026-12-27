/**
 * Prototype isolé de chiffrement des secrets de sources API (Phase D2).
 *
 * Aucune intégration aux données réelles, aucune migration, aucun backfill :
 * ce service est volontairement indépendant de Prisma et des contrôleurs.
 * Il servira de base à D3/D4 après autorisation explicite.
 *
 * Format : AES-256-GCM, IV 12 octets aléatoires, AuthTag 16 octets,
 * AAD = `veille:source-secret:${sourceId}`, enveloppe JSON versionnée.
 * La clé maîtresse n'est jamais stockée dans l'enveloppe ni journalisée.
 */

import * as crypto from 'crypto';

export const ENVELOPE_VERSION = 1;
export const IV_BYTES = 12;
export const TAG_BYTES = 16;
export const KEY_BYTES = 32;
export const DEFAULT_MAX_PLAINTEXT_BYTES = 8192;
export const AAD_PREFIX = 'veille:source-secret:';

export type SecretsErrorCode =
  | 'KEY_MISSING'
  | 'KEY_INVALID'
  | 'KID_UNKNOWN'
  | 'ENVELOPE_INVALID'
  | 'VERSION_UNSUPPORTED'
  | 'IV_INVALID'
  | 'TAG_INVALID'
  | 'AUTH_FAILED'
  | 'SOURCE_ID_INVALID'
  | 'PLAINTEXT_INVALID'
  | 'PLAINTEXT_TOO_LARGE';

export class SecretsError extends Error {
  constructor(
    public readonly code: SecretsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SecretsError';
  }
}

export interface SecretEnvelope {
  v: 1;
  kid: string;
  iv: string; // base64, 12 octets
  tag: string; // base64, 16 octets
  ct: string; // base64
}

export interface SecretsKeyring {
  activeKid: string;
  keys: Record<string, Buffer>;
}

export interface SecretPayload {
  apiKey?: string;
  apiHeaders?: Record<string, string>;
}

const ENVELOPE_KEYS = new Set(['v', 'kid', 'iv', 'tag', 'ct']);
const KID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SOURCE_ID_RE = /^[A-Za-z0-9_.:-]{1,256}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const HEX_RE = /^[0-9a-fA-F]+$/;

/** Parse une clé de 32 octets : base64 (référence) ou hexadécimal (64 caractères). */
export function parseMasterKey(raw: unknown): Buffer {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new SecretsError(
      'KEY_MISSING',
      'Clé maîtresse absente : VEILLE_SECRETS_MASTER_KEY doit être définie',
    );
  }
  const value = raw.trim();
  let key: Buffer | null = null;
  if (HEX_RE.test(value) && value.length === KEY_BYTES * 2) {
    key = Buffer.from(value, 'hex');
  } else if (BASE64_RE.test(value) && value.length <= 48) {
    const decoded = Buffer.from(value, 'base64');
    if (decoded.toString('base64') === value) key = decoded;
  }
  if (!key || key.length !== KEY_BYTES) {
    throw new SecretsError(
      'KEY_INVALID',
      'Clé maîtresse invalide : 32 octets attendus (base64 ou 64 caractères hex)',
    );
  }
  return key;
}

function validateKid(kid: unknown, code: SecretsErrorCode, message: string): string {
  if (typeof kid !== 'string' || !KID_RE.test(kid)) {
    throw new SecretsError(code, message);
  }
  return kid;
}

function decodeBase64(
  value: unknown,
  code: SecretsErrorCode,
  message: string,
  expectedBytes?: number,
): Buffer {
  if (
    typeof value !== 'string' ||
    !value ||
    !BASE64_RE.test(value) ||
    value.length % 4 !== 0 ||
    Buffer.from(value, 'base64').toString('base64') !== value
  ) {
    throw new SecretsError(code, message);
  }
  const buf = Buffer.from(value, 'base64');
  if (expectedBytes !== undefined && buf.length !== expectedBytes) {
    throw new SecretsError(code, message);
  }
  return buf;
}

/**
 * Charge le keyring depuis l'environnement (fail-closed).
 *
 * - `VEILLE_SECRETS_MASTER_KEY` : clé active (32 octets, base64 ou hex).
 * - `VEILLE_SECRETS_ACTIVE_KID` : `kid` de la clé active (défaut `k2026-12`).
 * - `VEILLE_SECRETS_KEYRING` (optionnel, rotation) : JSON
 *   `{"kid-ancien":"<base64 32 octets>", ...}` pour déchiffrer les enveloppes
 *   historiques. La clé active prévaut toujours sur une entrée du même `kid`.
 */
export function loadKeyringFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): SecretsKeyring {
  const activeKey = parseMasterKey(env.VEILLE_SECRETS_MASTER_KEY);
  const activeKid = validateKid(
    env.VEILLE_SECRETS_ACTIVE_KID ?? 'k2026-12',
    'KEY_INVALID',
    'VEILLE_SECRETS_ACTIVE_KID invalide',
  );
  const keys: Record<string, Buffer> = {};

  if (env.VEILLE_SECRETS_KEYRING) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(env.VEILLE_SECRETS_KEYRING);
    } catch {
      throw new SecretsError(
        'KEY_INVALID',
        'VEILLE_SECRETS_KEYRING n’est pas un JSON valide',
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new SecretsError(
        'KEY_INVALID',
        'VEILLE_SECRETS_KEYRING doit être un objet kid → clé',
      );
    }
    for (const [kid, raw] of Object.entries(parsed)) {
      if (!KID_RE.test(kid)) {
        throw new SecretsError('KEY_INVALID', 'kid invalide dans le keyring');
      }
      keys[kid] = parseMasterKey(raw);
    }
  }

  keys[activeKid] = activeKey;
  return { activeKid, keys };
}

export class SecretsCipher {
  private readonly keyring: SecretsKeyring;
  private readonly maxPlaintextBytes: number;

  constructor(
    keyring: SecretsKeyring,
    options: { maxPlaintextBytes?: number } = {},
  ) {
    if (!keyring || !KID_RE.test(keyring.activeKid)) {
      throw new SecretsError('KEY_INVALID', 'Keyring invalide');
    }
    const activeKey = keyring.keys?.[keyring.activeKid];
    if (!Buffer.isBuffer(activeKey) || activeKey.length !== KEY_BYTES) {
      throw new SecretsError(
        'KEY_INVALID',
        'Clé active absente ou de mauvaise longueur',
      );
    }
    for (const [kid, key] of Object.entries(keyring.keys ?? {})) {
      if (!KID_RE.test(kid) || !Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
        throw new SecretsError(
          'KEY_INVALID',
          'Clé de keyring absente ou de mauvaise longueur',
        );
      }
    }
    this.keyring = {
      activeKid: keyring.activeKid,
      keys: { ...keyring.keys },
    };
    this.maxPlaintextBytes = options.maxPlaintextBytes ?? DEFAULT_MAX_PLAINTEXT_BYTES;
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): SecretsCipher {
    return new SecretsCipher(loadKeyringFromEnv(env));
  }

  get activeKid(): string {
    return this.keyring.activeKid;
  }

  hasKid(kid: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.keyring.keys, kid);
  }

  static aadForSource(sourceId: unknown): Buffer {
    if (
      typeof sourceId !== 'string' ||
      !SOURCE_ID_RE.test(sourceId.trim())
    ) {
      throw new SecretsError(
        'SOURCE_ID_INVALID',
        'Identifiant de source invalide pour la AAD',
      );
    }
    return Buffer.from(`${AAD_PREFIX}${sourceId.trim()}`, 'utf8');
  }

  encrypt(plaintext: string, sourceId: string): SecretEnvelope {
    const aad = SecretsCipher.aadForSource(sourceId);
    if (typeof plaintext !== 'string') {
      throw new SecretsError('PLAINTEXT_INVALID', 'Secret à chiffrer invalide');
    }
    const payload = Buffer.from(plaintext, 'utf8');
    if (payload.length === 0) {
      throw new SecretsError('PLAINTEXT_INVALID', 'Secret à chiffrer vide');
    }
    if (payload.length > this.maxPlaintextBytes) {
      throw new SecretsError(
        'PLAINTEXT_TOO_LARGE',
        'Secret à chiffrer au-delà de la taille maximale autorisée',
      );
    }

    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(
      'aes-256-gcm',
      this.keyring.keys[this.keyring.activeKid],
      iv,
    );
    cipher.setAAD(aad);
    const ct = Buffer.concat([cipher.update(payload), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
      v: ENVELOPE_VERSION,
      kid: this.keyring.activeKid,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ct: ct.toString('base64'),
    };
  }

  decrypt(envelope: unknown, sourceId: string): string {
    const aad = SecretsCipher.aadForSource(sourceId);
    const env = validateEnvelope(envelope, this.maxPlaintextBytes);
    const key = this.keyring.keys[env.kid];
    if (!key) {
      throw new SecretsError('KID_UNKNOWN', 'Aucune clé disponible pour ce kid');
    }
    const iv = decodeBase64(
      env.iv,
      'IV_INVALID',
      'IV invalide dans l’enveloppe',
      IV_BYTES,
    );
    const tag = decodeBase64(
      env.tag,
      'TAG_INVALID',
      'AuthTag invalide dans l’enveloppe',
      TAG_BYTES,
    );
    const ct = decodeBase64(
      env.ct,
      'ENVELOPE_INVALID',
      'Ciphertext invalide dans l’enveloppe',
    );
    if (ct.length === 0 || ct.length > this.maxPlaintextBytes + TAG_BYTES + 1024) {
      throw new SecretsError(
        'ENVELOPE_INVALID',
        'Taille de ciphertext hors limites',
      );
    }

    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
      return plain.toString('utf8');
    } catch {
      // GCM ne distingue pas AAD erronée, tag altéré et ciphertext altéré :
      // message générique sans fuite de clé, de chiffrat ni de secret.
      throw new SecretsError(
        'AUTH_FAILED',
        'Échec d’authentification GCM (AAD, AuthTag ou ciphertext invalide)',
      );
    }
  }

  /** Rechiffre une enveloppe avec la clé active sans supprimer l'ancien kid. */
  rotate(envelope: unknown, sourceId: string): SecretEnvelope {
    const plaintext = this.decrypt(envelope, sourceId);
    return this.encrypt(plaintext, sourceId);
  }
}

function validateEnvelope(
  envelope: unknown,
  maxPlaintextBytes: number,
): SecretEnvelope {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    throw new SecretsError('ENVELOPE_INVALID', 'Enveloppe invalide');
  }
  const env = envelope as Record<string, unknown>;
  const keys = Object.keys(env);
  if (
    keys.length !== ENVELOPE_KEYS.size ||
    keys.some((key) => !ENVELOPE_KEYS.has(key))
  ) {
    throw new SecretsError('ENVELOPE_INVALID', 'Enveloppe invalide');
  }
  if (env.v !== ENVELOPE_VERSION) {
    throw new SecretsError(
      'VERSION_UNSUPPORTED',
      'Version d’enveloppe non supportée',
    );
  }
  const kid = validateKid(
    env.kid,
    'ENVELOPE_INVALID',
    'Identifiant de clé invalide dans l’enveloppe',
  );
  for (const field of ['iv', 'tag', 'ct']) {
    if (
      typeof env[field] !== 'string' ||
      !BASE64_RE.test(env[field] as string) ||
      (env[field] as string).length > (maxPlaintextBytes + 4096) * 2
    ) {
      throw new SecretsError('ENVELOPE_INVALID', 'Enveloppe invalide');
    }
  }
  return {
    v: ENVELOPE_VERSION,
    kid,
    iv: env.iv as string,
    tag: env.tag as string,
    ct: env.ct as string,
  };
}

export function encryptSecretPayload(
  cipher: SecretsCipher,
  payload: SecretPayload,
  sourceId: string,
): SecretEnvelope {
  return cipher.encrypt(JSON.stringify(payload), sourceId);
}

export function decryptSecretPayload(
  cipher: SecretsCipher,
  envelope: unknown,
  sourceId: string,
): SecretPayload {
  const parsed = JSON.parse(cipher.decrypt(envelope, sourceId));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SecretsError('PLAINTEXT_INVALID', 'Payload de secret invalide');
  }
  return parsed as SecretPayload;
}
