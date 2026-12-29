import { RobotsCache } from '../../../common/http-politeness';
import { BrowserSafety } from '../../../common/browser-safety';
import { BrowserService } from '../browser.service';
import { SourceRouter } from '../source-router.service';
import { WebService } from '../web.service';
import { RssService } from '../rss.service';
import { startFixtureServer, FixtureServer } from './fixtures-server';

/**
 * Tests du connecteur navigateur et du routeur de sources.
 *
 * Tout passe par un serveur de fixtures local : aucun appel au réseau réel,
 * aucune dépendance à un site public. Les navigateurs sont réels (Chromium).
 */

process.env.COLLECT_MIN_HOST_DELAY_MS = '0';
process.env.COLLECT_BROWSER_NAV_TIMEOUT_MS = '2500';
process.env.COLLECT_BROWSER_SETTLE_MS = '1500';
process.env.COLLECT_BROWSER_SCROLL_STEPS = '14';
process.env.COLLECT_BROWSER_SCROLL_DELAY_MS = '150';
process.env.COLLECT_BROWSER_MIN_BROWSE_MS = '2200';
process.env.COLLECT_BROWSER_INDEX_PAGES = '2';
process.env.COLLECT_BROWSER_MAX_PAGES_PER_RUN = '12';
process.env.COLLECT_BROWSER_MAX_PAGES = '1';
// PR #25 : JavaScript distant désactivé par défaut. Ces fixtures sont un
// serveur local de test (127.0.0.1) qui sert des pages SPA contrôlées ;
// l'opt-in est donc activé ici uniquement, jamais en production par défaut.
process.env.COLLECT_BROWSER_JAVASCRIPT_ENABLED = 'true';

jest.setTimeout(90_000);

const allowAllRobots = {
  isAllowed: async () => true,
  crawlDelayFor: () => undefined,
  clear: () => undefined,
} as unknown as RobotsCache;

/**
 * Les fixtures écoutent sur `127.0.0.1`, que `PoliteHttp` refuse par sécurité
 * (SSRF). La couche HTTP de sécurité est déjà testée par
 * `common/__tests__/security.spec.ts` ; ici, on la remplace par un passe-plat
 * pour isoler le comportement du routeur et du navigateur.
 */
const passthroughHttp = {
  run: async (_url: string, fn: () => Promise<unknown>) => fn(),
  httpAgent: () => undefined,
  httpsAgent: () => undefined,
} as any;

