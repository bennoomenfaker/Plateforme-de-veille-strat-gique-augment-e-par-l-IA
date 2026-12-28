import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { RssService } from './rss.service';
import { PoliteHttp } from '../../common/http-politeness';
import { describeConnectorError, sanitizeUrl } from '../../common/sanitize-error';
import {
  MAX_DOWNLOAD_BYTES,
  assertSafeRedirectTarget,
} from '../../common/url-safety';
import {
  RawCollectItem,
  contentHashFor,
  detectJavascriptRendering,
  extractArticleLinks,
  extractArticleText,
  extractDeclaredSitemapUrls,
  extractPublishedDate,
  extractRichMetadata,
  extractSitemapUrls,
  isSitemapIndex,
  titleFromSitemapUrl,
  visibleTextLength,
  JavascriptRenderingSignal,
} from './html-extract';
import {
  SourceSyncState,
  conditionalHeaders,
  validatorsFromHeaders,
} from './sync-state';

/** Résultat d'une collecte HTTP, avec les mesures nécessaires au routeur. */
export interface HttpFetchDiagnostics {
  items: RawCollectItem[];
  html: string;
  status: number;
  finalUrl: string;
  javascript: JavascriptRenderingSignal;
  visibleChars: number;
  /** Vrai sur HTTP 304 : rien de nouveau, aucun contenu à retraiter. */
  notModified?: boolean;
  etag?: string | null;
  lastModified?: string | null;
  /** Provenance de la découverte des liens (index HTML ou sitemap). */
  discovery?: WebDiscoveryDiagnostics;
}

export interface WebDiscoveryDiagnostics {
  source: 'INDEX' | 'SITEMAP' | 'SITEMAP_INDEX';
  sitemapUrls: string[];
  linksFound: number;
}

export interface WebFetchOptions {
  syncState?: SourceSyncState | null;
  /** Activer la découverte sitemap (défaut : true, bornée). */
  sitemap?: boolean;
  maxSitemapArticles?: number;
}

@Injectable()
export class WebService {
  private readonly logger = new Logger(WebService.name);

  constructor(
    private readonly rssService: RssService,
    private readonly polite: PoliteHttp,
  ) {}

