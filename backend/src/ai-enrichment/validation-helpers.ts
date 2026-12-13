/**
 * Helpers de validation partagés par les schémas de sortie LLM.
 *
 * Aucune réparation silencieuse : chaque violation ajoute un message lisible
 * au tableau `issues` avec le chemin du champ concerné.
 */

export type UnknownRecord = Record<string, unknown>;

export function isPlainObject(value: unknown): value is UnknownRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

export function requireString(
  root: UnknownRecord,
  key: string,
  issues: string[],
  path = '',
): string | undefined {
  const value = root[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push(`${path}${key}: chaîne non vide requise`);
    return undefined;
  }
  return value.trim();
}

export function optionalString(
  root: UnknownRecord,
  key: string,
  issues: string[],
  path = '',
): string | null | undefined {
  const value = root[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    issues.push(`${path}${key}: chaîne ou null requis`);
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function requireStringArray(
  root: UnknownRecord,
  key: string,
  issues: string[],
  path = '',
): string[] | undefined {
  const value = root[key];
  if (!Array.isArray(value)) {
    issues.push(`${path}${key}: tableau de chaînes requis`);
    return undefined;
  }
  const out: string[] = [];
  value.forEach((entry, index) => {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      issues.push(`${path}${key}[${index}]: chaîne non vide requise`);
      return;
    }
    out.push(entry.trim());
  });
  return out;
}

export function requireBoolean(
  root: UnknownRecord,
  key: string,
  issues: string[],
  path = '',
): boolean | undefined {
  const value = root[key];
  if (typeof value !== 'boolean') {
    issues.push(`${path}${key}: booléen requis`);
    return undefined;
  }
  return value;
}

export function requireEnum<T extends string>(
  root: UnknownRecord,
  key: string,
  allowed: readonly T[],
  issues: string[],
  path = '',
): T | undefined {
  const raw = root[key];
  if (typeof raw !== 'string') {
    issues.push(`${path}${key}: valeur parmi ${allowed.join(', ')} requise`);
    return undefined;
  }
  const normalized = raw.trim().toUpperCase() as T;
  if (!allowed.includes(normalized)) {
    issues.push(
      `${path}${key}: valeur "${raw}" invalide (attendu : ${allowed.join(', ')})`,
    );
    return undefined;
  }
  return normalized;
}

export function requireScore(
  root: UnknownRecord,
  key: string,
  issues: string[],
  path = '',
): number | undefined {
  const value = root[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push(`${path}${key}: nombre fini requis`);
    return undefined;
  }
  if (value < 0 || value > 1) {
    issues.push(`${path}${key}: doit être compris entre 0 et 1 (reçu : ${value})`);
    return undefined;
  }
  return value;
}

export function requireArray(
  root: UnknownRecord,
  key: string,
  issues: string[],
  path = '',
): unknown[] | undefined {
  const value = root[key];
  if (!Array.isArray(value)) {
    issues.push(`${path}${key}: tableau requis`);
    return undefined;
  }
  return value;
}

export function requireObject(
  root: UnknownRecord,
  key: string,
  issues: string[],
  path = '',
): UnknownRecord | undefined {
  const value = root[key];
  if (!isPlainObject(value)) {
    issues.push(`${path}${key}: objet requis`);
    return undefined;
  }
  return value;
}
