import * as crypto from 'crypto';
import { PdfScraperService } from '../pdf-scraper.service';
import { MinioStorageService } from '../../../storage/minio-storage.service';
import { StorageSettings, parseStorageReference } from '../../../storage/storage.types';
import { startFixtureServer, FixtureServer } from './fixtures-server';
import { ClamAvService } from '../../../antivirus/clamav.service';

/**
 * Parcours A : PDF détecté pendant une collecte WEB → MinIO.
 *
 * Le connecteur est réel ; seul `PoliteHttp` est remplacé (la couche SSRF et
 * robots.txt est déjà couverte par `common/__tests__/security.spec.ts`).
 * Ignoré si MinIO n'est pas disponible.
 */

const endpoint = process.env.MINIO_TEST_ENDPOINT;
const clamavEndpoint = process.env.CLAMAV_TEST_HOST;
const describeMinio = endpoint && clamavEndpoint ? describe : describe.skip;

jest.setTimeout(60_000);

describeMinio('PdfScraperService → MinIO (intégration)', () => {
  let fixtures: FixtureServer;
  let storage: MinioStorageService;
  let service: PdfScraperService;
  const created: string[] = [];

  const settings: StorageSettings = {
    provider: 'minio',
    endpoint: endpoint || '',
    port: Number(process.env.MINIO_TEST_PORT || 9100),
    useSsl: false,
    accessKey: process.env.MINIO_TEST_ACCESS_KEY || '',
    secretKey: process.env.MINIO_TEST_SECRET_KEY || '',
    bucket: process.env.MINIO_TEST_BUCKET || 'veilleai-tests',
    region: 'us-east-1',
    presignTtlSeconds: 300,
    localRoot: process.cwd(),
    maxObjectBytes: 50 * 1024 * 1024,
  };

  beforeAll(async () => {
    fixtures = await startFixtureServer();
    storage = new MinioStorageService(settings);
    await storage.ensureReady();
    const polite = {
      run: async (_url: string, fn: () => Promise<unknown>) => fn(),
      httpAgent: () => undefined,
      httpsAgent: () => undefined,
    } as any;
    service = new PdfScraperService(
      polite,
      storage,
      new ClamAvService({
        CLAMAV_HOST: clamavEndpoint,
        CLAMAV_PORT: process.env.CLAMAV_TEST_PORT || '3310',
        CLAMAV_TIMEOUT_MS: process.env.CLAMAV_TEST_TIMEOUT_MS || '60000',
      } as NodeJS.ProcessEnv),
    );
  });

  afterAll(async () => {
    for (const key of created) await storage.delete(key).catch(() => undefined);
    await fixtures.close();
  });

  it('stocke le PDF collecté dans MinIO et renvoie la référence', async () => {
    const reference = await service.downloadPdf(
      `${fixtures.baseUrl}/doc.pdf`,
      'Rapport collecté.pdf',
      { organisationId: 'org-test', projectId: 'project-test' },
    );

    expect(reference).toMatch(new RegExp(`^minio://${settings.bucket}/`));
    const parsed = parseStorageReference(reference as string);
    created.push(parsed.key);

    expect(parsed.key).toContain('organizations/org-test/projects/project-test/documents/');
    expect(await storage.exists(parsed.key)).toBe(true);

    const file = await storage.download(parsed.key);
    const chunks: Buffer[] = [];
    for await (const chunk of file.stream) chunks.push(chunk as Buffer);
    const received = Buffer.concat(chunks);
    expect(received.subarray(0, 5).toString()).toBe('%PDF-');
    expect(crypto.createHash('sha256').update(received).digest('hex')).toBe(
      (await storage.getMetadata(parsed.key))?.sha256,
    );
  });

  it('refuse un contenu qui n’est pas un PDF et ne stocke rien', async () => {
    const before = await storage.exists('organizations/org-test');
    const reference = await service.downloadPdf(
      `${fixtures.baseUrl}/static.html`,
      'faux.pdf',
      { organisationId: 'org-test', projectId: 'project-test' },
    );
    expect(reference).toBeNull();
    expect(await storage.exists('organizations/org-test')).toBe(before);
  });
});
