import { Injectable, Logger } from '@nestjs/common';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import { promises as dns, LookupAddress } from 'dns';
import { assertSafeUrl, isBlockedAddress } from './url-safety';
import { sanitizeText, sanitizeUrl } from './sanitize-error';

/**
 * Collecte responsable : robots.txt, limite par hôte et backoff 429.
 *
 * Trois protections distinctes, volontairement séparées :
 *  - `RobotsCache` : respecte robots.txt (RFC 9309, sous-ensemble) ;
 *  - `HostLimiter` : espace les requêtes par hôte et borne la concurrence ;
 *  - `run()` : combine les deux et rejoue une requête sur HTTP 429.
 *
 * Aucune donnée de configuration n'est codée en dur : les valeurs viennent
 * de l'environnement avec des défauts prudents.
 */

const DEFAULT_MIN_HOST_DELAY_MS = 1000;
const DEFAULT_MAX_CONCURRENCY = 2;
const DEFAULT_MAX_RETRIES = 3;
const ROBOTS_TTL_MS = 60 * 60 * 1000;
const ROBOTS_DENY_TTL_MS = 5 * 60 * 1000;

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

// ─── DNS guard au moment de la connexion (anti-rebinding) ────────────────────

/**
 * `lookup` durci pour les agents HTTP.
 *
 * La validation d'URL résout le nom, mais une réponse DNS peut changer entre
 * la vérification et la connexion (DNS rebinding). Ce `lookup` est appelé par
 * Node au moment d'ouvrir la socket : il rejette une adresse bloquée à cet
 * instant précis.
 */
export const safeLookup: net.LookupFunction = (
  hostname: string,
  options: any,
  callback: any,
) => {
  const cb =
    typeof options === 'function' ? (options as any) : (callback as any);
  const opts = typeof options === 'object' && options ? options : {};

  (dns.lookup as any)(hostname, { ...opts, all: true, verbatim: true })
    .then((addresses: LookupAddress[]) => {
      const usable = addresses.filter((entry) => !isBlockedAddress(entry.address));
      if (usable.length === 0) {
        const error: NodeJS.ErrnoException = new Error(
          `Adresse réseau interdite pour ${hostname}`,
        );
        error.code = 'EBLOCKED';
        return cb(error);
      }
      if (opts.all) return cb(null, usable);
      return cb(null, usable[0].address, usable[0].family);
    })
    .catch((error) => cb(error));
};

/** Agents HTTP/HTTPS partagés : chaque nouvelle socket passe par `safeLookup`. */
export function createSafeAgents() {
  return {
    httpAgent: new http.Agent({ keepAlive: false, lookup: safeLookup }),
    httpsAgent: new https.Agent({ keepAlive: false, lookup: safeLookup }),
  };
}

// ─── robots.txt ──────────────────────────────────────────────────────────────

interface RobotsRules {
  allow: string[];
  disallow: string[];
  crawlDelayMs?: number;
}

interface RobotsEntry {
  rules: RobotsRules;
  expiresAt: number;
}

const USER_AGENT_TOKEN = 'VeilleAI';

/**
 * Convertit un motif robots.txt en expression régulière.
 * `*` = n'importe quelle suite ; `$` final = fin d'URL. Sans `$`, le motif
 * est un préfixe (RFC 9309).
 */
