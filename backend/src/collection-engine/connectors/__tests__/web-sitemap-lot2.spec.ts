import axios from 'axios';
import { WebService } from '../web.service';
import { EMPTY_SYNC_STATE } from '../sync-state';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const passthroughPolite = {
  run: async (_url: string, fn: () => Promise<unknown>) => fn(),
  httpAgent: () => undefined,
  httpsAgent: () => undefined,
} as any;

const rssStub = { fetch: jest.fn().mockResolvedValue([]) } as any;

const ARTICLE_HTML = `<!doctype html><html><head><title>Article</title></head><body>
<article><h1>Article complet</h1><p>${'Contenu détaillé de l’article. '.repeat(20)}</p></article>
</body></html>`;

const EMPTY_INDEX = `<!doctype html><html><head><title>Accueil</title></head><body><main>Bienvenue</main></body></html>`;

function sitemapXml(urls: string[]): string {
  const locs = urls.map((u) => `<url><loc>${u}</loc></url>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs}</urlset>`;
}

function sitemapIndexXml(children: string[]): string {
  const locs = children
    .map((u) => `<sitemap><loc>${u}</loc></sitemap>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs}</sitemapindex>`;
}

/** Routeur axios mocké : sert les URLs selon une table explicite. */
function mockRouter(routes: Record<string, { status?: number; data: string; headers?: any }>) {
  (mockedAxios.get as jest.Mock).mockImplementation(async (url: string) => {
    const key = Object.keys(routes).find((k) => url === k || url.startsWith(k));
    if (!key) throw new Error(`HTTP 404 ${url}`);
    const route = routes[key];
    return {
      status: route.status ?? 200,
      data: route.data,
      headers: route.headers ?? {},
      request: { res: { responseUrl: url } },
    };
  });
}

describe('WebService Lot 2 — découverte sitemap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('index sans article → /sitemap.xml découvert, articles collectés', async () => {
    const web = new WebService(rssStub, passthroughPolite);
    mockRouter({
      'https://site.test/robots.txt': { data: 'User-agent: *\nAllow: /\n' },
      'https://site.test/sitemap.xml': {
        data: sitemapXml([
          'https://site.test/articles/premier-article',
          'https://site.test/articles/deuxieme-article',
        ]),
      },
      'https://site.test/articles/': { data: ARTICLE_HTML },
      'https://site.test/': { data: EMPTY_INDEX },
    });

    const result = await web.fetchHttpDiagnostics('https://site.test/');

    expect(result.items).toHaveLength(2);
    expect(result.discovery?.source).toBe('SITEMAP');
    expect(result.items[0].url).toContain('premier-article');
  });

  it('index de sitemaps → descente d’un niveau', async () => {
    const web = new WebService(rssStub, passthroughPolite);
    mockRouter({
      'https://site.test/robots.txt': { data: 'User-agent: *\nAllow: /\n' },
      'https://site.test/sitemap.xml': {
        data: sitemapIndexXml(['https://site.test/sitemap-articles.xml']),
      },
      'https://site.test/sitemap-articles.xml': {
        data: sitemapXml(['https://site.test/articles/unique']),
      },
      'https://site.test/articles/': { data: ARTICLE_HTML },
      'https://site.test/': { data: EMPTY_INDEX },
    });

    const result = await web.fetchHttpDiagnostics('https://site.test/');

    expect(result.items).toHaveLength(1);
    expect(result.discovery?.source).toBe('SITEMAP_INDEX');
  });

  it('sitemap option désactivée → aucune découverte', async () => {
    const web = new WebService(rssStub, passthroughPolite);
    mockRouter({
      'https://site.test/': { data: EMPTY_INDEX },
    });

    const result = await web.fetchHttpDiagnostics('https://site.test/', {
      sitemap: false,
    });

    expect(result.items).toHaveLength(0);
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
  });

  it('304 conditionnel → notModified, zéro article, aucun sitemap tenté', async () => {
    const web = new WebService(rssStub, passthroughPolite);
    (mockedAxios.get as jest.Mock).mockResolvedValue({
      status: 304,
      data: '',
      headers: { etag: '"v9"' },
      request: { res: { responseUrl: 'https://site.test/' } },
    });

    const result = await web.fetchHttpDiagnostics('https://site.test/', {
      syncState: { ...EMPTY_SYNC_STATE, etag: '"v9"' },
    });

    expect(result.notModified).toBe(true);
    expect(result.items).toHaveLength(0);
    expect(result.etag).toBe('"v9"');
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    const sentHeaders = (mockedAxios.get as jest.Mock).mock.calls[0][1].headers;
    expect(sentHeaders['If-None-Match']).toBe('"v9"');
  });
});
