import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  resolveTestDatabaseUrl,
  TestDatabaseGuardError,
} from './test-database-url';

/**
 * R1 — garde-fou d'isolation des tests PostgreSQL.
 *
 * Tests purement unitaires : aucune connexion PostgreSQL, aucun PrismaClient.
 */
const VALID_TEST_URL =
  'postgresql://tester:motdepasse@127.0.0.1:55432/veilleai_test?schema=public';

describe('R1 — resolveTestDatabaseUrl (garde-fou base de test)', () => {
  it('refuse quand TEST_DATABASE_URL est absente (avant toute initialisation Prisma)', () => {
    expect(() => resolveTestDatabaseUrl({})).toThrow(TestDatabaseGuardError);
    expect(() => resolveTestDatabaseUrl({})).toThrow(/TEST_DATABASE_URL/);
  });

  it('refuse une URL vide ou composée d’espaces', () => {
    expect(() => resolveTestDatabaseUrl({ TEST_DATABASE_URL: '' })).toThrow(
      TestDatabaseGuardError,
    );
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: '   ' }),
    ).toThrow(/TEST_DATABASE_URL/);
  });

  it('refuse 127.0.0.1:5434 (base de développement)', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL:
          'postgresql://eya:secret@127.0.0.1:5434/veille_test?schema=public',
      }),
    ).toThrow(/5434/);
  });

  it('refuse localhost:5434 (base de développement)', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL:
          'postgresql://eya:secret@localhost:5434/veille_test?schema=public',
      }),
    ).toThrow(/5434/);
  });

  it('refuse l’URL de développement .env.dev (db:5432/veille_db)', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL:
          'postgresql://user:secret@db:5432/veille_db?schema=public',
      }),
    ).toThrow(TestDatabaseGuardError);
  });

  it('refuse une base nommée veille_db même sur un autre hôte/port', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL:
          'postgresql://user:secret@127.0.0.1:55432/veille_db?schema=public',
      }),
    ).toThrow(/veille_db/);
  });

  it('refuse quand TEST_DATABASE_URL pointe vers la même base que DATABASE_URL', () => {
    const shared =
      'postgresql://user:secret@127.0.0.1:55432/veilleai_test?schema=public';
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: shared,
        DATABASE_URL: shared,
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('refuse un nom de base sans marqueur de test', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL:
          'postgresql://user:secret@127.0.0.1:55432/veille_prod?schema=public',
      }),
    ).toThrow(/marqueur de test/);
  });

  it('refuse un protocole non PostgreSQL et une URL invalide', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: 'mysql://user:secret@127.0.0.1:55432/veille_test',
      }),
    ).toThrow(/postgresql/);
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: 'pas-une-url' }),
    ).toThrow(/URL valide/);
  });

  it('accepte une URL de test explicitement dédiée', () => {
    expect(
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: VALID_TEST_URL }),
    ).toBe(VALID_TEST_URL);
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL:
          'postgresql://tester:mdp@127.0.0.1:55432/veilleai-impl-test-db?schema=public',
      }),
    ).toContain('veilleai-impl-test-db');
  });

  it('n’affiche jamais le mot de passe ni l’URL brute dans un message de refus', () => {
    const secret = 'MotDePasseTresSecret123';
    const cases = [
      `postgresql://user:${secret}@127.0.0.1:5434/veille_test`,
      `postgresql://user:${secret}@localhost:5434/veille_db`,
      `postgresql://user:${secret}@db:5432/veille_db`,
      `postgresql://user:${secret}@127.0.0.1:55432/veille_prod`,
      `postgresql://user:${secret}@127.0.0.1:55432/`,
      'not-a-url-with-password',
    ];
    for (const url of cases) {
      expect(() =>
        resolveTestDatabaseUrl({ TEST_DATABASE_URL: url }),
      ).toThrow(TestDatabaseGuardError);
      try {
        resolveTestDatabaseUrl({ TEST_DATABASE_URL: url });
      } catch (error) {
        expect((error as Error).message).not.toContain(secret);
        expect((error as Error).message).not.toContain('http');
      }
    }
  });

  it('le spec d’intégration ne contient plus de repli .env.dev et appelle le garde-fou avant PrismaClient', () => {
    const specPath = resolve(__dirname, 'tagging.integration.spec.ts');
    const source = readFileSync(specPath, 'utf8');
    expect(source).not.toContain('.env.dev');
    expect(source).not.toContain('readFileSync');
    // Adaptation veille : la CI n'a pas de PostgreSQL, donc la suite est
    // sautée quand TEST_DATABASE_URL est absente, mais le garde-fou reste
    // obligatoire et exécuté avant toute initialisation Prisma dès qu'elle
    // est définie (aucun repli vers une base de développement).
    expect(source).toContain('process.env.TEST_DATABASE_URL?.trim()');
    expect(source).toContain('describe.skip');
    const guardIndex = source.indexOf('resolveTestDatabaseUrl()');
    const prismaIndex = source.indexOf('new PrismaClient(');
    expect(guardIndex).toBeGreaterThan(-1);
    expect(prismaIndex).toBeGreaterThan(-1);
    expect(guardIndex).toBeLessThan(prismaIndex);
  });
});
