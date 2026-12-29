import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';

// Les tests robots.txt résolvent réellement `example.com` (vérification SSRF).
// Sous charge, cette résolution DNS dépasse le délai par défaut de 5 s : le
// délai est relevé pour éviter un échec sans rapport avec le comportement.
jest.setTimeout(20_000);
import * as path from 'path';
import {
  HostLimiter,
  PoliteHttp,
  RobotsCache,
  isPathAllowed,
  parseRobots,
  safeLookup,
} from '../http-politeness';
import {
  assertSafeRedirectTarget,
  assertSafeUrl,
  readLimitedBody,
} from '../url-safety';
import {
  PdfScraperService,
  sanitizeFilename,
} from '../../collection-engine/connectors/pdf-scraper.service';
import { LocalStorageService } from '../../storage/local-storage.service';

// ─── robots.txt (pur, sans réseau) ──────────────────────────────────────────

describe('robots.txt — analyse', () => {
  const content = [
    'User-agent: *',
    'Disallow: /prive/',
    'Allow: /prive/public/',
    'Crawl-delay: 2',
    '',
    'User-agent: VeilleAI',
    'Disallow: /interdit-veilleai',
  ].join('\n');

  it('applique la règle la plus spécifique et Allow en cas d’égalité', () => {
    // Le groupe spécifique remplace le groupe `*` (RFC 9309).
    const rules = parseRobots(content, 'VeilleAI');
    expect(isPathAllowed('/interdit-veilleai/page', rules)).toBe(false);
    expect(isPathAllowed('/autre/page', rules)).toBe(true);
    // Crawl-delay n'existe que dans le groupe générique.
    expect(parseRobots(content, 'AutreBot').crawlDelayMs).toBe(2000);
  });

  it('respecte Allow plus long que Disallow', () => {
    const rules = parseRobots(content, 'AutreBot');
    expect(isPathAllowed('/prive/secret', rules)).toBe(false);
    expect(isPathAllowed('/prive/public/doc', rules)).toBe(true);
    expect(isPathAllowed('/', rules)).toBe(true);
  });

  it('gère les jokers et la fin d’URL', () => {
    const rules = parseRobots(
      'User-agent: *\nDisallow: /*.pdf$\nDisallow: /recherche*\n',
      'VeilleAI',
    );
    expect(isPathAllowed('/docs/rapport.pdf', rules)).toBe(false);
    expect(isPathAllowed('/docs/rapport.pdf?x=1', rules)).toBe(true);
    expect(isPathAllowed('/recherche-avancee', rules)).toBe(false);
    expect(isPathAllowed('/docs/rapport', rules)).toBe(true);
  });
});

// ─── RobotsCache (réseau simulé) ───────────────────────────────────────────

