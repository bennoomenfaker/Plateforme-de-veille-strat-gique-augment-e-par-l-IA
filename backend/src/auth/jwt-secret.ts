/**
 * Source unique du secret de signature/vérification des JWT.
 *
 * Le secret ne doit JAMAIS avoir de valeur de repli codée en dur. Si la
 * variable d'environnement est absente, vide, trop courte ou égale à un
 * placeholder connu, le démarrage de l'application doit échouer explicitement.
 */

export const JWT_SECRET_ENV_VAR = 'JWT_SECRET';
export const JWT_SECRET_MIN_LENGTH = 32;

/** Placeholders publics qui ne doivent jamais être utilisés en exécution. */
const FORBIDDEN_JWT_SECRETS = new Set([
  'SECRET_KEY_SUPER_FORTE',
  'your_jwt_secret_key',
  'changeme',
  'secret',
  'jwt_secret',
]);

export class InvalidJwtSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidJwtSecretError';
  }
}

/**
 * Lit et valide `JWT_SECRET`.
 *
 * @throws {InvalidJwtSecretError} si le secret est absent ou invalide.
 */
export function getJwtSecret(): string {
  const raw = process.env[JWT_SECRET_ENV_VAR];
  const secret = typeof raw === 'string' ? raw.trim() : '';

  if (!secret) {
    throw new InvalidJwtSecretError(
      `${JWT_SECRET_ENV_VAR} est absent : définissez un secret fort ` +
        `(au moins ${JWT_SECRET_MIN_LENGTH} caractères) avant de démarrer l'application.`,
    );
  }

  if (secret.length < JWT_SECRET_MIN_LENGTH) {
    throw new InvalidJwtSecretError(
      `${JWT_SECRET_ENV_VAR} est invalide : ${JWT_SECRET_MIN_LENGTH} caractères ` +
        `minimum requis (valeur actuelle : ${secret.length}).`,
    );
  }

  if (FORBIDDEN_JWT_SECRETS.has(secret)) {
    throw new InvalidJwtSecretError(
      `${JWT_SECRET_ENV_VAR} est invalide : la valeur de repli ou d'exemple est interdite.`,
    );
  }

  return secret;
}
