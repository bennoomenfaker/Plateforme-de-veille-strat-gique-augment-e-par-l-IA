import { Injectable, Logger } from '@nestjs/common';
import Parser = require('rss-parser');
import * as crypto from 'crypto';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { PoliteHttp } from '../../common/http-politeness';
import { describeConnectorError, sanitizeUrl } from '../../common/sanitize-error';
import {
  MAX_DOWNLOAD_BYTES,
  assertSafeRedirectTarget,
} from '../../common/url-safety';
import { normalizePublishedDate } from '../published-date';
import {
  SourceSyncState,
  conditionalHeaders,
  validatorsFromHeaders,
} from './sync-state';

/**
 * Résultat d'une collecte RSS incrémentale.
 *
 * - `items` : articles du flux (vide si le flux est valide sans article,
 *   ou si le serveur répond 304) ;
 * - `notModified` : vrai uniquement sur HTTP 304 (« rien de nouveau »),
 *   à distinguer d'un échec qui, lui, lève une erreur ;
 * - `etag` / `lastModified` : validateurs du dernier corps 200 reçu,
 *   à persister dans `CollectionPlanSource.metadata.sync_state`.
 */
export interface RssFetchResult {
  items: any[];
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
}

@Injectable()
export class RssService {
  private readonly logger = new Logger(RssService.name);

  constructor(private readonly polite: PoliteHttp) {}
  // CH-1A P0 : le téléchargement distant passe par axios borné en taille
  // avec agents durcis ; le parseur ne reçoit que le corps déjà contrôlé.
  private readonly parser = new Parser({
    timeout: 15000,
    maxRedirects: 5,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (compatible; VeilleAI/2.0; +https://veilleai.com)',
      Accept: 'application/rss+xml, application/xml, text/xml, */*',
    },
    customFields: {
      item: [
        ['content:encoded', 'contentEncoded'],
        ['description', 'description'],
        ['summary', 'summary'],
      ],
    },
  });

