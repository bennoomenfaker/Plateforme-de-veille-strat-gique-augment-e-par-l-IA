/**
 * Sanitisation centrale des erreurs et des objets journalisés (Phase D1).
 *
 * Les connecteurs utilisent Axios avec des en-têtes d'authentification
 * (`Authorization: Bearer …`, `api_headers`, `api_key`). Un message d'erreur
 * brut ou un objet Axios complet journalisé peut exposer ces valeurs, et
 * `CollectionJob.logs` est renvoyé au frontend via `GET /collection-jobs/:id`.
 *
 * Ce module fournit :
 *  - `sanitizeUrl` : retire userinfo et paramètres de requête sensibles ;
 *  - `sanitizeText` : masque jetons, en-têtes et affectations sensibles ;
 *  - `sanitizeForLog` : copie structurée sans headers/config/request/data Axios ;
 *  - `describeConnectorError` : résumé compact conservant diagnostic utile
 *    (message filtré, code, statut HTTP, requête, méthode, URL filtrée).
 *
 * Aucune clé, aucun secret et aucun ciphertext n'est journalisé.
 */

export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_WORDS =
  'authorization|proxy-authorization|x-api-key|x-auth-token|api[-_]?headers?|api[-_]?key|access[-_]?token|refresh[-_]?token|client[-_]?secret|client[-_]?id|secret|password|passwd|private[-_]?key|master[-_]?key|encryption[-_]?key|keyring|session[-_]?id|cookie|set-cookie|token';

const SENSITIVE_KEY_RE = new RegExp(SENSITIVE_KEY_WORDS, 'i');

const SENSITIVE_ASSIGNMENT_RE = new RegExp(
  `(["']?)([A-Za-z0-9_.-]*(?:${SENSITIVE_KEY_WORDS})[A-Za-z0-9_.-]*)\\1\\s*[:=]\\s*(?!\\[REDACTED\\])(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|[^\\s,;}\\]]+)`,
  'gi',
);

const SENSITIVE_QUERY_KEYS = new Set([
  'api_key',
  'apikey',
  'api-key',
  'api_headers',
  'authorization',
  'access_token',
  'refresh_token',
  'token',
  'client_secret',
  'client_id',
  'secret',
  'key',
  'password',
  'sig',
  'signature',
  'auth',
  'master_key',
  'keyring',
]);

const SAFE_INDICATOR_RE = /^has[_-]?/i;
const MAX_DEPTH = 8;
const MAX_ARRAY_ITEMS = 50;
const MAX_TEXT_LENGTH = 4096;

function safeScalar(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    return sanitizeText(value.trim());
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return undefined;
}

function isSensitiveKey(key: string, value: unknown): boolean {
  if (SAFE_INDICATOR_RE.test(key) && typeof value === 'boolean') return false;
  return SENSITIVE_KEY_RE.test(key);
}

/** Retire userinfo et paramètres de requête sensibles d'une URL. */
export function sanitizeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = '';
    url.password = '';
    if (url.search) {
      const safeParams = url.search
        .slice(1)
        .split('&')
        .filter(Boolean)
        .map((entry) => {
          const eq = entry.indexOf('=');
          const rawKey = eq >= 0 ? entry.slice(0, eq) : entry;
          let decodedKey = rawKey;
          try {
            decodedKey = decodeURIComponent(rawKey.replace(/\+/g, ' '));
          } catch {
            // Clé non décodable : traitée comme suspecte.
            return `${rawKey}=${REDACTED}`;
          }
          const sensitive =
            decodedKey === REDACTED ||
            SENSITIVE_QUERY_KEYS.has(decodedKey.toLowerCase()) ||
            SENSITIVE_KEY_RE.test(decodedKey);
          return sensitive ? `${rawKey}=${REDACTED}` : entry;
        });
      url.search = safeParams.length ? `?${safeParams.join('&')}` : '';
    }
    return url.toString();
  } catch {
    return sanitizeText(raw);
  }
}

