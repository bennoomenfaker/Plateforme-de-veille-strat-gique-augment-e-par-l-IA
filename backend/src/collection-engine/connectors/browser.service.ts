import {
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Browser, BrowserContext, Page } from 'playwright';
import { RobotsCache } from '../../common/http-politeness';
import { BrowserSafety } from '../../common/browser-safety';
import {
  ARTICLE_LINK_SELECTORS,
  absoluteUrl,
  isNavigationLink,
} from './html-extract';

/**
 * Connecteur navigateur (Playwright/Chromium).
 *
 * Rôle : rendre le JavaScript **uniquement** quand le HTML statique ne contient
 * pas les informations demandées. Ce service ne décide jamais seul : le
 * `SourceRouter` décide, ce service exécute et mesure.
 *
 * Garanties de sécurité appliquées à **toutes** les requêtes :
 *  - robots.txt avant chaque navigation ;
 *  - cadence par hôte (`HostLimiter` de `PoliteHttp` n'est pas réutilisé ici
 *    car il n'expose pas la cadence ; un délai propre est appliqué) ;
 *  - interception `context.route('**\/*')` avec `BrowserSafety` (schémas,
 *    plages privées, DNS, taille annoncée) ;
 *  - Service Workers bloqués (ils échappent à l'interception de route) ;
 *  - WebSockets fermés dès l'ouverture ;
 *  - téléchargements refusés et annulés ;
 *  - iframes tierces : mêmes règles que le reste (interception globale).
 *
 * Garanties de ressources :
 *  - une seule instance Chromium, lancée à la demande ;
 *  - un nombre borné de pages simultanées (1 par défaut) ;
 *  - délai de navigation, budget global et nombre de défilements bornés ;
 *  - fermeture systématique des pages et contextes dans `finally` ;
 *  - fermeture du navigateur par `close()` et `onModuleDestroy()`.
 */

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

export interface BrowserRunStats {
  pagesOpened: number;
  pagesClosed: number;
  requests: number;
  blockedRequests: number;
  websocketsBlocked: number;
  downloadsBlocked: number;
  durationMs: number;
}

export interface BrowserIndexResult {
  links: Array<{ title: string; url: string }>;
  html: string;
  finalUrl: string;
  scrolls: number;
  indexPages: number;
  stats: BrowserRunStats;
}

export interface BrowserHtmlResult {
  html: string;
  finalUrl: string;
  stats: BrowserRunStats;
}

const SAFETY_ROUTE = '**/*';

@Injectable()
export class BrowserService implements OnModuleDestroy {
  private readonly logger = new Logger(BrowserService.name);

  private browser: Browser | null = null;
  private launching: Promise<Browser> | null = null;

  private active = 0;
  private readonly queue: Array<() => void> = [];

  private runStartedAt: number | null = null;
  private deadline = 0;
  private readonly perRun = { pages: 0, ms: 0 };

  readonly enabled =
    (process.env.COLLECT_BROWSER_ENABLED ?? 'true').toLowerCase() !== 'false';
  /** Le code distant n'est jamais exécuté sans opt-in explicite. */
  readonly javascriptEnabled =
    (process.env.COLLECT_BROWSER_JAVASCRIPT_ENABLED ?? 'false').toLowerCase() === 'true';
  private readonly maxConcurrentPages = Math.max(
    1,
    envNumber('COLLECT_BROWSER_MAX_PAGES', 1),
  );
  private readonly navigationTimeoutMs = envNumber(
    'COLLECT_BROWSER_NAV_TIMEOUT_MS',
    20_000,
  );
  private readonly settleTimeoutMs = envNumber(
    'COLLECT_BROWSER_SETTLE_MS',
    5_000,
  );
  private readonly scrollSteps = Math.max(
    0,
    envNumber('COLLECT_BROWSER_SCROLL_STEPS', 10),
  );
  private readonly scrollDelayMs = envNumber(
    'COLLECT_BROWSER_SCROLL_DELAY_MS',
    400,
  );
  private readonly maxIndexPages = Math.max(
    1,
    envNumber('COLLECT_BROWSER_INDEX_PAGES', 1),
  );
  private readonly maxLinks = Math.max(1, envNumber('COLLECT_BROWSER_MAX_LINKS', 20));
  /**
   * Durée minimale d'observation d'une page avant d'arrêter le défilement sur
   * « aucun lien nouveau ». Sans ce plancher, un contenu injecté après 2 s
   * serait manqué : deux tours vides suffisent à 400 ms d'intervalle.
   */
  private readonly minBrowseMs = envNumber(
    'COLLECT_BROWSER_MIN_BROWSE_MS',
    2_500,
  );
  private readonly budgetMs = envNumber('COLLECT_BROWSER_BUDGET_MS', 90_000);
  private readonly maxPagesPerRun = Math.max(
    1,
    envNumber('COLLECT_BROWSER_MAX_PAGES_PER_RUN', 4),
  );

