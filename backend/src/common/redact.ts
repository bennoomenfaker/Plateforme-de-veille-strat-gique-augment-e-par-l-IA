/**
 * Masquage des secrets stockés dans `Source.metadata`.
 *
 * `api_key` et `api_headers` (souvent `Authorization: Bearer …`) sont
 * nécessaires au moteur de collecte, jamais à l'interface. Ils étaient
 * jusqu'ici renvoyés tels quels à tout membre du projet, y compris LECTEUR.
 *
 * `redactSecretsDeep` parcourt la réponse et remplace ces valeurs par un
 * indicateur booléen `has_api_key`, sans toucher à la base.
 */
const REDACTED_KEYS = new Set(['api_key', 'api_headers', 'api_secret_encrypted']);

export function redactSecretsDeep<T>(value: T): T {
  return walk(value) as T;
}

function walk(node: any): any {
  if (Array.isArray(node)) return node.map(walk);
  if (!node || typeof node !== 'object') return node;

  const hasEnvelope = 'api_secret_encrypted' in node;
  const isMetadata = 'api_key' in node || 'api_headers' in node || hasEnvelope;
  const copy: Record<string, any> = {};

  for (const [key, child] of Object.entries(node)) {
    if (isMetadata && REDACTED_KEYS.has(key)) continue;
    copy[key] = child && typeof child === 'object' ? walk(child) : child;
  }

  if (isMetadata && !('has_api_key' in copy)) {
    const headers = (node as any).api_headers;
    copy.has_api_key =
      Boolean((node as any).api_key) ||
      hasEnvelope ||
      Boolean(
        headers &&
          typeof headers === 'object' &&
          !Array.isArray(headers) &&
          Object.keys(headers).length > 0,
      );
  }
  return copy;
}
