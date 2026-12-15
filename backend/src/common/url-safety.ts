import { BadRequestException } from '@nestjs/common';
import { promises as dns } from 'dns';
import * as net from 'net';

/**
 * Protection SSRF pour la collecte.
 *
 * Une URL de plan de collecte est fournie par un utilisateur. Sans contrôle,
 * elle peut viser `http://localhost:3000`, le réseau Docker, un service cloud
 * interne ou l'endpoint de métadonnées `169.254.169.254`.
 *
 * Stratégie :
 *  - seuls `http:` et `https:` sont acceptés ;
 *  - la résolution DNS est vérifiée : aucune adresse privée, loopback,
 *    link-local ou réservée ;
 *  - les redirections sont suivies manuellement, chaque cible revalidée ;
 *  - taille et durée sont bornées.
 */

const MAX_REDIRECTS = 5;
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024; // 20 Mo
const DEFAULT_TIMEOUT_MS = 15_000;

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const BLOCKED_V4: Array<[number, number]> = [
  ['0.0.0.0', '0.255.255.255'],
  ['10.0.0.0', '10.255.255.255'],
  ['100.64.0.0', '100.127.255.255'],
  ['127.0.0.0', '127.255.255.255'],
  ['169.254.0.0', '169.254.255.255'],
  ['172.16.0.0', '172.31.255.255'],
  ['192.0.0.0', '192.0.2.255'],
  ['192.168.0.0', '192.168.255.255'],
  ['198.18.0.0', '198.19.255.255'],
  ['224.0.0.0', '239.255.255.255'],
  ['240.0.0.0', '255.255.255.255'],
].map(([a, b]) => [ipv4ToInt(a), ipv4ToInt(b)] as [number, number]);

function isBlockedIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  return BLOCKED_V4.some(([min, max]) => value >= min && value <= max);
}

function isBlockedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fe80')) return true; // link-local
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
  // IPv4 mappée (::ffff:127.0.0.1)
  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedIpv4(mapped[1]);
  return false;
}

export function isBlockedAddress(address: string): boolean {
  if (net.isIPv4(address)) return isBlockedIpv4(address);
  if (net.isIPv6(address)) return isBlockedIpv6(address);
  return true; // format inconnu : refus par défaut
}

/**
 * Vérifie qu'une URL est utilisable pour une sortie réseau.
 * @throws BadRequestException si le protocole ou la cible sont interdits.
 */
export async function assertSafeUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestException('URL invalide');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestException('Seuls les protocoles http et https sont autorisés');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new BadRequestException('Adresse interne interdite');
  }

  // Une IP littérale est contrôlée directement ; un nom est résolu.
  if (net.isIP(hostname)) {
    if (isBlockedAddress(hostname)) {
      throw new BadRequestException('Adresse réseau privée interdite');
    }
    return parsed;
  }

  let addresses: string[];
  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    addresses = records.map((r) => r.address);
  } catch {
    throw new BadRequestException('Hôte introuvable');
  }

  if (addresses.length === 0) throw new BadRequestException('Hôte introuvable');
  for (const address of addresses) {
    if (isBlockedAddress(address)) {
      throw new BadRequestException('Adresse réseau privée interdite');
    }
  }
  return parsed;
}

/**
 * Contrôle ASYNCHRONE d'une redirection axios (`beforeRedirect`).
 *
 * `assertSafeRedirectHost` seul ne regarde que le hostname littéral : un nom
 * qui résout vers `127.0.0.1` passait le filtre. Cette variante résout le DNS
 * et refuse toute adresse privée avant que la redirection ne soit suivie.
 */
export async function assertSafeRedirectTarget(options: {
  hostname?: string;
  host?: string;
  protocol?: string;
  href?: string;
}): Promise<void> {
  // Le protocole fourni par axios est `http:` / `https:` ; conserver le `:`
  // séparateur. `''.slice(1)` produisait `https//hôte/` (URL invalide), ce qui
  // faisait rejeter par `assertSafeUrl` toute redirection, même sûre.
  const protocol = (options.protocol || 'https:').replace(/:$/, '') + ':';
  const host = options.hostname || (options.host || '').replace(/:\d+$/, '');
  const port = options.host && /:(\d+)$/.test(options.host)
    ? options.host.match(/:(\d+)$/)![1]
    : undefined;

  if (!host) return;
  const target = `${protocol}//${host}${port ? `:${port}` : ''}/`;
  await assertSafeUrl(target);
}

/**
 * Contrôle synchrone d'une redirection axios (`beforeRedirect`).
 * Refuse une cible littéralement interne, sans résolution DNS.
 * Conservé pour les cas où l'on ne peut pas attendre ; la collecte utilise
 * `assertSafeRedirectTarget`.
 */
export function assertSafeRedirectHost(options: {
  hostname?: string;
  host?: string;
}): void {
  const host = (options.hostname || options.host || '').toString().replace(/:.+$/, '');
  if (!host) return;
  const bare = host.replace(/^\[|\]$/g, '');
  if (
    bare === 'localhost' ||
    bare.endsWith('.localhost') ||
    bare.endsWith('.local') ||
    bare.endsWith('.internal')
  ) {
    throw new BadRequestException('Redirection vers une adresse interne refusée');
  }
  if (net.isIP(bare) && isBlockedAddress(bare)) {
    throw new BadRequestException('Redirection vers une adresse interne refusée');
  }
}

/**
 * `fetch` durci : URL validée, redirections revalidées, taille bornée.
 */
export async function safeFetch(
  rawUrl: string,
  options: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...init } = options;
  let current = await assertSafeUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(current.toString(), {
        ...init,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const location = response.headers.get('location');
    const isRedirect = response.status >= 300 && response.status < 400;
    if (!isRedirect || !location) return response;

    current = await assertSafeUrl(new URL(location, current).toString());
  }

  throw new BadRequestException('Trop de redirections');
}

/** Lit un flux en refusant les corps trop volumineux. */
export async function readLimitedBody(
  response: Response,
  maxBytes = MAX_DOWNLOAD_BYTES,
): Promise<string> {
  const declared = Number(response.headers.get('content-length') || '0');
  if (declared > maxBytes) {
    throw new BadRequestException('Fichier source trop volumineux');
  }

  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new BadRequestException('Fichier source trop volumineux');
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}