  private readonly HEADERS = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept-Encoding': 'gzip, deflate',
    Connection: 'keep-alive',
  };

  /** Nombre maximal d'articles traités par page d'index. */
  private readonly maxArticles = 20;
  private readonly maxSitemapArticlesDefault = 20;
  private readonly maxSitemapIndexChildren = 5;

  async fetch(url: string): Promise<RawCollectItem[]> {
    // D'abord : détecter si c'est un flux RSS déguisé. Le connecteur RSS est la
    // seule implémentation ; ne jamais renvoyer un tableau vide à sa place.
    if (url.includes('feed') || url.includes('rss') || url.includes('atom')) {
      return this.rssService.fetch(url);
    }
    const diagnostics = await this.fetchHttpDiagnostics(url);
    return diagnostics.items;
  }

  /**
   * Collecte HTTP complète, avec le HTML brut et les indices de rendu.
   * Le routeur s'en sert pour décider d'un basculement vers le navigateur.
   * Toute erreur HTTP (401/403/404/429, réseau) remonte : un refus d'accès
   * n'est pas un problème de rendu et ne doit pas déclencher Playwright.
   *
   * Lot 2 :
   *  - requête conditionnelle (ETag/Last-Modified) si `syncState` fourni :
   *    un 304 retourne `notModified: true` avec zéro article, sans erreur ;
   *  - découverte sitemap : si l'index ne livre aucun article, le
   *    connecteur tente `/sitemap.xml`, les `<link rel="sitemap">` déclarés
   *    et les directives `Sitemap:` de robots.txt (toujours via
   *    `PoliteHttp`, donc SSRF + robots appliqués à chaque URL).
   */
  async fetchHttpDiagnostics(
    url: string,
    options: WebFetchOptions = {},
  ): Promise<HttpFetchDiagnostics> {
    const syncState = options.syncState ?? null;
    const conditional = syncState ? conditionalHeaders(syncState) : {};
    let response;
    try {
      response = await this.polite.run(url, () =>
        axios.get(url, {
          timeout: 20000,
          headers: { ...this.HEADERS, ...conditional },
          maxRedirects: 5,
          maxContentLength: MAX_DOWNLOAD_BYTES,
          httpAgent: this.polite.httpAgent(),
          httpsAgent: this.polite.httpsAgent(),
          // La cible de chaque redirection est résolue et contrôlée.
          beforeRedirect: (options) => assertSafeRedirectTarget(options as any),
          validateStatus: (status) =>
            (status >= 200 && status < 300) || status === 304,
        }),
      );
    } catch (error) {
      // Ne pas confondre « aucun article trouvé » et « collecte en échec » :
      // l'erreur doit remonter pour être comptée dans CollectionJob.logs.
      this.logger.error(`[WEB] Erreur sur ${sanitizeUrl(url)}: ${describeConnectorError(error)}`);
      throw error;
    }

    const validators = validatorsFromHeaders(
      response.headers as Record<string, unknown>,
    );

    if (response.status === 304) {
      this.logger.log(`[WEB] 304 Not Modified : ${url}`);
      return {
        items: [],
        html: '',
        status: 304,
        finalUrl: url,
        javascript: { required: false, reasons: [] },
        visibleChars: 0,
        notModified: true,
        etag: validators.etag,
        lastModified: validators.lastModified,
        discovery: { source: 'INDEX', sitemapUrls: [], linksFound: 0 },
      };
    }

    const html = typeof response.data === 'string' ? response.data : '';
    const finalUrl =
      (response as any)?.request?.res?.responseUrl || url;
    let links = extractArticleLinks(html, finalUrl, this.maxArticles);
    let discovery: WebDiscoveryDiagnostics = {
      source: 'INDEX',
      sitemapUrls: [],
      linksFound: links.length,
    };

    // Découverte sitemap uniquement si l'index n'a rien livré : on ne
    // re-télécharge jamais un sitemap quand la page suffit.
    if (links.length === 0 && options.sitemap !== false) {
      const sitemapLinks = await this.discoverViaSitemap(
        finalUrl,
        html,
        options.maxSitemapArticles ?? this.maxSitemapArticlesDefault,
      );
      if (sitemapLinks.links.length > 0) {
        links = sitemapLinks.links;
        discovery = sitemapLinks.diagnostics;
      }
    }

    this.logger.log(`[WEB] ${links.length} articles trouvés sur ${url}`);

    const items: RawCollectItem[] = [];
    const indexPublished = extractPublishedDate(html);
    for (const article of links) {
      try {
        // CH-1A P1 : une seule requête par article fournit texte + métadonnées
        // éditoriales (canonical, auteur, langue, description) déjà extraites
        // par `extractRichMetadata` mais jusqu'ici non consommées.
        const rich = await this.fetchArticleRich(article.url);
        const content = rich.text;
        const articlePublished = rich.published.value
          ? rich.published
          : indexPublished;
        items.push({
          title: article.title,
          url: article.url,
          content: content || article.title,
          publishedAt: articlePublished.value,
          publishedAtRaw: articlePublished.raw,
          contentHash: contentHashFor(article.title, article.url),
          ...(rich.metadata.description
            ? { summary: rich.metadata.description }
            : {}),
          ...(rich.metadata.author ? { author: rich.metadata.author } : {}),
          ...(rich.metadata.publisher
            ? { publisher: rich.metadata.publisher }
            : {}),
          ...(rich.metadata.language
            ? { language: rich.metadata.language }
            : {}),
          ...(rich.metadata.canonicalUrl
            ? { canonicalUrl: rich.metadata.canonicalUrl }
            : {}),
          ...(rich.metadata.documentType
            ? { documentType: rich.metadata.documentType }
            : {}),
        });
        // Petit délai pour ne pas surcharger le serveur
        await this.sleep(500);
      } catch (error) {
        this.logger.warn(
          `[WEB] Article ignoré ${sanitizeUrl(article.url)}: ${describeConnectorError(error)}`,
        );
      }
    }

    this.logger.log(`[WEB] ${items.length} articles scrapés depuis ${url}`);
    return {
      items,
      html,
      status: response.status,
      finalUrl,
      javascript: detectJavascriptRendering(html),
      visibleChars: visibleTextLength(html),
      notModified: false,
      etag: validators.etag,
      lastModified: validators.lastModified,
      discovery,
    };
  }

  /**
   * Découverte des articles via sitemap, bornée et tolérante :
   *  1. `<link rel="sitemap">` déclarés dans la page ;
   *  2. directive `Sitemap:` de `/robots.txt` ;
   *  3. convention `/sitemap.xml` à la racine du site.
   * Un index de sitemaps est descendu d'un niveau (5 enfants max).
   * Tout échec de découverte retourne une liste vide : ce n'est pas une
   * erreur de collecte, l'index HTML reste la source de vérité.
   */
  private async discoverViaSitemap(
    pageUrl: string,
    html: string,
    limit: number,
  ): Promise<{
    links: Array<{ title: string; url: string }>;
    diagnostics: WebDiscoveryDiagnostics;
  }> {
    const candidates: string[] = [];
    const seen = new Set<string>();
    const push = (u: string | null | undefined) => {
      if (u && !seen.has(u)) {
        seen.add(u);
        candidates.push(u);
      }
    };

    for (const declared of extractDeclaredSitemapUrls(html, pageUrl)) {
      push(declared);
    }
    for (const fromRobots of await this.sitemapUrlsFromRobots(pageUrl)) {
      push(fromRobots);
    }
    try {
      push(new URL('/sitemap.xml', pageUrl).toString());
    } catch {
      // URL de page invalide : aucune découverte possible.
    }

    const tried: string[] = [];
    for (const sitemapUrl of candidates.slice(0, 6)) {
      tried.push(sitemapUrl);
      const urls = await this.fetchSitemapUrls(sitemapUrl, limit, true);
      if (urls.source === 'SITEMAP' && urls.urls.length > 0) {
        return {
          links: urls.urls.map((u) => ({
            title: titleFromSitemapUrl(u),
            url: u,
          })),
          diagnostics: {
            source: 'SITEMAP',
            sitemapUrls: tried,
            linksFound: urls.urls.length,
          },
        };
      }
      if (urls.source === 'SITEMAP_INDEX') {
        this.logger.log(
          `[WEB] Index de sitemaps ${sitemapUrl} : descente d'un niveau`,
        );
        return {
          links: urls.urls.map((u) => ({
            title: titleFromSitemapUrl(u),
            url: u,
          })),
          diagnostics: {
            source: 'SITEMAP_INDEX',
            sitemapUrls: tried,
            linksFound: urls.urls.length,
          },
        };
      }
    }

    return {
      links: [],
      diagnostics: { source: 'SITEMAP', sitemapUrls: tried, linksFound: 0 },
    };
  }

  /** Lit les directives `Sitemap:` de robots.txt (même origine, borné). */
  private async sitemapUrlsFromRobots(pageUrl: string): Promise<string[]> {
    let robotsUrl: string;
    try {
      robotsUrl = new URL('/robots.txt', pageUrl).toString();
    } catch {
      return [];
    }
    try {
      const response = await this.polite.run(robotsUrl, () =>
        axios.get(robotsUrl, {
          timeout: 8000,
          maxContentLength: 512 * 1024,
          headers: { 'User-Agent': 'VeilleAI/2.0' },
          httpAgent: this.polite.httpAgent(),
          httpsAgent: this.polite.httpsAgent(),
          beforeRedirect: (options) =>
            assertSafeRedirectTarget(options as any),
          maxRedirects: 3,
        }),
      );
      const text = typeof response.data === 'string' ? response.data : '';
      const urls: string[] = [];
      for (const line of text.split(/\r?\n/)) {
        const match = /^\s*Sitemap\s*:\s*(\S+)\s*$/i.exec(line);
        if (match && /^https?:\/\//i.test(match[1])) urls.push(match[1]);
        if (urls.length >= 5) break;
      }
      return urls;
    } catch {
      return [];
    }
  }

  /**
   * Télécharge un sitemap (ou un index) et retourne les URLs d'articles.
   * En cas d'index, descend chez les enfants (borné) et agrège leurs URLs.
   */
  private async fetchSitemapUrls(
    sitemapUrl: string,
    limit: number,
    descendIndex: boolean,
  ): Promise<{
    source: 'SITEMAP' | 'SITEMAP_INDEX' | 'NONE';
    urls: string[];
  }> {
    let xml = '';
    try {
      const response = await this.polite.run(sitemapUrl, () =>
        axios.get(sitemapUrl, {
          timeout: 15000,
          maxContentLength: MAX_DOWNLOAD_BYTES,
          headers: {
            'User-Agent': this.HEADERS['User-Agent'],
            Accept: 'application/xml, text/xml, */*',
          },
          httpAgent: this.polite.httpAgent(),
          httpsAgent: this.polite.httpsAgent(),
          beforeRedirect: (options) =>
            assertSafeRedirectTarget(options as any),
          maxRedirects: 5,
        }),
      );
      xml = typeof response.data === 'string' ? response.data : '';
    } catch (error: any) {
      this.logger.warn(
        `[WEB] Sitemap inaccessible ${sitemapUrl}: ${error?.message ?? 'erreur'}`,
      );
      return { source: 'NONE', urls: [] };
    }
    if (!xml.trim()) return { source: 'NONE', urls: [] };

    if (isSitemapIndex(xml)) {
      if (!descendIndex) return { source: 'NONE', urls: [] };
      const children = extractSitemapUrls(
        xml,
        this.maxSitemapIndexChildren,
      );
      const collected = new Set<string>();
      for (const child of children) {
        const sub = await this.fetchSitemapUrls(child, limit, false);
        for (const u of sub.urls) {
          if (collected.size >= limit) break;
          collected.add(u);
        }
        if (collected.size >= limit) break;
      }
      return { source: 'SITEMAP_INDEX', urls: Array.from(collected) };
    }

    return {
      source: 'SITEMAP',
      urls: extractSitemapUrls(xml, limit).filter(
        (u) => !/sitemap/i.test(u),
      ),
    };
  }

  /**
   * Texte principal d'un article (requête secondaire, cadence réduite).
   * La validation SSRF et robots.txt est appliquée par `PoliteHttp.run` :
   * aucune seconde vérification n'est ajoutée ici.
   */
  async fetchArticleText(url: string): Promise<string> {
    return (await this.fetchArticleRich(url)).text;
  }

  /**
   * Texte principal + métadonnées éditoriales d’un article en une requête.
   * `fetchArticleText` reste l’API historique utilisée par le routeur AUTO.
   */
  async fetchArticleRich(url: string): Promise<{
    text: string;
    metadata: ReturnType<typeof extractRichMetadata>;
    published: ReturnType<typeof extractPublishedDate>;
  }> {
    const response = await this.polite.run(
      url,
      () =>
        axios.get(url, {
          timeout: 10000,
          headers: this.HEADERS,
          maxRedirects: 3,
          maxContentLength: MAX_DOWNLOAD_BYTES,
          httpAgent: this.polite.httpAgent(),
          httpsAgent: this.polite.httpsAgent(),
          beforeRedirect: (options) => assertSafeRedirectTarget(options as any),
        }),
      // Un article est une requête secondaire : on ne réapplique pas le délai
      // complet de l'hôte déjà servi par la page parente.
      { delayOverrideMs: 0 },
    );

    const html = typeof response.data === 'string' ? response.data : '';
    return {
      text: extractArticleText(html),
      metadata: extractRichMetadata(html, url),
      published: extractPublishedDate(html),
    };
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
