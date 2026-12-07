/**
 * Canonicalisation déterministe et hachage SHA-256.
 *
 * Règles (plan P3.3 §9.2) :
 *  - clés d'objet triées récursivement ;
 *  - tableaux d'ensembles triés par leur forme canonique ;
 *  - nombres arrondis à 6 décimales ;
 *  - `JSON.stringify` sans espace, encodage UTF-8.
 *
 * Aucune dépendance Prisma/Nest : utilisable par les tests unitaires.
 */
import { createHash } from 'crypto';

function round6(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(6));
}

function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;

  if (typeof value === 'number') return round6(value);
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value
      .map((item) => canonicalize(item))
      .sort((a, b) => {
        const sa = JSON.stringify(a);
        const sb = JSON.stringify(b);
        return sa < sb ? -1 : sa > sb ? 1 : 0;
      });
  }

  const source = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    output[key] = canonicalize(source[key]);
  }
  return output;
}

/** JSON canonique (chaîne déterministe). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

/** SHA-256 hexadécimal d'une valeur canonisée. */
export function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

/** SHA-256 d'une chaîne brute (déjà canonique). */
export function sha256Text(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