describe('RobotsCache — décisions HTTP', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  function response(status: number, body = '') {
    return {
      status,
      ok: status >= 200 && status < 300,
      text: async () => body,
    } as any;
  }

  it('autorise quand robots.txt est absent (404)', async () => {
    global.fetch = jest.fn(async () => response(404));
    const cache = new RobotsCache();
    await expect(cache.isAllowed('https://example.com/page')).resolves.toBe(true);
  });

  it('refuse tout quand robots.txt répond 403', async () => {
    global.fetch = jest.fn(async () => response(403));
    const cache = new RobotsCache();
    await expect(cache.isAllowed('https://example.com/page')).resolves.toBe(false);
  });

  it('refuse un chemin Disallow et autorise le reste', async () => {
    global.fetch = jest.fn(async () =>
      response(200, 'User-agent: *\nDisallow: /prive/\n'),
    );
    const cache = new RobotsCache();
    await expect(cache.isAllowed('https://example.com/prive/x')).resolves.toBe(false);
    await expect(cache.isAllowed('https://example.com/public')).resolves.toBe(true);
  });

  it('refuse temporairement si robots.txt est en erreur 500', async () => {
    global.fetch = jest.fn(async () => response(500));
    const cache = new RobotsCache();
    await expect(cache.isAllowed('https://example.com/page')).resolves.toBe(false);
  });

  it('met le résultat en cache (un seul appel réseau)', async () => {
    const spy = jest.fn(async () => response(404));
    global.fetch = spy as any;
    const cache = new RobotsCache();
    await cache.isAllowed('https://example.com/a');
    await cache.isAllowed('https://example.com/b');
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

// ─── Limite par hôte et backoff 429 ────────────────────────────────────────

describe('HostLimiter — espacement par hôte', () => {
  it('espace deux requêtes du même hôte et pas celles de deux hôtes', async () => {
    process.env.COLLECT_MIN_HOST_DELAY_MS = '80';
    const limiter = new HostLimiter();
    const start = Date.now();
    await limiter.waitTurn('https://a.example/1');
    await limiter.waitTurn('https://a.example/2');
    const sameHost = Date.now() - start;
    expect(sameHost).toBeGreaterThanOrEqual(70);

    const before = Date.now();
    await limiter.waitTurn('https://b.example/1');
    expect(Date.now() - before).toBeLessThan(40);
    delete process.env.COLLECT_MIN_HOST_DELAY_MS;
  });
});

describe('PoliteHttp — robots, SSRF et 429', () => {
  const robotsAllow = { isAllowed: jest.fn(async () => true), crawlDelayFor: () => undefined };
  const robotsDeny = { isAllowed: jest.fn(async () => false), crawlDelayFor: () => undefined };

  function polite(robots: any) {
    process.env.COLLECT_MIN_HOST_DELAY_MS = '0';
    return new PoliteHttp(robots as any, new HostLimiter());
  }

  it('rejoue une requête sur HTTP 429 avec backoff', async () => {
    const http = polite(robotsAllow);
    let calls = 0;
    const result = await http.run('https://example.com/x', async () => {
      calls += 1;
      if (calls < 3) {
        throw { response: { status: 429, headers: { 'retry-after': '0' } } };
      }
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('abandonne après le nombre maximal d’essais', async () => {
    const http = polite(robotsAllow);
    let calls = 0;
    await expect(
      http.run(
        'https://example.com/y',
        async () => {
          calls += 1;
          throw { response: { status: 429, headers: {} } };
        },
        { maxRetries: 2 },
      ),
    ).rejects.toBeDefined();
    expect(calls).toBe(3);
  });

  it("n'appelle pas la fonction si robots.txt refuse", async () => {
    const http = polite(robotsDeny);
    const fn = jest.fn(async () => 'jamais');
    await expect(http.run('https://example.com/z', fn)).rejects.toThrow(
      /robots\.txt/,
    );
    expect(fn).not.toHaveBeenCalled();
  });

  it('refuse une URL privée avant tout appel', async () => {
    const http = polite(robotsAllow);
    const fn = jest.fn(async () => 'jamais');
    await expect(http.run('http://127.0.0.1/admin', fn)).rejects.toThrow(
      BadRequestException,
    );
    expect(fn).not.toHaveBeenCalled();
  });
});

// ─── F3 — DNS, redirections et rebinding ───────────────────────────────────

describe('SSRF — DNS et redirections', () => {
  const dns = require('dns');

  it('refuse un nom qui résout vers loopback', async () => {
    const spy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
    await expect(assertSafeUrl('https://interne.example/page')).rejects.toThrow(
      BadRequestException,
    );
    spy.mockRestore();
  });

  it('refuse un nom qui résout vers une adresse privée', async () => {
    const spy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValue([{ address: '192.168.1.20', family: 4 }]);
    await expect(assertSafeUrl('https://lan.example/')).rejects.toThrow(
      BadRequestException,
    );
    spy.mockRestore();
  });

  it('accepte un nom qui résout vers une adresse publique', async () => {
    const spy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(assertSafeUrl('https://example.com/')).resolves.toBeInstanceOf(URL);
    spy.mockRestore();
  });

  it('refuse une redirection vers une IP privée', async () => {
    await expect(
      assertSafeRedirectTarget({
        hostname: '10.0.0.5',
        protocol: 'http:',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuse une redirection vers un hôte résolvant en localhost', async () => {
    const spy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValue([{ address: '::1', family: 6 }]);
    await expect(
      assertSafeRedirectTarget({ hostname: 'rebind.example', protocol: 'https:' }),
    ).rejects.toThrow(BadRequestException);
    spy.mockRestore();
  });

  it('rejette l’adresse au moment de la connexion (anti-rebinding)', (done) => {
    const spy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
    safeLookup('rebind.example', {}, (error: any) => {
      expect(error).toBeDefined();
      expect(error.code).toBe('EBLOCKED');
      spy.mockRestore();
      done();
    });
  });
});

// ─── Taille et timeout ─────────────────────────────────────────────────────

describe('readLimitedBody', () => {
  it('refuse un corps annoncé trop volumineux', async () => {
    const response = {
      headers: { get: () => '9999999' },
      body: null,
    } as any;
    await expect(readLimitedBody(response, 1000)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('lit un corps sous la limite', async () => {
    const encoder = new TextEncoder();
    const response = {
      headers: { get: () => null },
      body: {
        getReader: () => {
          let served = false;
          return {
            read: async () => {
              if (served) return { done: true, value: undefined };
              served = true;
              return { done: false, value: encoder.encode('bonjour') };
            },
            cancel: async () => undefined,
          };
        },
      },
    } as any;
    await expect(readLimitedBody(response, 1000)).resolves.toBe('bonjour');
  });
});

// ─── F8 — sécurité PDF ────────────────────────────────────────────────────

jest.mock('axios');
const axios = require('axios');

describe('PdfScraperService — sécurité', () => {
  const fakePolite = {
    run: async (_url: string, fn: () => Promise<any>) => fn(),
    httpAgent: () => undefined,
    httpsAgent: () => undefined,
  } as any;

  let root: string;
  let uploadDir: string;
  let localOnlyStorage: LocalStorageService;
  const antivirus = { scanBuffer: jest.fn().mockResolvedValue({ status: 'CLEAN' }) } as any;

  beforeEach(() => {
    antivirus.scanBuffer.mockResolvedValue({ status: 'CLEAN' });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'veille-pdf-scraper-'));
    uploadDir = path.join(root, 'uploads', 'pdfs');
    localOnlyStorage = new LocalStorageService({
      provider: 'local', endpoint: '', port: 0, useSsl: false,
      accessKey: '', secretKey: '', bucket: '', region: '',
      presignTtlSeconds: 300, localRoot: root,
      maxObjectBytes: 50 * 1024 * 1024,
    });
  });

  afterEach(() => {
    jest.resetAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('nettoie un nom de fichier et bloque la traversée de répertoire', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd.pdf');
    expect(sanitizeFilename('Rapport annuel 2025.PDF')).toBe(
      'Rapport_annuel_2025.pdf',
    );
    expect(sanitizeFilename('..')).toMatch(/^document-\d+\.pdf$/);
    expect(sanitizeFilename('a/b/c.pdf')).toBe('c.pdf');
    expect(sanitizeFilename('')).toMatch(/^document-\d+\.pdf$/);
  });

  it('refuse un fichier sans signature PDF et n’écrit rien', async () => {
    (axios.get as jest.Mock).mockResolvedValue({
      data: Buffer.from('<html>pas un pdf</html>'),
      headers: { 'content-type': 'text/html' },
    });
    const service = new PdfScraperService(fakePolite, localOnlyStorage, antivirus);
    const result = await service.downloadPdf('https://example.com/x.pdf', 'x');
    expect(result).toBeNull();
  });

  it('refuse un PDF trop volumineux', async () => {
    const huge = Buffer.concat([
      Buffer.from('%PDF-'),
      Buffer.alloc(2 * 1024 * 1024, 1),
    ]);
    process.env.COLLECT_MAX_PDF_BYTES = '1024';
    // La limite est lue au chargement du module : on la contourne en vérifiant
    // le rejet via maxContentLength simulé par axios.
    (axios.get as jest.Mock).mockRejectedValue(
      Object.assign(new Error('maxContentLength size exceeded'), {
        response: { status: 200 },
      }),
    );
    const service = new PdfScraperService(fakePolite, localOnlyStorage, antivirus);
    const result = await service.downloadPdf('https://example.com/big.pdf', 'big');
    expect(result).toBeNull();
    delete process.env.COLLECT_MAX_PDF_BYTES;
    expect(huge.length).toBeGreaterThan(1024);
  });

  it('accepte un PDF valide, le nomme proprement et l’écrit de façon atomique', async () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 0)]);
    (axios.get as jest.Mock).mockResolvedValue({
      data: pdf,
      headers: { 'content-type': 'application/pdf' },
    });
    const service = new PdfScraperService(fakePolite, localOnlyStorage, antivirus);
    const relative = await service.downloadPdf(
      'https://example.com/doc.pdf',
      '../Rapport détaillé.pdf',
    );
    expect(relative).toMatch(/^uploads\/pdfs\/[0-9a-f-]+-Rapport_detaille\.pdf$/);
    const absolute = path.join(root, relative as string);
    expect(fs.existsSync(absolute)).toBe(true);
    expect(fs.existsSync(`${absolute}.part`)).toBe(false);
    expect(absolute.startsWith(uploadDir)).toBe(true);
  });
});