  /** Parse un flux distant avec borne de taille explicite sur le corps. */
  private async parseRemoteFeed(url: string): Promise<any> {
    const response = await axios.get(url, {
      timeout: 15000,
      maxContentLength: MAX_DOWNLOAD_BYTES,
      maxBodyLength: MAX_DOWNLOAD_BYTES,
      maxRedirects: 5,
      httpAgent: this.polite.httpAgent(),
      httpsAgent: this.polite.httpsAgent(),
      beforeRedirect: (options) =>
        assertSafeRedirectTarget(options as any),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; VeilleAI/2.0; +https://veilleai.com)',
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
      },
      responseType: 'text',
      transformResponse: [(data: unknown) => data],
    });
    const xml = typeof response.data === 'string' ? response.data : '';
    if (Buffer.byteLength(xml, 'utf8') > MAX_DOWNLOAD_BYTES) {
      throw new Error('Flux RSS trop volumineux');
    }
    return this.parser.parseString(xml);
  }

  /**
   * Collecte un flux RSS/Atom.
   *
   * Sans état de synchronisation, comportement historique inchangé
   * (`parseRemoteFeed`, borné en taille). Avec un état porteur d'ETag/Last-Modified, la
   * requête devient conditionnelle : un 304 court-circuite le parsing et
   * retourne `notModified: true` sans erreur.
   */
  async fetchWithState(
    url: string,
    syncState?: SourceSyncState | null,
  ): Promise<RssFetchResult> {
    const headers = syncState ? conditionalHeaders(syncState) : {};
    const hasValidators = Object.keys(headers).length > 0;

    if (!hasValidators) {
      const items = await this.fetch(url);
      return { items, notModified: false, etag: null, lastModified: null };
    }

    try {
      const response = await this.polite.run(url, () =>
        axios.get(url, {
          timeout: 15000,
          maxContentLength: MAX_DOWNLOAD_BYTES,
          httpAgent: this.polite.httpAgent(),
          httpsAgent: this.polite.httpsAgent(),
          beforeRedirect: (options) =>
            assertSafeRedirectTarget(options as any),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (compatible; VeilleAI/2.0; +https://veilleai.com)',
            Accept: 'application/rss+xml, application/xml, text/xml, */*',
            ...headers,
          },
          maxRedirects: 5,
          // 304 = « inchangé » : réponse normale, pas une erreur axios.
          validateStatus: (status) => status === 200 || status === 304,
        }),
      );

      const { etag, lastModified } = validatorsFromHeaders(
        response.headers as Record<string, unknown>,
      );

      if (response.status === 304) {
        this.logger.log(`[RSS] 304 Not Modified : ${url}`);
        return { items: [], notModified: true, etag, lastModified };
      }

      const xml = typeof response.data === 'string' ? response.data : '';
      const feed = await this.parser.parseString(xml);
      const items = await this.mapFeedItems(feed, url);
      return { items, notModified: false, etag, lastModified };
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      this.logger.error(`[RSS] Erreur sur ${sanitizeUrl(url)}: ${describeConnectorError(error)}`);
      throw new Error(`Échec de collecte RSS (${sanitizeUrl(url)}): ${describeConnectorError(error).replace(/^Error:\s*/, '')}`, {
        cause,
      });
    }
  }

  async fetch(url: string): Promise<any[]> {
    try {
      // robots.txt + limite par hôte + SSRF, puis lecture bornée du flux.
      const feed = await this.polite.run(url, () => this.parseRemoteFeed(url));
      return await this.mapFeedItems(feed, url);
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      this.logger.error(`[RSS] Erreur sur ${sanitizeUrl(url)}: ${describeConnectorError(error)}`);
      // Une liste vide signifie un flux valide sans nouvel article. Une panne
      // doit remonter pour déclencher la reprise et rester visible dans le job.
      throw new Error(
        `Échec de collecte RSS (${sanitizeUrl(url)}): ${describeConnectorError(error).replace(/^Error:\s*/, '')}`,
        { cause },
      );
    }
  }

  private async mapFeedItems(feed: any, url: string): Promise<any[]> {
    const results: any[] = [];

    for (const item of feed.items) {
      const title = item.title?.trim() || 'Sans titre';
      const link = item.link || '';

      // Contenu brut du flux (souvent HTML encodé)
      const rawContent =
        (item as any).contentEncoded ||
        item.content ||
        (item as any).description ||
        (item as any).summary ||
        item.contentSnippet ||
        '';

      // Nettoyer le HTML du contenu RSS
      const cleanedContent = this.cleanHtml(rawContent);

      // Si contenu trop court ET qu'on a un lien → scraper l'article
      let finalContent = cleanedContent;
      if (cleanedContent.length < 200 && link) {
        try {
          const scraped = await this.scrapeArticle(link);
          if (scraped && scraped.length > cleanedContent.length) {
            finalContent = scraped;
          }
        } catch {
          // Garder le contenu RSS si le scraping échoue
        }
      }

      const contentHash = crypto
        .createHash('sha256')
        .update(`${title}${link}`.trim())
        .digest('hex');
      const published = normalizePublishedDate(item.pubDate ?? item.isoDate);
      const author =
        (item as any).creator ||
        (item as any).author ||
        (item as any)['dc:creator'] ||
        null;
      const summary = item.contentSnippet
        ? item.contentSnippet.replace(/\s+/g, ' ').trim().slice(0, 600)
        : null;
      const language =
        typeof (feed as any).language === 'string' && (feed as any).language.trim()
          ? (feed as any).language.trim().slice(0, 2).toLowerCase()
          : null;
      const categories = Array.isArray(item.categories)
        ? item.categories.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        : [];

      results.push({
        title,
        url: link,
        content: finalContent,
        summary,
        author: author ? String(author).trim() : null,
        publisher: feed.title || null,
        language,
        categories,
        guid: item.guid || null,
        feedTitle: feed.title || null,
        publishedAt: published.value,
        publishedAtRaw: published.raw,
        contentHash,
      });
    }

    this.logger.log(`[RSS] ${results.length} articles depuis ${url}`);
    return results;
  }

  private cleanHtml(html: string): string {
    if (!html) return '';
    try {
      const $ = cheerio.load(html);
      $(
        'script, style, nav, footer, header, aside, iframe, noscript, figure, .ad, .advertisement',
      ).remove();
      const text = $('body').text() || $.root().text();
      return text
        .replace(/\s+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } catch {
      return html
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }

  private async scrapeArticle(url: string): Promise<string> {
    try {
      const response = await this.polite.run(
        url,
        () =>
          axios.get(url, {
            timeout: 10000,
            maxContentLength: MAX_DOWNLOAD_BYTES,
            httpAgent: this.polite.httpAgent(),
            httpsAgent: this.polite.httpsAgent(),
            beforeRedirect: (options) =>
              assertSafeRedirectTarget(options as any),
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
              Accept: 'text/html,application/xhtml+xml',
              'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
            },
            maxRedirects: 3,
          }),
        { delayOverrideMs: 0 },
      );

      const $ = cheerio.load(response.data);

      // Supprimer les éléments non pertinents
      $(
        'script, style, nav, footer, header, aside, iframe, .ad, .advertisement, .cookie, .popup, .modal, .sidebar',
      ).remove();

      // Essayer d'extraire le contenu principal dans cet ordre de priorité
      const selectors = [
        'article',
        '[role="main"]',
        '.article-content',
        '.article-body',
        '.post-content',
        '.entry-content',
        '.content-body',
        'main',
        '.main-content',
      ];

      for (const selector of selectors) {
        const el = $(selector);
        if (el.length && el.text().trim().length > 200) {
          return el.text().replace(/\s+/g, ' ').trim();
        }
      }

      // Fallback : body complet
      return $('body').text().replace(/\s+/g, ' ').trim().slice(0, 10000);
    } catch {
      return '';
    }
  }
}