describe('Connecteur navigateur et routeur de sources', () => {
  let fixtures: FixtureServer;
  let browser: BrowserService;
  let router: SourceRouter;
  let safety: BrowserSafety;

  beforeAll(async () => {
    fixtures = await startFixtureServer();
    safety = new BrowserSafety({ allowLoopback: true, dnsCacheTtlMs: 0 });
    browser = new BrowserService(safety, allowAllRobots);
    const web = new WebService(
      new RssService(passthroughHttp),
      passthroughHttp,
    );
    router = new SourceRouter(web, browser);
  });

  beforeEach(() => {
    router.startRun();
  });

  afterAll(async () => {
    await browser.close();
    await fixtures.close();
  });

  it('1. HTML statique : HTTP seul, aucun navigateur lancé', async () => {
    const result = await router.fetchWebSource(
      `${fixtures.baseUrl}/static.html`,
      'AUTO',
    );

    expect(result.provenance.rendering).toBe('HTTP');
    expect(result.provenance.reason).toContain('HTTP_SUFFICIENT');
    expect(result.items).toHaveLength(3);
    expect(browser.state().launched).toBe(false);
  });

  it('2. SPA : AUTO bascule vers le navigateur', async () => {
    const result = await router.fetchWebSource(`${fixtures.baseUrl}/spa`, 'AUTO');

    expect(result.provenance.rendering).toBe('BROWSER');
    expect(result.provenance.reason).toBe('JS_RENDER_REQUIRED');
    expect(result.provenance.javascript_signals).toContain('empty_app_mount');
    expect(result.items).toHaveLength(3);
    expect(result.items[0].content.length).toBeGreaterThan(500);
  });

  it('3. contenu injecté après 2 secondes : collecté', async () => {
    const result = await router.fetchWebSource(
      `${fixtures.baseUrl}/delayed`,
      'AUTO',
    );

    expect(result.provenance.rendering).toBe('BROWSER');
    expect(result.items).toHaveLength(3);
  });

  it('4. infinite scroll : liens de plusieurs chargements', async () => {
    const result = await router.fetchWebSource(
      `${fixtures.baseUrl}/infinite`,
      'AUTO',
    );

    expect(result.provenance.rendering).toBe('BROWSER');
    const urls = new Set(result.items.map((item) => item.url));
    expect(urls.size).toBeGreaterThanOrEqual(5);
  });

  it('5. liste virtualisée : les éléments sortis du DOM sont collectés', async () => {
    const index = await browser.fetchIndex(`${fixtures.baseUrl}/virtual`);

    const numbers = index.links
      .map((link) => Number(/article-(\d+)/.exec(link.url)?.[1] ?? 0))
      .filter(Boolean);
    expect(numbers.length).toBeGreaterThanOrEqual(8);
    // Les premiers et les derniers éléments n'existent jamais en même temps
    // dans le DOM : les deux doivent pourtant être présents.
    expect(Math.min(...numbers)).toBeLessThanOrEqual(3);
    expect(Math.max(...numbers)).toBeGreaterThanOrEqual(12);
    expect(index.scrolls).toBeGreaterThan(2);
  });

  it('6. pagination dynamique : la page suivante est suivie', async () => {
    const index = await browser.fetchIndex(`${fixtures.baseUrl}/paginated`);

    expect(index.indexPages).toBe(2);
    expect(index.links.length).toBeGreaterThanOrEqual(6);
  });

  it('7. délai de navigation : la page est fermée et l’erreur remonte', async () => {
    const before = browser.state().pagesUsedInRun;
    await expect(browser.fetchHtml(`${fixtures.baseUrl}/slow`)).rejects.toThrow(
      /timeout|Timeout/i,
    );
    expect(browser.state().activePages).toBe(0);
    expect(browser.state().pagesUsedInRun).toBe(before + 1);
  });

  it('8. site inaccessible : erreur isolée, pas de fuite de page', async () => {
    await expect(browser.fetchHtml('http://127.0.0.1:1/')).rejects.toThrow();
    expect(browser.state().activePages).toBe(0);
  });

  it('9. redirection vers une adresse privée : bloquée', async () => {
    const blockedBefore = safety.stats.blocked;
    await expect(
      browser.fetchHtml(`${fixtures.baseUrl}/redirect-private`),
    ).rejects.toThrow();
    expect(safety.stats.blocked).toBeGreaterThan(blockedBefore);
  });

  it('10. sous-ressource vers le réseau interne : requête avortée, page collectée', async () => {
    const result = await browser.fetchHtml(
      `${fixtures.baseUrl}/private-subresource`,
    );

    expect(result.html).toContain('article');
    expect(result.stats.blockedRequests).toBeGreaterThanOrEqual(2);
  });

  it('11. concurrence bornée : une seule page simultanée', async () => {
    const targets = [
      `${fixtures.baseUrl}/a/article-1`,
      `${fixtures.baseUrl}/a/article-2`,
      `${fixtures.baseUrl}/a/article-3`,
    ];
    const pages = await Promise.all(targets.map((url) => browser.fetchHtml(url)));

    expect(pages).toHaveLength(3);
    expect(browser.state().maxConcurrentPages).toBe(1);
    expect(browser.state().activePages).toBe(0);
  });

  it('12. empreinte identique entre HTTP et navigateur', async () => {
    const http = await router.fetchWebSource(
      `${fixtures.baseUrl}/static.html`,
      'HTTP_ONLY',
    );
    router.startRun();
    const rendered = await router.fetchWebSource(
      `${fixtures.baseUrl}/static.html`,
      'BROWSER',
    );

    expect(rendered.provenance.rendering).toBe('BROWSER');
    expect(rendered.items).toHaveLength(3);
    const httpHashes = new Set(http.items.map((item) => item.contentHash));
    rendered.items.forEach((item) => {
      expect(httpHashes.has(item.contentHash)).toBe(true);
    });
  });

  it('13. HTTP_ONLY sur une SPA : aucun navigateur', async () => {
    const result = await router.fetchWebSource(
      `${fixtures.baseUrl}/spa`,
      'HTTP_ONLY',
    );

    expect(result.provenance.rendering).toBe('HTTP');
    expect(result.provenance.reason).toBe('HTTP_ONLY_REQUESTED');
    expect(result.items).toHaveLength(0);
    expect(result.provenance.browser).toBeUndefined();
  });

  it('14. refus d’accès HTTP 403 : pas de bascule navigateur', async () => {
    const pagesBefore = browser.state().pagesUsedInRun;
    await expect(
      router.fetchWebSource(`${fixtures.baseUrl}/forbidden`, 'AUTO'),
    ).rejects.toThrow();
    expect(browser.state().pagesUsedInRun).toBe(pagesBefore);
  });

  it('15. robots.txt refusant l’URL : navigation bloquée avant chargement', async () => {
    const denyingRobots = {
      isAllowed: async (url: string) => !url.includes('/secret'),
      crawlDelayFor: () => undefined,
      clear: () => undefined,
    } as unknown as RobotsCache;

    const guarded = new BrowserService(safety, denyingRobots);
    try {
      await expect(
        guarded.fetchHtml(`${fixtures.baseUrl}/secret`),
      ).rejects.toThrow(/robots\.txt/);
      expect(guarded.state().activePages).toBe(0);
    } finally {
      await guarded.close();
    }
  });

  it('17. CH-1A P2 : SPA React (data-reactroot) bascule AUTO -> BROWSER', async () => {
    const result = await router.fetchWebSource(
      `${fixtures.baseUrl}/react`,
      'AUTO',
    );

    expect(result.provenance.rendering).toBe('BROWSER');
    expect(result.provenance.javascript_signals).toContain('react_root');
    expect(result.items).toHaveLength(3);
  });

  it('18. CH-1A P2 : SPA Vue (__VUE__) bascule AUTO -> BROWSER', async () => {
    const result = await router.fetchWebSource(
      `${fixtures.baseUrl}/vue`,
      'AUTO',
    );

    expect(result.provenance.rendering).toBe('BROWSER');
    expect(result.items).toHaveLength(3);
  });

  it('19. CH-1A P2 : page vide rendue -> 0 article, aucune erreur', async () => {
    const result = await router.fetchWebSource(
      `${fixtures.baseUrl}/empty`,
      'AUTO',
    );

    expect(result.items).toHaveLength(0);
  });

  it('20. CH-1A P2 : Chromium qui ne démarre pas -> erreur explicite, 0 page active', async () => {
    const broken = new BrowserService(safety, allowAllRobots);
    // Échec de lancement déterministe : `getBrowser` doit le convertir en
    // ServiceUnavailable explicite sans laisser de page active.
    (broken as any).getBrowser = async () => {
      throw new Error('Navigateur indisponible : chromium introuvable (fixture)');
    };
    await expect(
      broken.fetchHtml(`${fixtures.baseUrl}/static.html`),
    ).rejects.toThrow(/Navigateur indisponible/);
    expect(broken.state().activePages).toBe(0);
    await broken.close();
  });

  it('16. fermeture : navigateur arrêté, aucune page active', async () => {
    await browser.fetchHtml(`${fixtures.baseUrl}/static.html`);
    expect(browser.state().launched).toBe(true);

    await browser.close();

    expect(browser.state().launched).toBe(false);
    expect(browser.state().activePages).toBe(0);
  });
});
