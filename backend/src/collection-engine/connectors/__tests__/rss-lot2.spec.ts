import axios from 'axios';
import { RssService } from '../rss.service';
import { EMPTY_SYNC_STATE } from '../sync-state';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const LONG_TEXT =
  'Contenu suffisamment long pour éviter le scraping complémentaire. '.repeat(6);
const FEED_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<rss version="2.0"><channel>',
  '<title>Flux test</title><link>https://example.test/</link><description>d</description>',
  '<item><title>Article un</title><link>https://example.test/a1</link>',
  `<description>${LONG_TEXT}</description>`,
  '<pubDate>Mon, 21 Dec 2026 08:00:00 GMT</pubDate><guid>a1</guid></item>',
  '</channel></rss>',
].join('');

function passthroughPolite() {
  return {
    run: async (_url: string, fn: () => Promise<unknown>) => fn(),
    httpAgent: () => undefined,
    httpsAgent: () => undefined,
  } as any;
}

describe('RssService Lot 2 — incrémental ETag/Last-Modified', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('sans validateur : télécharge le flux borné (CH-1A P0) puis parse', async () => {
    const service = new RssService(passthroughPolite());
    (mockedAxios.get as jest.Mock).mockResolvedValue({
      status: 200,
      data: FEED_XML,
      headers: {},
    });

    const result = await service.fetchWithState(
      'https://example.test/feed.xml',
      EMPTY_SYNC_STATE,
    );

    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    const callArgs = (mockedAxios.get as jest.Mock).mock.calls[0][1];
    expect(callArgs.maxContentLength).toBeGreaterThan(0);
    expect(result.notModified).toBe(false);
    expect(result.etag).toBeNull();
    expect(result.lastModified).toBeNull();
    expect(result.items).toHaveLength(1);
    expect(result.items[0].title).toBe('Article un');
  });

  it('avec ETag : requête conditionnelle, 200 parsé, nouveaux validateurs retournés', async () => {
    const service = new RssService(passthroughPolite());
    (mockedAxios.get as jest.Mock).mockResolvedValue({
      status: 200,
      data: FEED_XML,
      headers: { etag: '"v2"', 'last-modified': 'Mon, 21 Dec 2026 08:00:00 GMT' },
    });

    const result = await service.fetchWithState(
      'https://example.test/feed.xml',
      { ...EMPTY_SYNC_STATE, etag: '"v1"' },
    );

    const callArgs = (mockedAxios.get as jest.Mock).mock.calls[0][1];
    expect(callArgs.headers['If-None-Match']).toBe('"v1"');
    expect(result.notModified).toBe(false);
    expect(result.etag).toBe('"v2"');
    expect(result.lastModified).toBe('Mon, 21 Dec 2026 08:00:00 GMT');
    expect(result.items).toHaveLength(1);
    expect(result.items[0].title).toBe('Article un');
  });

  it('304 : notModified=true, zéro article, aucune erreur', async () => {
    const service = new RssService(passthroughPolite());
    (mockedAxios.get as jest.Mock).mockResolvedValue({
      status: 304,
      data: '',
      headers: {},
    });

    const result = await service.fetchWithState(
      'https://example.test/feed.xml',
      { ...EMPTY_SYNC_STATE, etag: '"v1"', last_modified: 'LM' },
    );

    expect(result).toEqual({
      items: [],
      notModified: true,
      etag: null,
      lastModified: null,
    });
  });

  it('erreur réseau en mode conditionnel : remonte comme échec RSS (jamais liste vide silencieuse)', async () => {
    const service = new RssService(passthroughPolite());
    (mockedAxios.get as jest.Mock).mockRejectedValue(new Error('ECONNRESET'));

    await expect(
      service.fetchWithState('https://example.test/feed.xml', {
        ...EMPTY_SYNC_STATE,
        etag: '"v1"',
      }),
    ).rejects.toThrow('Échec de collecte RSS (https://example.test/feed.xml)');
  });
});
