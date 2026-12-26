import {
  EMPTY_SYNC_STATE,
  applySyncFailure,
  applySyncSuccess,
  conditionalHeaders,
  readSyncState,
  validatorsFromHeaders,
  withSyncState,
} from '../sync-state';
import {
  buildPageUrl,
  extractApiItems,
  extractNextCursor,
  extractTotalCount,
  readApiPaginationConfig,
} from '../api-pagination';

const NOW = new Date('2026-12-26T10:00:00.000Z');

describe('sync-state — lecture défensive', () => {
  it('retourne un état vide pour metadata absente ou malformée', () => {
    expect(readSyncState(null)).toEqual(EMPTY_SYNC_STATE);
    expect(readSyncState(undefined)).toEqual(EMPTY_SYNC_STATE);
    expect(readSyncState({ sync_state: 'garbage' })).toEqual(EMPTY_SYNC_STATE);
    expect(readSyncState({ autre: 1 })).toEqual(EMPTY_SYNC_STATE);
  });

  it('lit les champs valides et ignore les valeurs invalides', () => {
    const state = readSyncState({
      sync_state: {
        etag: '"abc"',
        last_modified: 'Wed, 21 Oct 2015 07:28:00 GMT',
        api_page: 3,
        consecutive_failures: -5,
        runs_total: 'nope',
        last_outcome: 'INVENTED',
      },
    });
    expect(state.etag).toBe('"abc"');
    expect(state.api_page).toBe(3);
    expect(state.consecutive_failures).toBe(0);
    expect(state.runs_total).toBe(0);
    expect(state.last_outcome).toBeNull();
  });
});

describe('sync-state — transitions', () => {
  it('un succès 200 avance les validateurs et remet les échecs à 0', () => {
    const prev = {
      ...EMPTY_SYNC_STATE,
      etag: '"old"',
      consecutive_failures: 2,
      runs_total: 5,
      runs_succeeded: 3,
    };
    const next = applySyncSuccess(
      prev,
      { outcome: 'SUCCESS', etag: '"new"', lastModified: 'LM', itemsCount: 7 },
      NOW,
    );
    expect(next.etag).toBe('"new"');
    expect(next.last_modified).toBe('LM');
    expect(next.consecutive_failures).toBe(0);
    expect(next.runs_total).toBe(6);
    expect(next.runs_succeeded).toBe(4);
    expect(next.last_items_count).toBe(7);
    expect(next.last_success_at).toBe(NOW.toISOString());
  });

  it('un 304 conserve les validateurs précédents', () => {
    const prev = { ...EMPTY_SYNC_STATE, etag: '"keep"', last_modified: 'LM1' };
    const next = applySyncSuccess(
      prev,
      { outcome: 'NOT_MODIFIED', itemsCount: 0 },
      NOW,
    );
    expect(next.etag).toBe('"keep"');
    expect(next.last_modified).toBe('LM1');
    expect(next.last_outcome).toBe('NOT_MODIFIED');
  });

  it('un échec ne fait jamais avancer validateurs ni curseurs', () => {
    const prev = {
      ...EMPTY_SYNC_STATE,
      etag: '"keep"',
      api_cursor: 'cur-9',
      api_page: 4,
      consecutive_failures: 1,
      runs_total: 3,
    };
    const next = applySyncFailure(prev, 'HTTP 503', NOW);
    expect(next.etag).toBe('"keep"');
    expect(next.api_cursor).toBe('cur-9');
    expect(next.api_page).toBe(4);
    expect(next.consecutive_failures).toBe(2);
    expect(next.runs_total).toBe(4);
    expect(next.last_error).toBe('HTTP 503');
  });

  it('withSyncState fusionne sans écraser les autres clés metadata', () => {
    const merged = withSyncState(
      { renderingMode: 'AUTO', api_key: 'secret' },
      EMPTY_SYNC_STATE,
    );
    expect(merged.renderingMode).toBe('AUTO');
    expect(merged.api_key).toBe('secret');
    expect(merged.sync_state).toEqual(EMPTY_SYNC_STATE);
  });

  it('conditionalHeaders et validatorsFromHeaders sont complémentaires', () => {
    const state = { ...EMPTY_SYNC_STATE, etag: '"e1"', last_modified: 'LM' };
    expect(conditionalHeaders(state)).toEqual({
      'If-None-Match': '"e1"',
      'If-Modified-Since': 'LM',
    });
    expect(conditionalHeaders(EMPTY_SYNC_STATE)).toEqual({});
    expect(
      validatorsFromHeaders({ ETag: '"e2"', 'Last-Modified': 'LM2' }),
    ).toEqual({ etag: '"e2"', lastModified: 'LM2' });
    expect(validatorsFromHeaders(null)).toEqual({
      etag: null,
      lastModified: null,
    });
  });
});

