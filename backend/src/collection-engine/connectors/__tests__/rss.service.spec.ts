import axios from 'axios';
import { RssService } from '../rss.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const LONG_TEXT =
  'Contenu suffisamment long pour éviter le scraping complémentaire. '.repeat(6);

function feedWith(title: string, body: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0"><channel>',
    '<title>Flux test</title><link>https://example.test/</link><description>d</description>',
    `<item><title>${title}</title><link>https://example.test/a1</link>`,
    `<description>${body}</description>`,
    '<pubDate>Mon, 21 Dec 2026 08:00:00 GMT</pubDate><guid>a1</guid></item>',
    '</channel></rss>',
  ].join('');
}

const ATOM_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<feed xmlns="http://www.w3.org/2005/Atom">',
  '<title>Flux Atom</title><id>urn:example:feed</id>',
  '<link href="https://example.test/"/>',
  '<updated>2026-12-21T08:00:00Z</updated>',
  '<entry><title>Article Atom</title>',
  '<link href="https://example.test/atom-1"/>',
  `<summary>${LONG_TEXT}</summary>`,
  '<published>2026-12-21T08:00:00Z</published><id>urn:example:atom-1</id></entry>',
  '</feed>',
].join('');

describe('RssService', () => {
  const polite = {
    run: (_url: string, request: () => Promise<unknown>) => request(),
    httpAgent: () => undefined,
    httpsAgent: () => undefined,
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('retourne une liste vide pour un flux valide sans article', async () => {
    const service = new RssService(polite);
    (mockedAxios.get as jest.Mock).mockResolvedValue({
      status: 200,
      data: feedWith('Sans article', LONG_TEXT).replace(/<item>[\s\S]*<\/item>/, ''),
      headers: {},
    });

    await expect(service.fetch('https://example.test/feed.xml')).resolves.toEqual([]);
  });

  it('propage une erreur de flux au lieu de la convertir en liste vide', async () => {
    const service = new RssService(polite);
    (mockedAxios.get as jest.Mock).mockRejectedValue(new Error('HTTP 503'));

    await expect(service.fetch('https://example.test/feed.xml')).rejects.toThrow(
      'Échec de collecte RSS (https://example.test/feed.xml): HTTP 503',
    );
  });

  it('CH-1A P0 : le chemin sans validateur télécharge avec borne de taille et agents sûrs', async () => {
    const service = new RssService(polite);
    (mockedAxios.get as jest.Mock).mockResolvedValue({
      status: 200,
      data: feedWith('Article borné', LONG_TEXT),
      headers: {},
    });

    const items = await service.fetch('https://example.test/feed.xml');

    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Article borné');
    const callArgs = (mockedAxios.get as jest.Mock).mock.calls[0][1];
    expect(callArgs.maxContentLength).toBeGreaterThan(0);
    expect(callArgs.maxBodyLength).toBe(callArgs.maxContentLength);
    expect(callArgs).toHaveProperty('httpAgent');
    expect(callArgs).toHaveProperty('httpsAgent');
    expect(callArgs.beforeRedirect).toBeInstanceOf(Function);
  });

  it('CH-1A P2 : un flux Atom est parsé comme RSS', async () => {
    const service = new RssService(polite);
    (mockedAxios.get as jest.Mock).mockResolvedValue({
      status: 200,
      data: ATOM_XML,
      headers: {},
    });

    const items = await service.fetch('https://example.test/feed.atom');

    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Article Atom');
    expect(items[0].url).toBe('https://example.test/atom-1');
  });

  it('CH-1A P2 : un flux mal formé remonte en échec explicite', async () => {
    const service = new RssService(polite);
    (mockedAxios.get as jest.Mock).mockResolvedValue({
      status: 200,
      data: '<rss><channel><item><title>cassé',
      headers: {},
    });

    await expect(service.fetch('https://example.test/feed.xml')).rejects.toThrow(
      'Échec de collecte RSS',
    );
  });
});
