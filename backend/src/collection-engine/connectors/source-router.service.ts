import { Injectable, Logger } from '@nestjs/common';
import { describeConnectorError, sanitizeUrl } from '../../common/sanitize-error';
import { WebService } from './web.service';
import { BrowserService } from './browser.service';
import {
  RawCollectItem,
  contentHashFor,
  extractArticleText,
  extractPublishedDate,
} from './html-extract';
import { SourceSyncState } from './sync-state';

/**
 * Routeur des sources WEB.
 *
 * Ordre imposé : HTTP d'abord, navigateur en dernier recours. Le navigateur
 * n'est ouvert que si **toutes** les conditions suivantes sont réunies :
 *  1. la requête HTTP a réussi (aucun repli sur 401/403/404/429) ;
 *  2. la collecte HTTP est jugée insuffisante (articles ou texte) ;
 *  3. le HTML contient des indices de rendu JavaScript ;
 *  4. le budget navigateur du run le permet.
 *
 * Le connecteur HTTP et le connecteur navigateur produisent le **même**
 * contrat (`RawCollectItem`) et la **même** empreinte (`sha256(titre + url)`).
 */

export type RenderingMode = 'AUTO' | 'HTTP_ONLY' | 'BROWSER';

export interface SourceProvenance {
  connector: 'WEB';
  requested_mode: RenderingMode;
  rendering: 'HTTP' | 'BROWSER';
  reason: string;
  javascript_signals?: string[];
  browser?: {
    links: number;
    articles: number;
    failures: number;
    blocked_requests: number;
    duration_ms: number;
  };
}

export interface RoutedFetchResult {
  items: RawCollectItem[];
  provenance: SourceProvenance;
  /** HTTP 304 : la page est inchangée, rien à retraiter. */
  notModified?: boolean;
  etag?: string | null;
  lastModified?: string | null;
}

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

/** Normalise la valeur `metadata.renderingMode` d'une source. */
export function normalizeRenderingMode(value: unknown): RenderingMode {
  const normalized = String(value ?? 'AUTO').trim().toUpperCase();
  if (normalized === 'HTTP_ONLY' || normalized === 'BROWSER') return normalized;
  return 'AUTO';
}

@Injectable()
export class SourceRouter {
  private readonly logger = new Logger(SourceRouter.name);

  private readonly minArticles = envNumber('COLLECT_AUTO_MIN_ARTICLES', 2);
  private readonly minContentChars = envNumber(
    'COLLECT_AUTO_MIN_CONTENT_CHARS',
    500,
  );
  private readonly maxBrowserArticles = Math.max(
    1,
    envNumber('COLLECT_BROWSER_MAX_ARTICLES', 10),
  );
  private readonly minArticleChars = envNumber(
    'COLLECT_BROWSER_MIN_ARTICLE_CHARS',
    200,
  );

  constructor(
    private readonly web: WebService,
    private readonly browser: BrowserService,
  ) {}

  /** Ouvre un budget navigateur pour la collecte en cours. */
  startRun(): void {
    this.browser.startRun();
  }

  /**
   * Collecte une source WEB selon son mode de rendu.
   * Une erreur HTTP remonte telle quelle : le `CollectionManager` la compte
   * comme un échec de source, exactement comme avant ce routeur.
   */
  async fetchWebSource(
    url: string,
    requestedMode: RenderingMode = 'AUTO',
    syncState?: SourceSyncState | null,
  ): Promise<RoutedFetchResult> {
    const http = await this.web.fetchHttpDiagnostics(url, { syncState });

    // 304 : court-circuit avant toute décision de rendu. Le navigateur
    // n'a rien à faire sur une page inchangée.
    if (http.notModified) {
      return {
        items: [],
        notModified: true,
        etag: http.etag ?? null,
        lastModified: http.lastModified ?? null,
        provenance: this.httpProvenance('NOT_MODIFIED', [], requestedMode),
      };
    }

    const totalChars = http.items.reduce(
      (sum, item) => sum + (item.content?.length ?? 0),
      0,
    );
    const sufficient =
      http.items.length >= this.minArticles && totalChars >= this.minContentChars;

    if (requestedMode === 'HTTP_ONLY') {
      return {
        items: http.items,
        etag: http.etag ?? null,
        lastModified: http.lastModified ?? null,
        provenance: this.httpProvenance('HTTP_ONLY_REQUESTED', http.javascript.reasons, requestedMode),
      };
    }

    if (requestedMode === 'AUTO' && sufficient) {
      return {
        items: http.items,
        etag: http.etag ?? null,
        lastModified: http.lastModified ?? null,
        provenance: this.httpProvenance(
          `HTTP_SUFFICIENT (${http.items.length} articles, ${totalChars} caractères)`,
          http.javascript.reasons,
          requestedMode,
        ),
      };
    }

    if (requestedMode === 'AUTO' && !http.javascript.required) {
      return {
        items: http.items,
        etag: http.etag ?? null,
        lastModified: http.lastModified ?? null,
        provenance: this.httpProvenance(
          `NO_JAVASCRIPT_SIGNAL (${http.items.length} articles, ${totalChars} caractères)`,
          [],
          requestedMode,
        ),
      };
    }

    if (!this.browser.enabled) {
      return {
        items: http.items,
        etag: http.etag ?? null,
        lastModified: http.lastModified ?? null,
        provenance: this.httpProvenance(
          'BROWSER_DISABLED',
          http.javascript.reasons,
          requestedMode,
        ),
      };
    }

    if (!this.browser.canOpenPage()) {
      return {
        items: http.items,
        etag: http.etag ?? null,
        lastModified: http.lastModified ?? null,
        provenance: this.httpProvenance(
          'BROWSER_BUDGET_EXHAUSTED',
          http.javascript.reasons,
          requestedMode,
        ),
      };
    }

    const reason =
      requestedMode === 'BROWSER' ? 'BROWSER_REQUESTED' : 'JS_RENDER_REQUIRED';
    this.logger.log(
      `[ROUTER] ${url} → BROWSER (${reason}) : ` +
        `${http.items.length} articles HTTP, ` +
        `${totalChars} caractères, signaux ${http.javascript.reasons.join('|') || 'aucun'}`,
    );

    return this.fetchWithBrowser(url, requestedMode, reason, http.javascript.reasons, http.html);
  }

