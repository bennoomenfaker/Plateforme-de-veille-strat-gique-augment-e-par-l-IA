/**
 * Pagination configurable des sources API.
 *
 * Une source API déclare sa stratégie dans `CollectionPlanSource.metadata` :
 *
 * ```json
 * {
 *   "api_pagination": {
 *     "mode": "PAGE" | "OFFSET" | "CURSOR" | "NONE",
 *     "pageParam": "page", "sizeParam": "per_page",
 *     "cursorParam": "cursor", "offsetParam": "offset",
 *     "itemsPath": "data", "nextCursorPath": "next_cursor",
 *     "totalPath": "total", "pageSize": 50,
 *     "maxPages": 10, "maxItems": 500,
 *     "resume": true
 *   }
 *  }
 * ```
 *
 * Principes :
 *  - sans configuration explicite, comportement historique : un seul appel,
 *    première page uniquement (`mode: NONE`) ;
 *  - reprise : en mode `resume`, le run repart du curseur / de la page
 *    déjà collectés (`metadata.sync_state`) au lieu de tout re-collecter ;
 *  - arrêt fiable : page vide, compteur `total` atteint, curseur absent ou
 *    répété, ou bornes `maxPages` / `maxItems` — jamais de boucle infinie ;
 *  - un échec en cours de pagination lève une erreur : le manager ne fait
 *    alors pas avancer le curseur persistant (reprise sans perte).
 */

import { SourceSyncState } from './sync-state';

export type ApiPaginationMode = 'PAGE' | 'OFFSET' | 'CURSOR' | 'NONE';

export interface ApiPaginationConfig {
  mode: ApiPaginationMode;
  pageParam: string;
  sizeParam: string | null;
  cursorParam: string;
  offsetParam: string;
  /** Chemin pointé (ex. `data`, `results.items`) du tableau d'éléments. */
  itemsPath: string | null;
  /** Chemin du curseur de page suivante (mode CURSOR). */
  nextCursorPath: string | null;
  /** Chemin du total d'éléments, si l'API l'expose. */
  totalPath: string | null;
  pageSize: number | null;
  maxPages: number;
  maxItems: number;
  /** Reprendre depuis `sync_state` plutôt que depuis le début. */
  resume: boolean;
}

export const DEFAULT_API_PAGINATION: ApiPaginationConfig = {
  mode: 'NONE',
  pageParam: 'page',
  sizeParam: null,
  cursorParam: 'cursor',
  offsetParam: 'offset',
  itemsPath: null,
  nextCursorPath: null,
  totalPath: null,
  pageSize: null,
  maxPages: 10,
  maxItems: 500,
  resume: false,
};

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function asBoundedInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

/** Lit `metadata.api_pagination` de façon défensive (bornes strictes). */
export function readApiPaginationConfig(metadata: unknown): ApiPaginationConfig {
  const meta =
    metadata && typeof metadata === 'object'
      ? (metadata as Record<string, unknown>)
      : {};
  const raw =
    meta.api_pagination && typeof meta.api_pagination === 'object'
      ? (meta.api_pagination as Record<string, unknown>)
      : {};
  const modeRaw = String(raw.mode ?? 'NONE').trim().toUpperCase();
  const mode: ApiPaginationMode =
    modeRaw === 'PAGE' || modeRaw === 'OFFSET' || modeRaw === 'CURSOR'
      ? modeRaw
      : 'NONE';
  const pageSizeRaw = Number(raw.pageSize);
  return {
    mode,
    pageParam: asNonEmptyString(raw.pageParam) ?? 'page',
    sizeParam: asNonEmptyString(raw.sizeParam),
    cursorParam: asNonEmptyString(raw.cursorParam) ?? 'cursor',
    offsetParam: asNonEmptyString(raw.offsetParam) ?? 'offset',
    itemsPath: asNonEmptyString(raw.itemsPath),
    nextCursorPath: asNonEmptyString(raw.nextCursorPath),
    totalPath: asNonEmptyString(raw.totalPath),
    pageSize:
      Number.isFinite(pageSizeRaw) && pageSizeRaw > 0
        ? Math.min(500, Math.floor(pageSizeRaw))
        : null,
    maxPages: asBoundedInt(raw.maxPages, 10, 1, 100),
    maxItems: asBoundedInt(raw.maxItems, 500, 1, 5000),
    resume: raw.resume === true,
  };
}

