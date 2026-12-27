import * as crypto from 'crypto';
import {
  DEFAULT_MAX_PLAINTEXT_BYTES,
  ENVELOPE_VERSION,
  IV_BYTES,
  KEY_BYTES,
  TAG_BYTES,
  SecretsCipher,
  SecretsError,
  decryptSecretPayload,
  encryptSecretPayload,
  loadKeyringFromEnv,
  parseMasterKey,
} from '../secrets-cipher';
import {
  REDACTED,
  describeConnectorError,
  sanitizeForLog,
} from '../sanitize-error';

/** Clés fictives de 32 octets, uniquement pour ces tests : jamais de clé de production. */
const KEY_OLD = Buffer.alloc(KEY_BYTES, 0xaa).toString('base64');
const KEY_NEW = Buffer.alloc(KEY_BYTES, 0xbb).toString('base64');
const KEY_OTHER = Buffer.alloc(KEY_BYTES, 0xcc).toString('base64');
const SOURCE_ID = 'src-p0d2-0001';
const SECRET = 'FAKE_SECRET_P0D2_7ac1e93b';

function cipherWithOldAndNew() {
  return new SecretsCipher({
    activeKid: 'kid-new',
    keys: {
      'kid-old': parseMasterKey(KEY_OLD),
      'kid-new': parseMasterKey(KEY_NEW),
    },
  });
}

function expectSecretsErrorCode(fn: () => unknown, code: string) {
  try {
    fn();
    throw new Error('Une erreur contrôlée était attendue');
  } catch (err) {
    expect(err).toBeInstanceOf(SecretsError);
    expect((err as SecretsError).code).toBe(code);
    const message = (err as Error).message;
    expect(message).not.toContain(KEY_OLD);
    expect(message).not.toContain(KEY_NEW);
    expect(message).not.toContain(SECRET);
  }
}

