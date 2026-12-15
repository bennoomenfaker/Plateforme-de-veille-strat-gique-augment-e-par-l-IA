import * as crypto from 'crypto';
import { MinioStorageService } from '../minio-storage.service';
import { StorageError, StorageSettings } from '../storage.types';

/**
 * Intégration réelle avec le MinIO local (`docker compose up -d minio`).
 *
 * Ces tests sont **ignorés** si `MINIO_TEST_ENDPOINT` n'est pas fourni : la
 * suite reste exécutable sur une machine sans Docker.
 *
 * Exécution :
 *   MINIO_TEST_ENDPOINT=127.0.0.1 MINIO_TEST_PORT=9100 \
 *   MINIO_TEST_ACCESS_KEY=… MINIO_TEST_SECRET_KEY=… \
 *   MINIO_TEST_BUCKET=veilleai-tests npx jest minio-storage --runInBand
 */

const endpoint = process.env.MINIO_TEST_ENDPOINT;
const describeMinio = endpoint ? describe : describe.skip;

const settings: StorageSettings = {
  provider: 'minio',
  endpoint: endpoint || '',
  port: Number(process.env.MINIO_TEST_PORT || 9100),
  useSsl: process.env.MINIO_TEST_USE_SSL === 'true',
  accessKey: process.env.MINIO_TEST_ACCESS_KEY || '',
  secretKey: process.env.MINIO_TEST_SECRET_KEY || '',
  bucket: process.env.MINIO_TEST_BUCKET || 'veilleai-tests',
  region: 'us-east-1',
  presignTtlSeconds: 300,
  localRoot: process.cwd(),
  maxObjectBytes: 5 * 1024 * 1024,
};

jest.setTimeout(60_000);

describeMinio('MinioStorageService (intégration)', () => {
  let storage: MinioStorageService;
  const key = `tests/${Date.now()}-${crypto.randomUUID()}/document.pdf`;
  const body = Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.from('Document de test VeilleAI — intégration MinIO.\n'),
  ]);

  beforeAll(async () => {
    storage = new MinioStorageService(settings);
    await storage.ensureReady();
  });

  afterAll(async () => {
    await storage.delete(key).catch(() => undefined);
  });

  it('crée le bucket privé et le signale disponible', async () => {
    const health = await storage.healthCheck();
    expect(health).toMatchObject({ ok: true, provider: 'minio' });
  });

  it('téléverse un PDF et conserve son empreinte SHA-256', async () => {
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');
    const stored = await storage.upload({
      key,
      body,
      size: body.length,
      contentType: 'application/pdf',
      sha256,
    });

    expect(stored.provider).toBe('minio');
    expect(stored.bucket).toBe(settings.bucket);
    expect(stored.size).toBe(body.length);
    expect(stored.sha256).toBe(sha256);
    expect(await storage.exists(key)).toBe(true);
  });

  it('relit le contenu à l’identique (intégrité SHA-256)', async () => {
    const file = await storage.download(key);
    const chunks: Buffer[] = [];
    for await (const chunk of file.stream) chunks.push(chunk as Buffer);
    const received = Buffer.concat(chunks);

    expect(received.length).toBe(body.length);
    expect(crypto.createHash('sha256').update(received).digest('hex')).toBe(
      crypto.createHash('sha256').update(body).digest('hex'),
    );
    expect(file.contentType).toBe('application/pdf');
  });

  it('expose les métadonnées de l’objet', async () => {
    const metadata = await storage.getMetadata(key);
    expect(metadata?.size).toBe(body.length);
    expect(metadata?.sha256).toBe(
      crypto.createHash('sha256').update(body).digest('hex'),
    );
  });

  it('conserve l’objet après recréation du service (redémarrage)', async () => {
    const restarted = new MinioStorageService(settings);
    const file = await restarted.download(key);
    const chunks: Buffer[] = [];
    for await (const chunk of file.stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(body)).toBe(true);
    expect(await restarted.exists(key)).toBe(true);
    const url = await restarted.getPresignedUrl(key, 60);
    const response = await fetch(url as string);
    expect(response.status).toBe(200);
  });

  it('garde le bucket privé : aucun accès anonyme', async () => {
    const anonymous = await fetch(
      `${settings.useSsl ? 'https' : 'http'}://${settings.endpoint}:${settings.port}/${settings.bucket}/${key}`,
    );
    expect(anonymous.status).toBeGreaterThanOrEqual(400);
    expect([401, 403]).toContain(anonymous.status);
  });

  it('produit une URL présignée utilisable', async () => {
    const url = await storage.getPresignedUrl(key, 60);
    expect(url).toContain(settings.bucket);

    const response = await fetch(url as string);
    expect(response.status).toBe(200);
    const received = Buffer.from(await response.arrayBuffer());
    expect(received.length).toBe(body.length);
  });

  it('refuse une URL présignée expirée', async () => {
    const url = await storage.getPresignedUrl(key, 1);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const response = await fetch(url as string);
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it('refuse un chemin objet falsifié', async () => {
    await expect(storage.download('../secret.pdf')).rejects.toBeInstanceOf(
      StorageError,
    );
    await expect(storage.upload({
      key: 'organizations/../x.pdf',
      body: Buffer.from('x'),
      contentType: 'application/pdf',
    })).rejects.toBeInstanceOf(StorageError);
  });

  it('supprime l’objet puis le signale absent', async () => {
    await storage.delete(key);
    expect(await storage.exists(key)).toBe(false);
    expect(await storage.getMetadata(key)).toBeNull();
  });

  it('signale proprement un MinIO indisponible (connexion refusée)', async () => {
    const down = new MinioStorageService({ ...settings, port: 1 });
    const health = await down.healthCheck();
    expect(health.ok).toBe(false);
    expect(health.provider).toBe('minio');
    await expect(
      down.upload({
        key: `${key}.down`,
        body: Buffer.from('%PDF-1.4'),
        contentType: 'application/pdf',
      }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(down.download(key)).rejects.toBeInstanceOf(StorageError);
  });
});