  private readonly hostLastRequestAt = new Map<string, number>();
  private readonly hostDelayMs = envNumber('COLLECT_MIN_HOST_DELAY_MS', 1000);

  constructor(
    private readonly safety: BrowserSafety,
    private readonly robots: RobotsCache,
  ) {}

  /** Ouvre un budget pour une collecte. Appelé par le routeur en début de run. */
  startRun(): void {
    this.runStartedAt = Date.now();
    this.deadline = Date.now() + this.budgetMs;
    this.perRun.pages = 0;
    this.perRun.ms = 0;
  }

  /** Budget restant, en millisecondes (0 si le budget est épuisé). */
  budgetRemainingMs(): number {
    if (!this.runStartedAt) return this.budgetMs;
    return Math.max(0, this.deadline - Date.now());
  }

  /** Vrai si une nouvelle page navigateur peut être ouverte pour ce run. */
  canOpenPage(): boolean {
    if (!this.enabled) return false;
    if (this.budgetRemainingMs() <= 0) return false;
    return this.perRun.pages < this.maxPagesPerRun;
  }

  /** Informations de diagnostic (tests, logs, rapport). */
  state() {
    return {
      enabled: this.enabled,
      launched: this.browser !== null,
      activePages: this.active,
      maxConcurrentPages: this.maxConcurrentPages,
      pagesUsedInRun: this.perRun.pages,
      maxPagesPerRun: this.maxPagesPerRun,
      budgetRemainingMs: this.budgetRemainingMs(),
      version: this.browser?.version() ?? null,
    };
  }

  /**
   * Ouvre un index (liste d'articles) et collecte les liens, en gérant :
   *  - le contenu chargé après le chargement initial ;
   *  - l'infinite scroll ;
   *  - les listes virtualisées (les éléments sont collectés avant de quitter
   *    le DOM) ;
   *  - une pagination « page suivante » (bornée par `COLLECT_BROWSER_INDEX_PAGES`).
   */
  async fetchIndex(url: string): Promise<BrowserIndexResult> {
    const started = Date.now();
    return this.withPage(url, async (page, session) => {
      await this.navigate(page, url);

      const links = new Map<string, { title: string; url: string }>();
      let scrolls = 0;
      let indexPages = 1;

      await this.collectRenderedLinks(page, links);

      while (indexPages < this.maxIndexPages) {
        const advanced = await this.goToNextIndexPage(page);
        if (!advanced) break;
        indexPages += 1;
        scrolls += await this.scrollAndCollect(page, links);
        await this.collectRenderedLinks(page, links);
      }

      scrolls += await this.scrollAndCollect(page, links);

      const html = await page.content();
      const finalUrl = page.url();

      return {
        links: Array.from(links.values()).slice(0, this.maxLinks),
        html,
        finalUrl,
        scrolls,
        indexPages,
        stats: this.buildStats(session, started),
      };
    });
  }

  /** Rend une page et renvoie son HTML final. */
  async fetchHtml(url: string): Promise<BrowserHtmlResult> {
    const started = Date.now();
    return this.withPage(url, async (page, session) => {
      await this.navigate(page, url);
      return {
        html: await page.content(),
        finalUrl: page.url(),
        stats: this.buildStats(session, started),
      };
    });
  }