/** Masque jetons, en-têtes et affectations sensibles dans une chaîne. */
export function sanitizeText(raw: string): string {
  let text = String(raw).slice(0, MAX_TEXT_LENGTH);

  // 1. Schémas d'authentification explicites (avant le masquage des affectations).
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`);
  text = text.replace(/\bBasic\s+[A-Za-z0-9+/=]+/gi, `Basic ${REDACTED}`);

  // 2. URLs complètes : filtrer les query params avant le masquage générique.
  text = text.replace(/https?:\/\/[^\s"'<>)\]]+/gi, (url) =>
    sanitizeUrl(url),
  );

  // 3. Affectations `clé: valeur`, `clé=valeur` (y compris JSON imbriqué et
  //    `Authorization: Bearer [REDACTED]` issu de l'étape 1).
  text = text.replace(SENSITIVE_ASSIGNMENT_RE, (_m, quote: string, key: string) =>
    `${quote}${key}${quote}: ${REDACTED}`,
  );
  // Filet de sécurité pour les en-têtes d'authentification sans formalisme clé=valeur.
  text = text.replace(
    /\b(Authorization|Proxy-Authorization|X-Api-Key|X-Auth-Token)\s*:\s*(?!\[REDACTED\])[^\r\n,;|]+/gi,
    (_m, name: string) => `${name}: ${REDACTED}`,
  );

  return text;
}

interface ErrorSummary {
  name: string;
  message: string;
  code?: string;
  status?: number;
  statusText?: string;
  method?: string;
  url?: string;
  requestId?: string;
}

function looksLikeAxios(value: any): boolean {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value.isAxiosError === true || value.config || value.request || value.response),
  );
}

function requestIdFromHeaders(headers: any): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  return safeScalar(
    headers['x-request-id'] ?? headers['request-id'] ?? headers['x-correlation-id'],
  );
}

function toErrorSummary(value: unknown): ErrorSummary {
  const err: any = value;
  const name =
    err && typeof err.name === 'string' && err.name ? safeScalar(err.name) : 'Error';
  const message =
    err && (typeof err.message === 'string' || err.message instanceof String)
      ? sanitizeText(String(err.message))
      : typeof err === 'string'
        ? sanitizeText(err)
        : 'erreur sans message';

  const summary: ErrorSummary = { name: name || 'Error', message };
  const code = safeScalar(err?.code);
  if (code) summary.code = code;

  const status = err?.response?.status ?? err?.status;
  if (typeof status === 'number' && Number.isFinite(status)) {
    summary.status = status;
  }
  const statusText = safeScalar(err?.response?.statusText);
  if (statusText) summary.statusText = statusText;

  const requestId =
    requestIdFromHeaders(err?.response?.headers) ?? safeScalar(err?.requestId);
  if (requestId) summary.requestId = requestId;

  if (looksLikeAxios(err)) {
    const method = safeScalar(err.config?.method);
    if (method) summary.method = method.toUpperCase();
    const url = safeScalar(err.config?.url);
    if (url) summary.url = sanitizeUrl(url);
  }

  return summary;
}

/** Copie profonde sûre pour journalisation : aucun header, config ou data brut. */
export function sanitizeForLog(value: unknown): unknown {
  return walk(value, 0, new WeakSet());
}

function walk(node: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (node === null || node === undefined) return node;
  if (typeof node === 'string') return sanitizeText(node);
  if (typeof node === 'number' || typeof node === 'boolean') return node;
  if (typeof node !== 'object') return REDACTED;
  if (depth > MAX_DEPTH) return '[TRUNCATED]';

  const obj = node as Record<string, any>;
  if (seen.has(obj)) return '[CIRCULAR]';
  seen.add(obj);

  // Les erreurs (y compris Axios) sont résumées : jamais de stack, config,
  // request, response.data ni headers.
  if (node instanceof Error || looksLikeAxios(obj)) {
    return toErrorSummary(obj);
  }

  if (Array.isArray(obj)) {
    return obj
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => walk(item, depth + 1, seen));
  }

  const copy: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    copy[key] = isSensitiveKey(key, child)
      ? REDACTED
      : walk(child, depth + 1, seen);
  }
  return copy;
}

/** Résumé textuel d'une erreur de connecteur, sûr pour `Logger` et `CollectionJob.logs`. */
export function describeConnectorError(
  error: unknown,
  context: Record<string, unknown> = {},
): string {
  const summary = toErrorSummary(error);
  const parts: string[] = [`${summary.name}: ${summary.message}`];
  if (summary.code) parts.push(`code=${summary.code}`);
  if (summary.status !== undefined) parts.push(`status=${summary.status}`);
  if (summary.statusText) parts.push(`statusText=${summary.statusText}`);
  if (summary.requestId) parts.push(`requestId=${summary.requestId}`);
  if (summary.method || summary.url) {
    parts.push(`${summary.method ?? 'HTTP'} ${summary.url ?? ''}`.trim());
  }

  const safeContext = sanitizeForLog(context) as Record<string, unknown>;
  for (const [key, value] of Object.entries(safeContext)) {
    if (value === undefined || value === null) continue;
    // `sanitizeForLog` a déjà filtré les chaînes : ne pas les repasser dans
    // `sanitizeText`, sinon une URL déjà masquée serait altérée.
    const scalar =
      typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value);
    parts.push(`${key}=${scalar}`);
  }

  // Les parties sont déjà filtrées : une seconde passe altérerait les
  // marqueurs [REDACTED] et les champs de diagnostic.
  return parts.join(' | ').slice(0, MAX_TEXT_LENGTH);
}