  // ─── Chemin navigateur ─────────────────────────────────────────────────────

  private async fetchWithBrowser(
    url: string,
    requestedMode: RenderingMode,
    reason: string,
    javascriptSignals: string[],
    httpHtml: string,
  ): Promise<RoutedFetchResult> {
    const started = Date.now();
    const index = await this.browser.fetchIndex(url);
    const items: RawCollectItem[] = [];
    let failures = 0;
    let blockedRequests = index.stats.blockedRequests;

    const indexPublished = extractPublishedDate(index.html);

    for (const link of index.links.slice(0, this.maxBrowserArticles)) {
      if (!this.browser.canOpenPage()) {
        this.logger.warn(
          `[ROUTER] Budget navigateur épuisé : ${index.links.length - items.length} liens ignorés`,
        );
        break;
      }

      try {
        let html: string | null = null;

        // En AUTO, l'article est d'abord tenté en HTTP (moins coûteux).
        if (requestedMode === 'AUTO') {
          const text = await this.web
            .fetchArticleText(link.url)
            .catch(() => '');
          if (text.length >= this.minArticleChars) {
            items.push({
              title: link.title,
              url: link.url,
              content: text,
              publishedAt: indexPublished.value,
              publishedAtRaw: indexPublished.raw,
              contentHash: contentHashFor(link.title, link.url),
            });
            continue;
          }
        }

        const rendered = await this.browser.fetchHtml(link.url);
        html = rendered.html;
        blockedRequests += rendered.stats.blockedRequests;
        const text = extractArticleText(html);

        const articlePublished = extractPublishedDate(html);
        const chosenPublished = articlePublished.value
          ? articlePublished
          : indexPublished;
        items.push({
          title: link.title,
          url: link.url,
          content: text || link.title,
          publishedAt: chosenPublished.value,
          publishedAtRaw: chosenPublished.raw,
          contentHash: contentHashFor(link.title, link.url),
        });
      } catch (error: any) {
        failures += 1;
        this.logger.warn(
          `[ROUTER] Article navigateur ignoré ${sanitizeUrl(link.url)} : ${describeConnectorError(error)}`,
        );
      }
    }

    const durationMs = Date.now() - started;
    this.logger.log(
      `[ROUTER] BROWSER ${url} : ${items.length} articles en ${durationMs} ms ` +
        `(${index.scrolls} défilements, ${index.indexPages} page(s) d'index, ` +
        `${blockedRequests} requêtes bloquées, ${failures} échecs)`,
    );

    return {
      items,
      provenance: {
        connector: 'WEB',
        requested_mode: requestedMode,
        rendering: 'BROWSER',
        reason,
        javascript_signals: javascriptSignals,
        browser: {
          links: index.links.length,
          articles: items.length,
          failures,
          blocked_requests: blockedRequests,
          duration_ms: durationMs,
        },
      },
    };
  }

  private httpProvenance(
    reason: string,
    javascriptSignals: string[],
    requestedMode: RenderingMode,
  ): SourceProvenance {
    return {
      connector: 'WEB',
      requested_mode: requestedMode,
      rendering: 'HTTP',
      reason,
      javascript_signals: javascriptSignals,
    };
  }
}