function patternToRegex(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = body
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}${anchored ? '$' : '.*'}`);
}

/** Parse le groupe applicable à notre agent (ou `*`). */
export function parseRobots(content: string, userAgent = USER_AGENT_TOKEN): RobotsRules {
  const lines = content.split(/\r?\n/);
  const groups: Array<{ agents: string[]; rules: RobotsRules }> = [];
  let current: { agents: string[]; rules: RobotsRules } | null = null;
  let lastWasAgent = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const index = line.indexOf(':');
    if (index === -1) continue;
    const field = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();

    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: { allow: [], disallow: [] } };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }

    lastWasAgent = false;
    if (!current) continue;

    if (field === 'allow') current.rules.allow.push(value);
    else if (field === 'disallow' && value) current.rules.disallow.push(value);
    else if (field === 'crawl-delay') {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds > 0) {
        current.rules.crawlDelayMs = seconds * 1000;
      }
    }
  }

  const ua = userAgent.toLowerCase();
  const specific = groups.find((g) =>
    g.agents.some((agent) => agent !== '*' && ua.includes(agent)),
  );
  const generic = groups.find((g) => g.agents.includes('*'));
  return (specific ?? generic)?.rules ?? { allow: [], disallow: [] };
}

/** Longest match gagne ; à longueur égale, `Allow` l'emporte. */
export function isPathAllowed(path: string, rules: RobotsRules): boolean {
  const candidates = [
    ...rules.allow.map((pattern) => ({ pattern, allow: true })),
    ...rules.disallow.map((pattern) => ({ pattern, allow: false })),
  ];
  let best: { length: number; allow: boolean } | null = null;

  for (const candidate of candidates) {
    if (!patternToRegex(candidate.pattern).test(path)) continue;
    const length = candidate.pattern.replace(/[*$]/g, '').length;
    if (!best || length > best.length || (length === best.length && candidate.allow)) {
      best = { length, allow: candidate.allow };
    }
  }
  return best ? best.allow : true;
}

@Injectable()
export class RobotsCache {
  private readonly logger = new Logger(RobotsCache.name);
  private readonly cache = new Map<string, RobotsEntry>();
  private readonly agents = createSafeAgents();

  /** Vide le cache (tests et rafraîchissement manuel). */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Indique si l'URL est autorisée par robots.txt.
   *  - 2xx : règles appliquées ;
   *  - 401/403 : tout est interdit ;
   *  - 404/410 : tout est autorisé ;
   *  - 5xx ou erreur réseau : interdit temporairement (RFC 9309).
   */
  async isAllowed(rawUrl: string): Promise<boolean> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

    const origin = parsed.origin;
    const cached = this.cache.get(origin);
    if (cached && cached.expiresAt > Date.now()) {
      return isPathAllowed(parsed.pathname + parsed.search, cached.rules);
    }

    const rules = await this.loadRules(origin);
    return isPathAllowed(parsed.pathname + parsed.search, rules);
  }

  /** Délai demandé par `Crawl-delay`, en millisecondes. */
  crawlDelayFor(rawUrl: string): number | undefined {
    try {
      return this.cache.get(new URL(rawUrl).origin)?.rules.crawlDelayMs;
    } catch {
      return undefined;
    }
  }

  private async loadRules(origin: string): Promise<RobotsRules> {
    const robotsUrl = `${origin}/robots.txt`;
    const allowed = await assertSafeUrl(robotsUrl).then(
      () => true,
      () => false,
    );
    if (!allowed) {
      this.cache.set(origin, {
        rules: { allow: [], disallow: ['/'] },
        expiresAt: Date.now() + ROBOTS_DENY_TTL_MS,
      });
      return { allow: [], disallow: ['/'] };
    }

    try {
      const response = await fetch(robotsUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': `${USER_AGENT_TOKEN}/1.0` },
        signal: AbortSignal.timeout(8000),
      });

      if (response.status === 401 || response.status === 403) {
        const deny: RobotsRules = { allow: [], disallow: ['/'] };
        this.cache.set(origin, { rules: deny, expiresAt: Date.now() + ROBOTS_DENY_TTL_MS });
        return deny;
      }
      if (response.status === 404 || response.status === 410) {
        const open: RobotsRules = { allow: [], disallow: [] };
        this.cache.set(origin, { rules: open, expiresAt: Date.now() + ROBOTS_TTL_MS });
        return open;
      }
      if (!response.ok) {
        const deny: RobotsRules = { allow: [], disallow: ['/'] };
        this.cache.set(origin, { rules: deny, expiresAt: Date.now() + ROBOTS_DENY_TTL_MS });
        return deny;
      }

      const text = (await response.text()).slice(0, 512 * 1024);
      const rules = parseRobots(text);
      this.cache.set(origin, { rules, expiresAt: Date.now() + ROBOTS_TTL_MS });
      return rules;
    } catch (error: any) {
      this.logger.warn(
        `robots.txt illisible pour ${origin} : ${sanitizeText(error?.message ?? 'erreur')}`,
      );
      const deny: RobotsRules = { allow: [], disallow: ['/'] };
      this.cache.set(origin, { rules: deny, expiresAt: Date.now() + ROBOTS_DENY_TTL_MS });
      return deny;
    }
  }
}

// ─── Limitation par hôte et concurrence ─────────────────────────────────────

@Injectable()
export class HostLimiter {
  private readonly minDelayMs = envNumber(
    'COLLECT_MIN_HOST_DELAY_MS',
    DEFAULT_MIN_HOST_DELAY_MS,
  );
  private readonly maxConcurrency = Math.max(
    1,
    envNumber('COLLECT_MAX_CONCURRENCY', DEFAULT_MAX_CONCURRENCY),
  );

  private readonly lastRequestAt = new Map<string, number>();
  private active = 0;
  private readonly queue: Array<() => void> = [];

  /** Réinitialise l'état (tests). */
  reset(): void {
    this.lastRequestAt.clear();
    this.active = 0;
    this.queue.length = 0;
  }

  private async acquireSlot(): Promise<void> {
    if (this.active < this.maxConcurrency) {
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

  /** Attend que l'hôte soit disponible, puis marque la requête. */
  async waitTurn(url: string, delayOverrideMs?: number): Promise<void> {
    const host = new URL(url).hostname;
    const delay = Math.max(this.minDelayMs, delayOverrideMs ?? 0);
    const last = this.lastRequestAt.get(host) ?? 0;
    const wait = last + delay - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.lastRequestAt.set(host, Date.now());
  }

  /** Exécute `fn` en respectant la concurrence maximale. */
  async withSlot<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquireSlot();
    try {
      return await fn();
    } finally {
      this.releaseSlot();
    }
  }
}

// ─── Exécution combinée avec backoff 429 ────────────────────────────────────

export interface PoliteRunOptions {
  /** Ignore robots.txt (jamais utilisé par la collecte). */
  skipRobots?: boolean;
  maxRetries?: number;
  /** Délai minimal imposé pour cette requête. */
  delayOverrideMs?: number;
}

@Injectable()
export class PoliteHttp {
  private readonly logger = new Logger(PoliteHttp.name);
  private readonly agents = createSafeAgents();

  constructor(
    private readonly robots: RobotsCache,
    private readonly limiter: HostLimiter,
  ) {}

  httpAgent() {
    return this.agents.httpAgent;
  }

  httpsAgent() {
    return this.agents.httpsAgent;
  }

  /**
   * Exécute une requête HTTP dans le respect des règles de collecte.
   *
   * - URL revalidée (DNS, adresses privées) avant l'appel ;
   * - robots.txt vérifié ;
   * - espacement par hôte et concurrence bornée ;
   * - HTTP 429 rejoué avec backoff exponentiel (`Retry-After` respecté).
   */
  async run<T>(
    url: string,
    fn: () => Promise<T>,
    options: PoliteRunOptions = {},
  ): Promise<T> {
    await assertSafeUrl(url);

    if (!options.skipRobots && !(await this.robots.isAllowed(url))) {
      throw new Error(`Collecte refusée par robots.txt : ${url}`);
    }

    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;

    return this.limiter.withSlot(async () => {
      for (let attempt = 0; ; attempt++) {
        await this.limiter.waitTurn(
          url,
          options.delayOverrideMs ?? this.robots.crawlDelayFor(url),
        );
        try {
          return await fn();
        } catch (error: any) {
          const status = error?.response?.status;
          if (status !== 429 || attempt >= maxRetries) throw error;

          const retryAfter = Number(error?.response?.headers?.['retry-after']);
          const backoffMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 2 ** attempt * 1000;
          this.logger.warn(
            `HTTP 429 sur ${sanitizeUrl(url)} — nouvel essai dans ${backoffMs} ms ` +
              `(${attempt + 1}/${maxRetries})`,
          );
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
    });
  }
}
