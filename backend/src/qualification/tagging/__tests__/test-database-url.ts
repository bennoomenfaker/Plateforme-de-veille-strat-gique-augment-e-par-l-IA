/**
 * Garde-fou d'isolation des tests PostgreSQL.
 *
 * R1 : un test d'intégration ne doit JAMAIS retomber sur `.env.dev`,
 * `DATABASE_URL` ou une URL par défaut. Seule `TEST_DATABASE_URL` est lue, et
 * elle doit désigner une base explicitement dédiée aux tests.
 *
 * Aucun message d'erreur n'inclut l'URL brute (mot de passe inclus).
 */

export class TestDatabaseGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TestDatabaseGuardError';
  }
}

/** Noms de bases connues comme bases de développement à refuser. */
const KNOWN_DEV_DATABASE_NAMES = ['veille_db'];

/** Port hôte de la base de développement docker (`veille-db-1`). */
const KNOWN_DEV_PORTS = ['5434'];

/** Hôte du service de base dans docker compose de développement. */
const KNOWN_DEV_HOSTS = ['db'];

/**
 * Une base de test doit porter un marqueur explicite : `test` comme segment
 * séparé ou suffixe (`veilleai_test`, `veille_craap_test`,
 * `veilleai-impl-test-db`). Un simple nom arbitraire est refusé.
 */
function hasTestMarker(databaseName: string): boolean {
  return /(^|[_\-\s])test([_\-\s]|$)|test$/i.test(databaseName);
}

function sameDatabaseTarget(a: URL, b: URL): boolean {
  return (
    a.hostname.toLowerCase() === b.hostname.toLowerCase() &&
    (a.port || '') === (b.port || '') &&
    a.pathname.replace(/\/+$/, '') === b.pathname.replace(/\/+$/, '')
  );
}

/**
 * Résout et valide `TEST_DATABASE_URL`.
 *
 * Lève `TestDatabaseGuardError` avant toute initialisation Prisma si la
 * variable est absente, vide, invalide, ou pointe vers une base connue comme
 * base de développement.
 */
export function resolveTestDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const raw = env.TEST_DATABASE_URL?.trim();
  if (!raw) {
    throw new TestDatabaseGuardError(
      'TEST_DATABASE_URL est absente ou vide. Définissez TEST_DATABASE_URL vers une base PostgreSQL jetable dédiée aux tests (ex. base dont le nom contient "test"). Aucun repli vers .env.dev, DATABASE_URL ou une URL par défaut n\'est autorisé.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TestDatabaseGuardError(
      'TEST_DATABASE_URL n\'est pas une URL valide. Attendu : une URL postgresql:// vers une base jetable dédiée aux tests.',
    );
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new TestDatabaseGuardError(
      'TEST_DATABASE_URL doit utiliser le protocole postgresql:// ou postgres://.',
    );
  }

  const databaseName = decodeURIComponent(
    parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, ''),
  );
  if (!databaseName) {
    throw new TestDatabaseGuardError(
      'TEST_DATABASE_URL ne nomme aucune base de données. Indiquez le nom d\'une base dédiée aux tests.',
    );
  }

  if (KNOWN_DEV_DATABASE_NAMES.includes(databaseName.toLowerCase())) {
    throw new TestDatabaseGuardError(
      `TEST_DATABASE_URL pointe vers une base de développement connue ("${databaseName}"). Refus : utilisez une base jetable dédiée aux tests.`,
    );
  }

  if (parsed.port && KNOWN_DEV_PORTS.includes(parsed.port)) {
    throw new TestDatabaseGuardError(
      `TEST_DATABASE_URL utilise le port ${parsed.port}, connu comme port de la base de développement (veille-db-1 sur 127.0.0.1:5434). Refus : utilisez une base jetable dédiée aux tests sur un port isolé.`,
    );
  }

  if (KNOWN_DEV_HOSTS.includes(parsed.hostname.toLowerCase())) {
    throw new TestDatabaseGuardError(
      `TEST_DATABASE_URL pointe vers l'hôte "${parsed.hostname}", service de base de développement docker compose. Refus : utilisez une base jetable dédiée aux tests.`,
    );
  }

  const appDatabaseUrl = env.DATABASE_URL?.trim();
  if (appDatabaseUrl) {
    try {
      const appParsed = new URL(appDatabaseUrl);
      if (sameDatabaseTarget(parsed, appParsed)) {
        throw new TestDatabaseGuardError(
          'TEST_DATABASE_URL pointe vers la même base que DATABASE_URL. Refus : DATABASE_URL n\'est jamais une base de test.',
        );
      }
    } catch (error) {
      if (error instanceof TestDatabaseGuardError) throw error;
      // DATABASE_URL illisible : sans incidence, on poursuit avec le garde-fou.
    }
  }

  if (!hasTestMarker(databaseName)) {
    throw new TestDatabaseGuardError(
      `Le nom de base "${databaseName}" ne porte pas de marqueur de test. Refus : exigez une base explicitement dédiée aux tests (nom contenant "test", ex. veilleai_test).`,
    );
  }

  return raw;
}