describe('api-pagination — configuration', () => {
  it('sans configuration : mode NONE, un seul appel (comportement historique)', () => {
    const config = readApiPaginationConfig(null);
    expect(config.mode).toBe('NONE');
    expect(config.maxPages).toBe(10);
    expect(config.resume).toBe(false);
  });

  it('borne les valeurs aberrantes', () => {
    const config = readApiPaginationConfig({
      api_pagination: { mode: 'page', maxPages: 99999, maxItems: -1 },
    });
    expect(config.mode).toBe('PAGE');
    expect(config.maxPages).toBe(100);
    expect(config.maxItems).toBe(1);
  });
});

describe('api-pagination — extraction', () => {
  const config = readApiPaginationConfig({
    api_pagination: { mode: 'CURSOR', itemsPath: 'results.items' },
  });

  it('extrait les items par chemin explicite puis par conventions', () => {
    expect(
      extractApiItems({ results: { items: [1, 2] } }, config),
    ).toEqual([1, 2]);
    const none = readApiPaginationConfig(null);
    expect(extractApiItems([1], none)).toEqual([1]);
    expect(extractApiItems({ items: [3] }, none)).toEqual([3]);
    expect(extractApiItems({ data: [4] }, none)).toEqual([4]);
  });

  it('extrait curseur suivant et total depuis les champs usuels', () => {
    expect(extractNextCursor({ next_cursor: 'c2' }, config)).toBe('c2');
    expect(extractNextCursor({ next_cursor: null }, config)).toBeNull();
    expect(extractTotalCount({ total: 42 }, config)).toBe(42);
    expect(extractTotalCount({}, config)).toBeNull();
  });
});

describe('api-pagination — URLs de pages et reprise', () => {
  it('mode PAGE sans reprise : page=1,2,3…', () => {
    const config = readApiPaginationConfig({
      api_pagination: { mode: 'PAGE', pageSize: 50, sizeParam: 'per_page' },
    });
    expect(buildPageUrl('https://api.test/x', config, 0, EMPTY_SYNC_STATE)).toBe(
      'https://api.test/x?per_page=50&page=1',
    );
    expect(buildPageUrl('https://api.test/x', config, 1, EMPTY_SYNC_STATE)).toBe(
      'https://api.test/x?per_page=50&page=2',
    );
  });

  it('mode PAGE avec reprise : repart de api_page persisté', () => {
    const config = readApiPaginationConfig({
      api_pagination: { mode: 'PAGE', resume: true },
    });
    const state = { ...EMPTY_SYNC_STATE, api_page: 4 };
    expect(buildPageUrl('https://api.test/x', config, 0, state)).toBe(
      'https://api.test/x?page=4',
    );
  });

  it('mode CURSOR avec reprise : repart du curseur persisté', () => {
    const config = readApiPaginationConfig({
      api_pagination: { mode: 'CURSOR', resume: true },
    });
    const state = { ...EMPTY_SYNC_STATE, api_cursor: 'cur-9' };
    expect(buildPageUrl('https://api.test/x', config, 0, state)).toBe(
      'https://api.test/x?cursor=cur-9',
    );
    expect(buildPageUrl('https://api.test/x', config, 1, state, 'cur-10')).toBe(
      'https://api.test/x?cursor=cur-10',
    );
  });

  it('mode OFFSET : offset croissant par taille de page', () => {
    const config = readApiPaginationConfig({
      api_pagination: { mode: 'OFFSET', pageSize: 25, sizeParam: 'limit' },
    });
    expect(buildPageUrl('https://api.test/x', config, 2, EMPTY_SYNC_STATE)).toBe(
      'https://api.test/x?limit=25&offset=50',
    );
  });
});
