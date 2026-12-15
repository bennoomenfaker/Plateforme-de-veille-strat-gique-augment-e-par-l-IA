import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { RssService } from './rss.service';
import { PoliteHttp } from '../../common/http-politeness';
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
  extractPublishedDate,
  visibleTextLength,
  JavascriptRenderingSignal,
} from './html-extract';

/** Résultat d'une collecte HTTP, avec les mesures nécessaires au routeur. */
export interface HttpFetchDiagnostics {
  items: RawCollectItem[];
  html: string;
  status: number;
  finalUrl: string;
  javascript: JavascriptRenderingSignal;
  visibleChars: number;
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
   */
  async fetchHttpDiagnostics(url: string): Promise<HttpFetchDiagnostics> {
    let response;
    try {
      response = await this.polite.run(url, () =>
        axios.get(url, {
          timeout: 20000,
          headers: this.HEADERS,
          maxRedirects: 5,
          maxContentLength: MAX_DOWNLOAD_BYTES,
          httpAgent: this.polite.httpAgent(),
          httpsAgent: this.polite.httpsAgent(),
          // La cible de chaque redirection est résolue et contrôlée.
          beforeRedirect: (options) => assertSafeRedirectTarget(options as any),
        }),
      );
    } catch (error) {
      // Ne pas confondre « aucun article trouvé » et « collecte en échec » :
      // l'erreur doit remonter pour être comptée dans CollectionJob.logs.
      this.logger.error(`[WEB] Erreur sur ${url}: ${error.message}`);
      throw error;
    }

    const html = typeof response.data === 'string' ? response.data : '';
    const links = extractArticleLinks(html, url, this.maxArticles);
    this.logger.log(`[WEB] ${links.length} articles trouvés sur ${url}`);

    const items: RawCollectItem[] = [];
    const indexPublished = extractPublishedDate(html);
    for (const article of links) {
      try {
        const content = await this.fetchArticleText(article.url);
        items.push({
          title: article.title,
          url: article.url,
          content: content || article.title,
          publishedAt: indexPublished.value,
          publishedAtRaw: indexPublished.raw,
          contentHash: contentHashFor(article.title, article.url),
        });
        // Petit délai pour ne pas surcharger le serveur
        await this.sleep(500);
      } catch (error) {
        this.logger.warn(
          `[WEB] Article ignoré ${article.url}: ${error.message}`,
        );
      }
    }

    this.logger.log(`[WEB] ${items.length} articles scrapés depuis ${url}`);
    return {
      items,
      html,
      status: response.status,
      finalUrl: response?.request?.res?.responseUrl || url,
      javascript: detectJavascriptRendering(html),
      visibleChars: visibleTextLength(html),
    };
  }

  /**
   * Texte principal d'un article (requête secondaire, cadence réduite).
   * La validation SSRF et robots.txt est appliquée par `PoliteHttp.run` :
   * aucune seconde vérification n'est ajoutée ici.
   */
  async fetchArticleText(url: string): Promise<string> {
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
    return extractArticleText(html);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
