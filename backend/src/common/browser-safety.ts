import { Logger } from '@nestjs/common';
import * as net from 'net';
import { promises as dns } from 'dns';
import { isBlockedAddress } from './url-safety';

/**
 * Garde SSRF du mode navigateur.
 *
 * Le navigateur ne charge pas seulement l'URL demandée : il charge les
 * redirections, les scripts, les images, les iframes, les `fetch` de la page et
 * ses sous-requêtes. Une protection limitée à l'URL initiale ne protège rien.
 *
 * Cette garde est appelée pour **chaque** requête interceptée
 * (`context.route('**' + '/*')`). Elle refuse :
 *  - tout schéma autre que `http:` et `https:` (donc `file:`, `data:`, `blob:`,
 *    `ws:`, `wss:`, `ftp:`), sauf `about:blank` interne au navigateur ;
 *  - les hôtes `localhost`, `*.localhost`, `*.local`, `*.internal` ;
 *  - toute adresse résolue privée, loopback, link-local, CGNAT, multicast ou
 *    réservée (mêmes plages que `url-safety.ts`) ;
 *  - un corps annoncé supérieur à la limite.
 *
 * Le nom d'hôte est résolu ici **et** à la connexion (voir `safeLookup` de
 * `http-politeness.ts` pour le chemin axios). Pour le navigateur, Chromium
 * résout lui-même : le risque résiduel de DNS rebinding est documenté dans
 * `docs/INTEGRATION_PLAYWRIGHT.md`.
 */

export type BlockReason =
  | 'SCHEME'
  | 'INTERNAL_HOST'
  | 'PRIVATE_ADDRESS'
  | 'DNS_FAILURE'
  | 'TOO_LARGE';

export interface SafetyVerdict {
  allowed: boolean;
  reason?: BlockReason;
  detail?: string;
}

export interface BrowserSafetyOptions {
  /**
   * Autorise la boucle locale (**tests et dev local uniquement**).
   * Par défaut : vrai seulement quand `NODE_ENV === 'test'`, ou sur demande
   * explicite `COLLECT_BROWSER_ALLOW_LOOPBACK=true`.
   */
  allowLoopback?: boolean;
  /** Durée de mise en cache d'une décision par hôte. */
  dnsCacheTtlMs?: number;
  /** Taille maximale annoncée d'une réponse (`Content-Length`). */
  maxResponseBytes?: number;
}

const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

export class BrowserSafety {
  private readonly logger = new Logger('BrowserSafety');
  private readonly allowLoopback: boolean;
  private readonly dnsCacheTtlMs: number;
  readonly maxResponseBytes: number;

  private readonly cache = new Map<
    string,
    { verdict: SafetyVerdict; expiresAt: number }
  >();

  readonly stats = { checked: 0, blocked: 0, cacheHits: 0 };

  constructor(options: BrowserSafetyOptions = {}) {
    this.allowLoopback =
      options.allowLoopback ??
      (process.env.NODE_ENV === 'test' ||
        process.env.COLLECT_BROWSER_ALLOW_LOOPBACK === 'true');
    this.dnsCacheTtlMs = options.dnsCacheTtlMs ?? 60_000;
    this.maxResponseBytes =
      options.maxResponseBytes ??
      envNumber('COLLECT_BROWSER_MAX_RESPONSE_BYTES', 20 * 1024 * 1024);
  }

  /** Vide le cache de décisions (tests, changement de configuration). */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Vérifie une requête du navigateur. Ne lève jamais : renvoie un verdict.
   * @param declaredBytes valeur de `Content-Length` si connue.
   */
  async check(rawUrl: string, declaredBytes = 0): Promise<SafetyVerdict> {
    this.stats.checked += 1;

    if (rawUrl === 'about:blank') return { allowed: true };
    if (declaredBytes > this.maxResponseBytes) {
      return this.block('TOO_LARGE', `corps annoncé ${declaredBytes} octets`);
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return this.block('SCHEME', 'URL illisible');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return this.block('SCHEME', parsed.protocol);
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (
      hostname === 'localhost' ||
      INTERNAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
    ) {
      if (this.allowLoopback && hostname === 'localhost') return { allowed: true };
      return this.block('INTERNAL_HOST', hostname);
    }

    // Une IP littérale est contrôlée sans DNS.
    if (net.isIP(hostname)) {
      if (this.isLoopbackLiteral(hostname)) return { allowed: true };
      if (isBlockedAddress(hostname)) {
        return this.block('PRIVATE_ADDRESS', hostname);
      }
      return { allowed: true };
    }

    const cached = this.cache.get(hostname);
    if (cached && cached.expiresAt > Date.now()) {
      this.stats.cacheHits += 1;
      return cached.verdict;
    }

    let addresses: string[];
    try {
      const records = await dns.lookup(hostname, { all: true, verbatim: true });
      addresses = records.map((record) => record.address);
    } catch {
      return this.block('DNS_FAILURE', hostname);
    }
    if (addresses.length === 0) return this.block('DNS_FAILURE', hostname);

    const bad = addresses.find(
      (address) =>
        !this.isLoopbackLiteral(address) && isBlockedAddress(address),
    );
    const verdict: SafetyVerdict = bad
      ? { allowed: false, reason: 'PRIVATE_ADDRESS', detail: `${hostname} → ${bad}` }
      : { allowed: true };

    this.cache.set(hostname, {
      verdict,
      expiresAt: Date.now() + this.dnsCacheTtlMs,
    });
    if (!verdict.allowed) this.stats.blocked += 1;
    return verdict;
  }

  private isLoopbackLiteral(address: string): boolean {
    return this.allowLoopback && (address === '127.0.0.1' || address === '::1');
  }

  private block(reason: BlockReason, detail: string): SafetyVerdict {
    this.stats.blocked += 1;
    this.logger.warn(`Requête refusée (${reason}) : ${detail}`);
    return { allowed: false, reason, detail };
  }
}
