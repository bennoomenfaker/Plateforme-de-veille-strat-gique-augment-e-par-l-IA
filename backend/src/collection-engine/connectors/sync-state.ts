/**
 * État de synchronisation incrémentale d'une source de collecte.
 *
 * L'état est persisté dans `CollectionPlanSource.metadata.sync_state`
 * (colonne JSON existante : aucune migration nécessaire). Il permet :
 *
 *  - RSS / Web : requêtes conditionnelles `If-None-Match` / `If-Modified-Since`
 *    (ETag / Last-Modified), avec court-circuit sur HTTP 304 ;
 *  - API paginée : reprise à partir du curseur / de la page déjà collectée ;
 *  - toutes sources : dernier succès, dernier échec, compteur d'erreurs
 *    consécutives et nombre d'éléments du dernier run, visibles dans
 *    `CollectionJob.logs.sources[]` et dans l'interface.
 *
 * Règles de fiabilité :
 *  - un échec ne fait jamais avancer les curseurs (reprise sans perte) ;
 *  - un 304 est un succès « rien de nouveau », jamais une erreur ;
 *  - l'état inconnu reste inconnu : aucun validateur inventé.
 */

export type SyncOutcome =
  | 'SUCCESS'
  | 'NOT_MODIFIED'
  | 'FAILED'
  | 'SKIPPED';

export interface SourceSyncState {
  /** Validateur HTTP du dernier corps 200 (ETag), ou `null` si inconnu. */
  etag: string | null;
  /** Validateur HTTP du dernier corps 200 (Last-Modified), ou `null`. */
  last_modified: string | null;
  /** Curseur de pagination API déjà entièrement collecté (reprise). */
  api_cursor: string | null;
  /** Page API déjà collectée (pagination par offset/page). */
  api_page: number | null;
  /** Identifiant externe du dernier élément collecté (API cursor-based). */
  api_last_external_id: string | null;
  /** Dernier run réussi (ISO) ou `null` si jamais. */
  last_success_at: string | null;
  /** Dernier run échoué (ISO) ou `null` si jamais. */
  last_failure_at: string | null;
  /** Message du dernier échec, ou `null`. */
  last_error: string | null;
  /** Nombre d'échecs consécutifs (remis à 0 au premier succès). */
  consecutive_failures: number;
  /** Nombre total de runs tentés sur cette source. */
  runs_total: number;
  /** Nombre total de runs réussis sur cette source. */
  runs_succeeded: number;
  /** Éléments collectés au dernier run réussi. */
  last_items_count: number | null;
  /** Résultat du dernier run. */
  last_outcome: SyncOutcome | null;
  /** Dernière mise à jour de l'état (ISO). */
  updated_at: string | null;
}

export const EMPTY_SYNC_STATE: SourceSyncState = {
  etag: null,
  last_modified: null,
  api_cursor: null,
  api_page: null,
  api_last_external_id: null,
  last_success_at: null,
  last_failure_at: null,
  last_error: null,
  consecutive_failures: 0,
  runs_total: 0,
  runs_succeeded: 0,
  last_items_count: null,
  last_outcome: null,
  updated_at: null,
};

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function asNonNegativeInt(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function asPositiveIntOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/**
 * Lit `metadata.sync_state` de façon défensive : tout champ absent ou
 * mal formé retombe sur son défaut sûr (`null` / 0). Ne lève jamais.
 */
export function readSyncState(metadata: unknown): SourceSyncState {
  const meta =
    metadata && typeof metadata === 'object'
      ? (metadata as Record<string, unknown>)
      : {};
  const raw =
    meta.sync_state && typeof meta.sync_state === 'object'
      ? (meta.sync_state as Record<string, unknown>)
      : {};
  const outcome = raw.last_outcome;
  return {
    etag: asNonEmptyString(raw.etag),
    last_modified: asNonEmptyString(raw.last_modified),
    api_cursor: asNonEmptyString(raw.api_cursor),
    api_page: asPositiveIntOrNull(raw.api_page),
    api_last_external_id: asNonEmptyString(raw.api_last_external_id),
    last_success_at: asNonEmptyString(raw.last_success_at),
    last_failure_at: asNonEmptyString(raw.last_failure_at),
    last_error: asNonEmptyString(raw.last_error),
    consecutive_failures: asNonNegativeInt(raw.consecutive_failures),
    runs_total: asNonNegativeInt(raw.runs_total),
    runs_succeeded: asNonNegativeInt(raw.runs_succeeded),
    last_items_count:
      raw.last_items_count === null || raw.last_items_count === undefined
        ? null
        : asNonNegativeInt(raw.last_items_count),
    last_outcome:
      outcome === 'SUCCESS' ||
      outcome === 'NOT_MODIFIED' ||
      outcome === 'FAILED' ||
      outcome === 'SKIPPED'
        ? outcome
        : null,
    updated_at: asNonEmptyString(raw.updated_at),
  };
}

/** En-têtes de requête conditionnelle à partir des validateurs connus. */
export function conditionalHeaders(
  state: SourceSyncState,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (state.etag) headers['If-None-Match'] = state.etag;
  if (state.last_modified) headers['If-Modified-Since'] = state.last_modified;
  return headers;
}

/** Extrait ETag / Last-Modified d'une réponse (noms insensibles à la casse). */
export function validatorsFromHeaders(
  headers: Record<string, unknown> | undefined | null,
): { etag: string | null; lastModified: string | null } {
  if (!headers) return { etag: null, lastModified: null };
  const get = (name: string): string | null => {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === name) {
        const value = headers[key];
        const text = Array.isArray(value) ? value[0] : value;
        return asNonEmptyString(text);
      }
    }
    return null;
  };
  return { etag: get('etag'), lastModified: get('last-modified') };
}