describe('D2 — enveloppe AES-256-GCM isolée', () => {
  it('chiffre en une enveloppe versionnée valide sans y stocker la clé', () => {
    const cipher = cipherWithOldAndNew();
    const env = cipher.encrypt(SECRET, SOURCE_ID);

    expect(env.v).toBe(ENVELOPE_VERSION);
    expect(env.kid).toBe('kid-new');
    expect(Buffer.from(env.iv, 'base64')).toHaveLength(IV_BYTES);
    expect(Buffer.from(env.tag, 'base64')).toHaveLength(TAG_BYTES);
    expect(Buffer.from(env.ct, 'base64').length).toBeGreaterThan(0);
    expect(Object.keys(env).sort()).toEqual(['ct', 'iv', 'kid', 'tag', 'v']);
    expect(JSON.stringify(env)).not.toContain(KEY_NEW);
    expect(JSON.stringify(env)).not.toContain(SECRET);
  });

  it('déchiffre le secret original', () => {
    const cipher = cipherWithOldAndNew();
    expect(cipher.decrypt(cipher.encrypt(SECRET, SOURCE_ID), SOURCE_ID)).toBe(
      SECRET,
    );
  });

  it('génère un IV unique pour deux chiffrements identiques', () => {
    const cipher = cipherWithOldAndNew();
    const a = cipher.encrypt(SECRET, SOURCE_ID);
    const b = cipher.encrypt(SECRET, SOURCE_ID);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
    expect(cipher.decrypt(a, SOURCE_ID)).toBe(SECRET);
    expect(cipher.decrypt(b, SOURCE_ID)).toBe(SECRET);
  });

  it('refuse une clé absente ou invalide (fail-closed)', () => {
    expectSecretsErrorCode(() => loadKeyringFromEnv({}), 'KEY_MISSING');
    expectSecretsErrorCode(
      () => loadKeyringFromEnv({ VEILLE_SECRETS_MASTER_KEY: '' }),
      'KEY_MISSING',
    );
    expectSecretsErrorCode(
      () => loadKeyringFromEnv({ VEILLE_SECRETS_MASTER_KEY: 'trop-courte' }),
      'KEY_INVALID',
    );
    expectSecretsErrorCode(
      () =>
        loadKeyringFromEnv({
          VEILLE_SECRETS_MASTER_KEY: Buffer.alloc(16, 1).toString('base64'),
        }),
      'KEY_INVALID',
    );
    expectSecretsErrorCode(
      () =>
        new SecretsCipher({
          activeKid: 'kid-new',
          keys: { 'kid-new': Buffer.alloc(16, 1) },
        }),
      'KEY_INVALID',
    );
  });

  it('refuse un ciphertext altéré', () => {
    const cipher = cipherWithOldAndNew();
    const env = cipher.encrypt(SECRET, SOURCE_ID);
    const raw = Buffer.from(env.ct, 'base64');
    raw[0] ^= 0x01;
    const tampered = { ...env, ct: raw.toString('base64') };
    expectSecretsErrorCode(
      () => cipher.decrypt(tampered, SOURCE_ID),
      'AUTH_FAILED',
    );
  });

  it('refuse un AuthTag altéré ou de taille invalide', () => {
    const cipher = cipherWithOldAndNew();
    const env = cipher.encrypt(SECRET, SOURCE_ID);
    const raw = Buffer.from(env.tag, 'base64');
    raw[0] ^= 0x01;
    expectSecretsErrorCode(
      () => cipher.decrypt({ ...env, tag: raw.toString('base64') }, SOURCE_ID),
      'AUTH_FAILED',
    );
    expectSecretsErrorCode(
      () => cipher.decrypt({ ...env, tag: Buffer.alloc(8, 1).toString('base64') }, SOURCE_ID),
      'TAG_INVALID',
    );
  });

  it('refuse une AAD incorrecte (identifiant de source différent)', () => {
    const cipher = cipherWithOldAndNew();
    const env = cipher.encrypt(SECRET, SOURCE_ID);
    expectSecretsErrorCode(
      () => cipher.decrypt(env, 'src-p0d2-9999'),
      'AUTH_FAILED',
    );
    expectSecretsErrorCode(() => cipher.encrypt(SECRET, ''), 'SOURCE_ID_INVALID');
  });

  it('refuse un kid inconnu', () => {
    const cipher = cipherWithOldAndNew();
    const env = { ...cipher.encrypt(SECRET, SOURCE_ID), kid: 'kid-unknown' };
    expectSecretsErrorCode(() => cipher.decrypt(env, SOURCE_ID), 'KID_UNKNOWN');
  });

  it('déchiffre un ancien kid tant que sa clé reste disponible', () => {
    const legacyCipher = new SecretsCipher({
      activeKid: 'kid-old',
      keys: { 'kid-old': parseMasterKey(KEY_OLD) },
    });
    const env = legacyCipher.encrypt(SECRET, SOURCE_ID);

    const rotatedCipher = cipherWithOldAndNew();
    expect(rotatedCipher.hasKid('kid-old')).toBe(true);
    expect(rotatedCipher.decrypt(env, SOURCE_ID)).toBe(SECRET);
  });

  it('rotation : chiffre avec kid-old, active kid-new, puis lit les deux', () => {
    const oldCipher = new SecretsCipher({
      activeKid: 'kid-old',
      keys: { 'kid-old': parseMasterKey(KEY_OLD) },
    });
    const oldEnv = oldCipher.encrypt(SECRET, SOURCE_ID);

    const newCipher = cipherWithOldAndNew();
    const rotatedEnv = newCipher.rotate(oldEnv, SOURCE_ID);
    expect(rotatedEnv.kid).toBe('kid-new');
    expect(newCipher.decrypt(oldEnv, SOURCE_ID)).toBe(SECRET);
    expect(newCipher.decrypt(rotatedEnv, SOURCE_ID)).toBe(SECRET);
    expect(newCipher.hasKid('kid-old')).toBe(true); // ancien kid conservé
  });

  it('refuse un format ou une version invalide', () => {
    const cipher = cipherWithOldAndNew();
    const env = cipher.encrypt(SECRET, SOURCE_ID);
    expectSecretsErrorCode(() => cipher.decrypt(null, SOURCE_ID), 'ENVELOPE_INVALID');
    expectSecretsErrorCode(() => cipher.decrypt('texte', SOURCE_ID), 'ENVELOPE_INVALID');
    expectSecretsErrorCode(
      () => cipher.decrypt({ ...env, v: 2 }, SOURCE_ID),
      'VERSION_UNSUPPORTED',
    );
    expectSecretsErrorCode(
      () => cipher.decrypt({ ...env, api_key: SECRET }, SOURCE_ID),
      'ENVELOPE_INVALID',
    );
    expectSecretsErrorCode(
      () => cipher.decrypt({ ...env, iv: 'AAAA' }, SOURCE_ID),
      'IV_INVALID',
    );
    expectSecretsErrorCode(
      () => cipher.decrypt({ ...env, ct: '!!!' }, SOURCE_ID),
      'ENVELOPE_INVALID',
    );
  });

  it('chiffre un payload { apiKey, apiHeaders } sans fuite dans les logs ni les réponses', () => {
    const cipher = cipherWithOldAndNew();
    const payload = {
      apiKey: SECRET,
      apiHeaders: { Authorization: `Bearer ${SECRET}` },
    };
    const env = encryptSecretPayload(cipher, payload, SOURCE_ID);
    const restored = decryptSecretPayload(cipher, env, SOURCE_ID);
    expect(restored).toEqual(payload);

    const httpResponse = { sourceId: SOURCE_ID, envelope: env, has_api_key: true };
    const log = describeConnectorError(
      new Error(`secret=${SECRET} Bearer ${SECRET}`),
      { httpResponse, keyring: { activeKid: 'kid-new', keys: { 'kid-new': KEY_NEW } } },
    );
    const sanitizedResponse = sanitizeForLog(httpResponse);
    expect(log).not.toContain(SECRET);
    expect(log).not.toContain(KEY_NEW);
    expect(log).toContain(REDACTED);
    expect((sanitizedResponse as any).has_api_key).toBe(true);
    expect(JSON.stringify(sanitizedResponse)).not.toContain(SECRET);
    expect(JSON.stringify(env)).not.toContain(SECRET);
  });

  it('charge le keyring depuis l’environnement avec une clé active et une ancienne', () => {
    const env = cipherWithOldAndNew().encrypt(SECRET, SOURCE_ID);
    const loaded = new SecretsCipher(
      loadKeyringFromEnv({
        VEILLE_SECRETS_MASTER_KEY: KEY_NEW,
        VEILLE_SECRETS_ACTIVE_KID: 'kid-new',
        VEILLE_SECRETS_KEYRING: JSON.stringify({ 'kid-old': KEY_OLD }),
      }),
    );
    expect(loaded.activeKid).toBe('kid-new');
    expect(loaded.decrypt(env, SOURCE_ID)).toBe(SECRET);
    expect(SecretsCipher.aadForSource(SOURCE_ID).toString('utf8')).toBe(
      `veille:source-secret:${SOURCE_ID}`,
    );
    expect(DEFAULT_MAX_PLAINTEXT_BYTES).toBe(8192);
    expect(crypto.randomBytes(IV_BYTES)).toHaveLength(IV_BYTES);
  });
});