/** Lit une valeur par chemin pointé (`a.b.c`) dans un payload JSON. */
export function readPath(payload: unknown, path: string | null): unknown {
  if (!path) return undefined;
  let current: any = payload;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'undefined' && typeof current !== 'object') {
      return undefined;
    }
    current = current?.[segment];
  }
  return current;
}

/**
 * Extrait le tableau d'éléments d'une page API.
 * Ordre : `itemsPath` explicite, puis conventions historiques
 * (`items`, `data`, tableau racine), sinon page unique `[payload]`.
 */
export function extractApiItems(
  payload: unknown,
  config: ApiPaginationConfig,
): any[] {
  if (config.itemsPath) {
    const value = readPath(payload, config.itemsPath);
    if (Array.isArray(value)) return value;
    return value === undefined || value === null ? [] : [value];
  }
  if (Array.isArray(payload)) return payload;
  const obj = payload as Record<string, unknown> | null;
  if (obj && typeof obj === 'object') {
    if (Array.isArray(obj.items)) return obj.items;
    if (Array.isArray(obj.data)) return obj.data;
    if (Array.isArray(obj.results)) return obj.results;
  }
  return [payload];
}

/** Curseur de la page suivante (mode CURSOR), ou `null` si fin de collection. */
export function extractNextCursor(
  payload: unknown,
  config: ApiPaginationConfig,
): string | null {
  const candidates = [
    config.nextCursorPath ? readPath(payload, config.nextCursorPath) : undefined,
    (payload as any)?.next_cursor,
    (payload as any)?.nextCursor,
    (payload as any)?.next,
    (payload as any)?.pagination?.next_cursor,
    (payload as any)?.meta?.next_cursor,
  ];
  for (const candidate of candidates) {
    const text = asNonEmptyString(candidate);
    if (text) return text;
  }
  return null;
}

/** Total d'éléments annoncé par l'API, ou `null` si non exposé. */
export function extractTotalCount(
  payload: unknown,
  config: ApiPaginationConfig,
): number | null {
  const candidates = [
    config.totalPath ? readPath(payload, config.totalPath) : undefined,
    (payload as any)?.total,
    (payload as any)?.total_count,
    (payload as any)?.pagination?.total,
    (payload as any)?.meta?.total,
  ];
  for (const candidate of candidates) {
    const n = Number(candidate);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  return null;
}

/**
 * URL de la requête pour une page donnée, compte tenu de la reprise.
 *
 * En mode PAGE/OFFSET avec `resume`, on repart de la page déjà collectée
 * (`sync_state.api_page`) plutôt que de la page 1 : les éléments déjà
 * persistés sont dédupliqués en aval par leur hash scopé source, et les
 * pages antérieures ne sont pas re-téléchargées.
 */
export function buildPageUrl(
  baseUrl: string,
  config: ApiPaginationConfig,
  pageIndex: number,
  syncState: SourceSyncState,
  cursorOverride?: string | null,
): string {
  const url = new URL(baseUrl);
  if (config.sizeParam && config.pageSize) {
    url.searchParams.set(config.sizeParam, String(config.pageSize));
  }
  switch (config.mode) {
    case 'PAGE': {
      const startPage =
        config.resume && syncState.api_page ? syncState.api_page : 1;
      url.searchParams.set(config.pageParam, String(startPage + pageIndex));
      break;
    }
    case 'OFFSET': {
      const size = config.pageSize ?? 50;
      const startOffset =
        config.resume && syncState.api_page
          ? (syncState.api_page - 1) * size
          : 0;
      url.searchParams.set(config.offsetParam, String(startOffset + pageIndex * size));
      if (config.sizeParam) {
        url.searchParams.set(config.sizeParam, String(size));
      }
      break;
    }
    case 'CURSOR': {
      const cursor =
        pageIndex === 0
          ? config.resume
            ? syncState.api_cursor
            : null
          : cursorOverride ?? null;
      if (cursor) url.searchParams.set(config.cursorParam, cursor);
      break;
    }
    case 'NONE':
      break;
  }
  return url.toString();
}

/** Identifiant externe stable d'un élément API (pour la reprise cursor). */
export function externalIdOf(item: any): string | null {
  if (!item || typeof item !== 'object') return null;
  const candidates = [item.id, item._id, item.uuid, item.guid, item.url, item.link];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return String(candidate);
    }
  }
  return null;
}