export interface SyncSuccessPatch {
  outcome: 'SUCCESS' | 'NOT_MODIFIED';
  etag?: string | null;
  lastModified?: string | null;
  apiCursor?: string | null;
  apiPage?: number | null;
  apiLastExternalId?: string | null;
  itemsCount: number;
  /** `false` quand le run n'a rien collecté faute de pagination supportée :
   *  dans ce cas les curseurs ne doivent pas avancer. */
  advanceCursor?: boolean;
}

/**
 * Nouvel état après un run réussi. Les validateurs/curseurs ne sont
 * remplacés que par des valeurs réellement reçues ; un 304 conserve
 * les validateurs précédents.
 */
export function applySyncSuccess(
  previous: SourceSyncState,
  patch: SyncSuccessPatch,
  now: Date = new Date(),
): SourceSyncState {
  const iso = now.toISOString();
  const advance = patch.advanceCursor !== false;
  return {
    ...previous,
    etag: patch.etag ?? previous.etag,
    last_modified: patch.lastModified ?? previous.last_modified,
    api_cursor: advance
      ? (patch.apiCursor ?? previous.api_cursor)
      : previous.api_cursor,
    api_page: advance
      ? (patch.apiPage ?? previous.api_page)
      : previous.api_page,
    api_last_external_id: advance
      ? (patch.apiLastExternalId ?? previous.api_last_external_id)
      : previous.api_last_external_id,
    last_success_at: iso,
    last_error: null,
    consecutive_failures: 0,
    runs_total: previous.runs_total + 1,
    runs_succeeded: previous.runs_succeeded + 1,
    last_items_count: patch.itemsCount,
    last_outcome: patch.outcome,
    updated_at: iso,
  };
}

/**
 * Nouvel état après un échec : les validateurs et curseurs sont conservés
 * intacts, pour que le run suivant reprenne exactement où il s'était arrêté.
 */
export function applySyncFailure(
  previous: SourceSyncState,
  errorMessage: string,
  now: Date = new Date(),
): SourceSyncState {
  const iso = now.toISOString();
  return {
    ...previous,
    last_failure_at: iso,
    last_error: errorMessage.slice(0, 1000),
    consecutive_failures: previous.consecutive_failures + 1,
    runs_total: previous.runs_total + 1,
    last_outcome: 'FAILED',
    updated_at: iso,
  };
}

/** Fusionne `sync_state` dans `metadata` sans écraser les autres clés. */
export function withSyncState(
  metadata: unknown,
  state: SourceSyncState,
): Record<string, unknown> {
  const meta =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>)
      : {};
  return { ...meta, sync_state: state };
}

/** Tronque un message d'erreur pour les logs JSON (jamais de secret en clair). */
export function sanitizeSyncError(error: unknown): string {
  const message =
    error instanceof Error ? error.message : String(error ?? 'Erreur inconnue');
  return message.replace(/\s+/g, ' ').trim().slice(0, 1000) || 'Erreur inconnue';
}
