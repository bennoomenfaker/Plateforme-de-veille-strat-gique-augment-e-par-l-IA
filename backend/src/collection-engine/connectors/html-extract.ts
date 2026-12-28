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
  /** Métadonnées éditoriales publiées par la source (jamais inventées). */
  summary?: string | null;
  author?: string | null;
  publisher?: string | null;
  language?: string | null;
  canonicalUrl?: string | null;
  documentType?: string | null;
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

export interface ExtractedHtmlMetadata {
  description: string | null;
  author: string | null;
  publisher: string | null;
  language: string | null;
  canonicalUrl: string | null;
  nextPageUrl: string | null;
  documentType: string | null;
}

/**
 * Extrait les métadonnées éditoriales principales d'une page HTML.
 * Toute valeur absente reste `null` (jamais inventée).
 */
export function extractRichMetadata(
  html: string,
  pageUrl: string,
): ExtractedHtmlMetadata {
  const $ = cheerio.load(html || '');

  const clean = (value: string | undefined): string | null => {
    const trimmed = (value || '').replace(/\s+/g, ' ').trim();
    return trimmed ? trimmed.slice(0, 500) : null;
  };

  const description =
    clean($('meta[property="og:description"]').first().attr('content')) ||
    clean($('meta[name="description"]').first().attr('content')) ||
    clean($('meta[name="twitter:description"]').first().attr('content'));

  const author =
    clean($('meta[name="author"]').first().attr('content')) ||
    clean($('meta[property="article:author"]').first().attr('content')) ||
    clean($('[rel="author"]').first().text()) ||
    clean($('[itemprop="author"]').first().text());

  const publisher =
    clean($('meta[property="og:site_name"]').first().attr('content')) ||
    clean($('meta[name="publisher"]').first().attr('content')) ||
    clean($('meta[name="application-name"]').first().attr('content'));

  const rawLang =
    $('html').attr('lang') ||
    $('meta[http-equiv="content-language"]').first().attr('content') ||
    $('meta[property="og:locale"]').first().attr('content') ||
    '';
  const language = rawLang.trim()
    ? rawLang.trim().slice(0, 2).toLowerCase()
    : null;

  const rawCanonical =
    $('link[rel="canonical"]').first().attr('href') ||
    $('meta[property="og:url"]').first().attr('content') ||
    '';
  const canonicalUrl = rawCanonical ? absoluteUrl(rawCanonical, pageUrl) : null;

  const rawNext =
    $('link[rel="next"]').first().attr('href') ||
    $('a[rel="next"]').first().attr('href') ||
    '';
  const nextPageUrl = rawNext ? absoluteUrl(rawNext, pageUrl) : null;

  const ogType = clean($('meta[property="og:type"]').first().attr('content'));
  const documentType = ogType ? ogType.toUpperCase() : null;

  return {
    description,
    author,
    publisher,
    language,
    canonicalUrl,
    nextPageUrl,
    documentType,
  };
}

/** Extrait les URLs d'un sitemap XML (`<loc>...</loc>`) de façon bornée. */
export function extractSitemapUrls(xml: string, limit = 50): string[] {
  if (!xml) return [];
  try {
    const $ = cheerio.load(xml, { xmlMode: true });
    const urls = new Set<string>();
    $('loc').each((_, el) => {
      if (urls.size >= limit) return;
      const loc = $(el).text().trim();
      if (/^https?:\/\//i.test(loc)) urls.add(loc);
    });
    return Array.from(urls);
  } catch {
    return [];
  }
}

/**
 * Détecte un index de sitemaps (`<sitemapindex>`) : ses `<loc>` pointent
 * vers d'autres sitemaps, pas vers des articles. Le connecteur Web doit
 * alors descendre d'un niveau au lieu de traiter ces URLs comme des pages.
 */
export function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/i.test(xml || '');
}

/**
 * URLs de sitemaps déclarées dans un HTML (`<link rel="sitemap">`),
 * résolues par rapport à la page. Borné et dédupliqué.
 */
export function extractDeclaredSitemapUrls(
  html: string,
  pageUrl: string,
  limit = 5,
): string[] {
  if (!html) return [];
  try {
    const $ = cheerio.load(html);
    const urls = new Set<string>();
    $('link[rel="sitemap"]').each((_, el) => {
      if (urls.size >= limit) return;
      const href = $(el).attr('href');
      if (!href) return;
      const resolved = absoluteUrl(href, pageUrl);
      if (resolved) urls.add(resolved);
    });
    return Array.from(urls);
  } catch {
    return [];
  }
}

/** Titre synthétique d'un article découvert via sitemap (pas de titre éditorial). */
export function titleFromSitemapUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split('/').filter(Boolean).pop() ?? '';
    const slug = segment.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_]+/g, ' ').trim();
    return (slug || parsed.hostname).slice(0, 200);
  } catch {
    return 'Article (sitemap)';
  }
}