  /** Ferme le navigateur (fin de collecte ou arrêt du module). */
  async close(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    this.launching = null;
    if (!browser) return;
    try {
      await browser.close();
      this.logger.log('Chromium fermé');
    } catch (error: any) {
      this.logger.warn(`Fermeture Chromium : ${error?.message ?? 'erreur'}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  // ─── Cycle de vie d'une page ───────────────────────────────────────────────

  private async withPage<T>(
    url: string,
    fn: (page: Page, session: SessionCounters) => Promise<T>,
  ): Promise<T> {
    if (!this.enabled) {
      throw new ServiceUnavailableException(
        'Mode navigateur désactivé (COLLECT_BROWSER_ENABLED=false)',
      );
    }
    if (this.budgetRemainingMs() <= 0) {
      throw new ServiceUnavailableException('Budget navigateur épuisé');
    }
    if (this.perRun.pages >= this.maxPagesPerRun) {
      throw new ServiceUnavailableException(
        `Plafond de pages navigateur atteint (${this.maxPagesPerRun})`,
      );
    }

    await this.acquireSlot();
    this.perRun.pages += 1;

    const started = Date.now();
    const session: SessionCounters = {
      pagesOpened: 1,
      pagesClosed: 0,
      requests: 0,
      blockedRequests: 0,
      websocketsBlocked: 0,
      downloadsBlocked: 0,
    };

    let context: BrowserContext | null = null;
    try {
      const browser = await this.getBrowser();
      context = await browser.newContext({
        javaScriptEnabled: this.javascriptEnabled,
        serviceWorkers: 'block',
        acceptDownloads: false,
        locale: 'fr-FR',
        viewport: { width: 1280, height: 720 },
        userAgent:
          'VeilleAI/2.0 (+collecte responsable; rendu navigateur) Chromium/' +
          browser.version(),
      });
      await this.installSafety(context, session);

      const page = await context.newPage();
      page.setDefaultTimeout(this.navigationTimeoutMs);
      page.setDefaultNavigationTimeout(this.navigationTimeoutMs);

      page.on('download', async (download) => {
        session.downloadsBlocked += 1;
        this.logger.warn(`[BROWSER] Téléchargement annulé : ${download.url()}`);
        await download.cancel().catch(() => undefined);
      });
      // Les WebSockets ne passent pas par `context.route` : ils sont
      // interceptés séparément puis fermés avant toute connexion.
      await page.routeWebSocket(/.*/, (socket) => {
        session.websocketsBlocked += 1;
        this.logger.warn(`[BROWSER] WebSocket refusé : ${socket.url()}`);
        socket.close();
      });

      return await fn(page, session);
    } finally {
      if (context) {
        await context.close().catch(() => undefined);
      }
      session.pagesClosed += 1;
      this.perRun.ms += Date.now() - started;
      this.releaseSlot();
    }
  }

  private async getBrowser(): Promise<Browser> {
    if (this.browser) return this.browser;
    if (!this.launching) {
      this.logger.log('Lancement de Chromium (headless)');
      // `playwright` réutilise le navigateur déjà présent dans
      // ~/.cache/ms-playwright (révision 1228) : aucun téléchargement.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { chromium } = require('playwright') as typeof import('playwright');
      this.launching = chromium
        .launch({
          headless: true,
          args: ['--disable-dev-shm-usage', '--disable-gpu', '--no-first-run'],
        })
        .then((browser) => {
          this.browser = browser;
          this.logger.log(`Chromium ${browser.version()} prêt`);
          return browser;
        })
        .catch((error) => {
          this.launching = null;
          this.logger.error(`Lancement Chromium impossible : ${error.message}`);
          throw new ServiceUnavailableException(
            'Navigateur indisponible : ' + error.message,
          );
        });
    }
    return this.launching;
  }

  private async acquireSlot(): Promise<void> {
    if (this.active < this.maxConcurrentPages) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active += 1;
  }

  private releaseSlot(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }

  // ─── Sécurité réseau de toutes les requêtes ────────────────────────────────

  private async installSafety(
    context: BrowserContext,
    session: SessionCounters,
  ): Promise<void> {
    await context.route(SAFETY_ROUTE, async (route) => {
      const request = route.request();
      const requestUrl = request.url();

      if (requestUrl === 'about:blank') {
        return route.continue();
      }

      const declared = Number(request.headers()['content-length'] || 0);
      const verdict = await this.safety.check(requestUrl, declared);
      if (!verdict.allowed) {
        session.blockedRequests += 1;
        this.logger.warn(
          `[BROWSER] Requête bloquée (${verdict.reason}) : ${verdict.detail ?? requestUrl}`,
        );
        return route.abort('blockedbyclient');
      }

      session.requests += 1;

      // Point critique démontré par `scripts/probe-redirect.ts` : avec
      // `route.continue()`, Playwright laisse le navigateur suivre une
      // redirection **sans repasser par le routeur**. La cible d'une
      // redirection ne serait donc jamais validée (SSRF).
      //
      // Solution : la requête est exécutée ici avec `maxRedirects: 0`, et
      // toute réponse 3xx est refusée. Le navigateur ne suit jamais de
      // redirection de lui-même ; une redirection légitime est résolue en
      // amont par `resolveRedirects()`, qui valide chaque saut.
      let response;
      try {
        response = await route.fetch({
          maxRedirects: 0,
          // Borné par le délai de navigation : une requête plus longue que
          // la page n'a aucune chance d'être utilisée.
          timeout: Math.max(
            1_000,
            Math.min(
              this.navigationTimeoutMs,
              this.budgetRemainingMs() || this.navigationTimeoutMs,
            ),
          ),
        });
      } catch (error: any) {
        session.blockedRequests += 1;
        this.logger.debug(
          `[BROWSER] Requête en échec : ${requestUrl} (${error?.message ?? 'erreur'})`,
        );
        return route.abort('failed');
      }

      const status = response.status();
      if (status >= 300 && status < 400) {
        const location = response.headers()['location'];
        session.blockedRequests += 1;
        this.logger.warn(
          `[BROWSER] Redirection non suivie (${status}) : ${requestUrl} → ${location ?? 'cible absente'}`,
        );
        return route.abort('blockedbyclient');
      }

      const length = Number(response.headers()['content-length'] || 0);
      if (length > this.safety.maxResponseBytes) {
        session.blockedRequests += 1;
        this.logger.warn(
          `[BROWSER] Réponse trop volumineuse (${length} octets) : ${requestUrl}`,
        );
        return route.abort('blockedbyclient');
      }

      return route.fulfill({ response });
    });
  }

  // ─── Navigation ────────────────────────────────────────────────────────────

  private async navigate(page: Page, url: string): Promise<void> {
    if (this.budgetRemainingMs() <= 0) {
      throw new ServiceUnavailableException('Budget navigateur épuisé');
    }
    await this.assertAllowedByPolicy(url);

    // Les redirections légitimes sont résolues ici, saut par saut, avant
    // d'ouvrir la page : le navigateur ne suit jamais de 3xx (voir
    // `installSafety`).
    const target = await this.resolveRedirects(url);

    await page.goto(target, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(this.navigationTimeoutMs, this.budgetRemainingMs()),
    });

    // Attente bornée du réseau au repos : une SPA peut rester active
    // indéfiniment, donc `networkidle` n'est jamais une condition d'échec.
    await page
      .waitForLoadState('networkidle', {
        timeout: Math.min(this.settleTimeoutMs, this.budgetRemainingMs()),
      })
      .catch(() => undefined);

    const finalUrl = page.url();
    if (finalUrl && finalUrl !== target) {
      await this.assertAllowedByPolicy(finalUrl);
    }
  }

  /**
   * Résout une chaîne de redirections en validant chaque cible.
   * Maximum 5 sauts, comme le connecteur HTTP. Une cible refusée (adresse
   * privée, schéma interdit) interrompt la résolution par une erreur.
   */
  private async resolveRedirects(url: string): Promise<string> {
    let current = url;

    for (let hop = 0; hop < 6; hop++) {
      let response: Response;
      try {
        response = await fetch(current, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent': 'VeilleAI/2.0 (+collecte responsable; rendu navigateur)',
            Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          },
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        // Réseau indisponible : le navigateur tentera lui-même et remontera
        // une erreur claire. Aucune redirection n'est suivie ici.
        return current;
      }

      if (response.status < 300 || response.status >= 400) return current;

      const location = response.headers.get('location');
      if (!location) return current;

      const next = new URL(location, current).toString();
      const verdict = await this.safety.check(next);
      if (!verdict.allowed) {
        throw new Error(
          `Redirection refusée (${verdict.reason}) : ${verdict.detail ?? next}`,
        );
      }
      current = next;
    }

    throw new Error(`Trop de redirections pour ${url}`);
  }

  /** robots.txt + cadence par hôte + garde SSRF, avant toute navigation. */
  private async assertAllowedByPolicy(url: string): Promise<void> {
    const verdict = await this.safety.check(url);
    if (!verdict.allowed) {
      throw new Error(
        `Adresse refusée (${verdict.reason}) : ${verdict.detail ?? url}`,
      );
    }

    if (!(await this.robots.isAllowed(url))) {
      throw new Error(`Collecte refusée par robots.txt : ${url}`);
    }

    const host = new URL(url).hostname;
    const delay = Math.max(
      this.hostDelayMs,
      this.robots.crawlDelayFor(url) ?? 0,
    );
    const last = this.hostLastRequestAt.get(host) ?? 0;
    const wait = last + delay - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.hostLastRequestAt.set(host, Date.now());
  }

  // ─── Collecte des liens rendus ────────────────────────────────────────────

  private async collectRenderedLinks(
    page: Page,
    target: Map<string, { title: string; url: string }>,
  ): Promise<number> {
    let added = 0;
    const selectors = [...ARTICLE_LINK_SELECTORS];
    const found = await page.evaluate((selectorList: string[]) => {
      const out: Array<{ title: string; href: string }> = [];
      const seen = new Set<string>();
      for (const selector of selectorList) {
        document.querySelectorAll(selector).forEach((element) => {
          const anchor = element as HTMLAnchorElement;
          const href = anchor.getAttribute('href');
          if (!href) return;
          const text = (anchor.textContent || '').trim();
          const title =
            text ||
            anchor.getAttribute('title') ||
            (anchor.querySelector('h1,h2,h3')?.textContent || '').trim();
          if (title.length < 15) return;

          let absolute: string;
          try {
            absolute = new URL(href, document.baseURI).toString();
          } catch {
            return;
          }
          if (seen.has(absolute)) return;
          seen.add(absolute);
          out.push({
            title: title.replace(/\s+/g, ' ').slice(0, 200),
            href: absolute,
          });
        });
      }
      return out;
    }, selectors);

    for (const link of found) {
      const url = absoluteUrl(link.href, page.url());
      if (!url || isNavigationLink(url) || target.has(url)) continue;
      target.set(url, { title: link.title, url });
      added += 1;
    }
    return added;
  }

  /**
   * Défilement progressif. Chaque étape collecte les liens présents dans le
   * DOM : une liste virtualisée retire les éléments sortis de l'écran, donc la
   * collecte doit se faire avant le défilement suivant.
   */
  private async scrollAndCollect(
    page: Page,
    target: Map<string, { title: string; url: string }>,
  ): Promise<number> {
    let steps = 0;
    let idleRounds = 0;
    const browseStartedAt = Date.now();

    for (let step = 0; step < this.scrollSteps; step++) {
      if (this.budgetRemainingMs() <= 0) break;

      const addedBefore = await this.collectRenderedLinks(page, target);

      const moved = await page.evaluate(() => {
        const before = window.scrollY;
        window.scrollBy(0, Math.max(200, Math.floor(window.innerHeight * 0.9)));
        return window.scrollY > before;
      });

      await page.waitForTimeout(this.scrollDelayMs);
      const addedAfter = await this.collectRenderedLinks(page, target);
      steps += 1;

      if (addedAfter === 0) idleRounds += 1;
      else idleRounds = 0;

      const observedLongEnough =
        Date.now() - browseStartedAt >= this.minBrowseMs;

      if (!moved && idleRounds >= 1 && observedLongEnough) break;
      if (idleRounds >= 2 && observedLongEnough) break;
    }

    return steps;
  }

  /** Clic borné sur la commande « page suivante » d'un index paginé. */
  private async goToNextIndexPage(page: Page): Promise<boolean> {
    const candidates = [
      'a[rel="next"]',
      '[data-next]',
      'a[aria-label="Suivant"]',
      'a[aria-label="Next"]',
      'button[aria-label="Suivant"]',
      'button[aria-label="Next"]',
    ];

    for (const selector of candidates) {
      const locator = page.locator(selector).first();
      try {
        if ((await locator.count()) === 0) continue;
        if (!(await locator.isVisible())) continue;
        const before = page.url();
        const beforeText = await page.content();
        await locator.click({ timeout: 3_000 });
        await page
          .waitForLoadState('networkidle', {
            timeout: Math.min(this.settleTimeoutMs, this.budgetRemainingMs()),
          })
          .catch(() => undefined);
        const afterText = await page.content();
        if (page.url() !== before || afterText !== beforeText) return true;
      } catch (error: any) {
        this.logger.debug(
          `[BROWSER] Pagination ignorée (${selector}) : ${error?.message ?? 'erreur'}`,
        );
      }
    }
    return false;
  }

  private buildStats(
    session: SessionCounters,
    startedAt: number,
  ): BrowserRunStats {
    return {
      ...session,
      durationMs: Date.now() - startedAt,
    };
  }
}

interface SessionCounters {
  pagesOpened: number;
  pagesClosed: number;
  requests: number;
  blockedRequests: number;
  websocketsBlocked: number;
  downloadsBlocked: number;
}
