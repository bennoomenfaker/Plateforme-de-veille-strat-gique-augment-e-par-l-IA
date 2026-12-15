import * as cheerio from 'cheerio';
import * as crypto from 'crypto';
import {
  NormalizedPublishedDate,
  normalizePublishedDate,
} from '../published-date';

/**
 * Extraction HTML partagée par les connecteurs.
 *
 * Le connecteur HTTP (`web.service.ts`) et le connecteur navigateur
 * (`browser.service.ts`) appliquent **exactement** les mêmes sélecteurs et le
 * même calcul d'empreinte. Sans cela, une page collectée en HTTP puis en
 * navigateur produirait deux empreintes différentes et un doublon `RawItem`
 * alors que `@@unique([project_id, hash])` ne le détecterait pas.
 */

/** Sélecteurs de liens d'articles, dans l'ordre historique du connecteur WEB. */
export const ARTICLE_LINK_SELECTORS = [
  'article a[href]',
  '.article a[href]',
  '.post a[href]',
  'h1 a[href]',
  'h2 a[href]',
  'h3 a[href]',
  '.headline a[href]',
  '.story a[href]',
  '.news-item a[href]',
] as const;

/** Contrat de sortie commun à tous les connecteurs. */
export interface RawCollectItem {
  title: string;
  url: string;
  content: string | null;
  /** Date réelle normalisée en UTC, ou `null` si la source n'en publie pas. */
  publishedAt: Date | null;
  publishedAtRaw?: string | null;
  contentHash: string;
}

/** Empreinte identique pour HTTP et navigateur : `sha256(titre + url)`. */
export function contentHashFor(title: string, url: string): string {
  return crypto.createHash('sha256').update(`${title}${url}`).digest('hex');
}

/** Liens de navigation, médias et ancres : jamais des articles. */
export function isNavigationLink(url: string): boolean {
  const navPatterns = [
    /\/(tag|category|author|page|search|login|register|contact|about)\//i,
    /#/,
    /\.(jpg|jpeg|png|gif|pdf|zip|mp4|mp3)$/i,
  ];
  return navPatterns.some((pattern) => pattern.test(url));
}

/** Résout un `href` relatif et écarte les schémas non http(s). */
export function absoluteUrl(href: string, baseUrl: string): string | null {
  try {
    const parsed = new URL(href, baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Extrait les liens d'articles d'un HTML (statique ou rendu).
 * Le résultat est dédupliqué par URL, dans l'ordre de découverte.
 */
export function extractArticleLinks(
  html: string,
  pageUrl: string,
  limit = 20,
): Array<{ title: string; url: string }> {
  const $ = cheerio.load(html);
  const found = new Map<string, { title: string; url: string }>();

  for (const selector of ARTICLE_LINK_SELECTORS) {
    $(selector).each((_, element) => {
      const href = $(element).attr('href');
      const title =
        $(element).text().trim() ||
        $(element).attr('title') ||
        $(element).find('h1,h2,h3').first().text().trim();

      if (!href || title.length < 15) return;
      const url = absoluteUrl(href, pageUrl);
      if (!url || isNavigationLink(url) || found.has(url)) return;

      found.set(url, { title: title.replace(/\s+/g, ' ').slice(0, 200), url });
    });
  }

  return Array.from(found.values()).slice(0, limit);
}

const CONTENT_SELECTORS = [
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

const STRIPPED_SELECTORS =
  'script, style, nav, footer, header, aside, iframe, .ad, .cookie, .popup, .sidebar, .menu';

/**
 * Texte principal d'un article.
 * Troncature identique au connecteur HTTP (15 000 / 10 000 caractères).
 */
export function extractArticleText(html: string): string {
  const $ = cheerio.load(html);
  $(STRIPPED_SELECTORS).remove();

  for (const selector of CONTENT_SELECTORS) {
    const element = $(selector);
    if (element.length && element.text().trim().length > 200) {
      return element.text().replace(/\s+/g, ' ').trim().slice(0, 15000);
    }
  }

  return $('body').text().replace(/\s+/g, ' ').trim().slice(0, 10000);
}

/** Texte visible approximatif d'un document complet (diagnostic seulement). */
export function visibleTextLength(html: string): number {
  const $ = cheerio.load(html);
  $('script, style, noscript').remove();
  return $('body').text().replace(/\s+/g, ' ').trim().length;
}

/**
 * Indices de rendu JavaScript côté client.
 *
 * Ces marqueurs ne prouvent pas qu'un navigateur est nécessaire : ils sont
 * combinés, par le routeur, à la mesure « contenu ou liens insuffisants ».
 */
export interface JavascriptRenderingSignal {
  required: boolean;
  reasons: string[];
}

export function detectJavascriptRendering(
  html: string,
): JavascriptRenderingSignal {
  const reasons: string[] = [];
  const lower = html.toLowerCase();

  if (lower.includes('__next_data__')) reasons.push('next_data');
  if (lower.includes('__nuxt__')) reasons.push('nuxt_data');
  if (/<script[^>]+type=["']module["']/.test(lower)) reasons.push('module_script');
  if (/\bng-version=/.test(lower)) reasons.push('angular');
  if (/\bdata-reactroot\b/.test(lower)) reasons.push('react_root');
  if (/<div[^>]+id=["'](root|app|__next)["'][^>]*>\s*<\/div>/.test(lower)) {
    reasons.push('empty_app_mount');
  }
  if (
    /<noscript>[\s\S]{0,300}(enable javascript|activer javascript|javascrip)/i.test(
      html,
    )
  ) {
    reasons.push('noscript_notice');
  }

  // DOM presque vide **et** présence de script : le contenu peut être construit
  // par du JavaScript en ligne, sans marqueur de framework. C'est le cas de
  // nombreuses pages qui injectent leurs données depuis un tableau JSON.
  if (visibleTextLength(html) < 1_000 && /<script\b/i.test(lower)) {
    reasons.push('sparse_dom_with_script');
  }

  return { required: reasons.length > 0, reasons };
}

/**
 * Date de publication publiée dans le HTML (`time[datetime]`, OpenGraph,
 * JSON-LD). Utilisée pour éviter une date de collecte quand la source en
 * publie une.
 */
export function extractPublishedDate(html: string): NormalizedPublishedDate {
  const $ = cheerio.load(html);
  const candidates: Array<string | undefined> = [
    $('time[datetime]').first().attr('datetime'),
    $('meta[property="article:published_time"]').first().attr('content'),
    $('meta[name="date"]').first().attr('content'),
    $('meta[itemprop="datePublished"]').first().attr('content'),
  ];

  let firstInvalidRaw: string | null = null;
  for (const candidate of candidates) {
    if (!candidate || !candidate.trim()) continue;
    const parsed = normalizePublishedDate(candidate);
    if (parsed.value) return parsed;
    firstInvalidRaw = firstInvalidRaw ?? parsed.raw;
  }
  if (firstInvalidRaw) {
    return normalizePublishedDate(firstInvalidRaw);
  }
  return normalizePublishedDate(null);
}

/** Date de publication publiée dans le HTML, ou `null` si absente/invalide. */
export function extractPublishedAt(html: string): Date | null {
  return extractPublishedDate(html).value;
}
