import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalStorageService } from '../local-storage.service';
import { StorageError, StorageSettings } from '../storage.types';

/**
 * Fournisseur local : écriture atomique, lecture, métadonnées, suppression et
 * refus des chemins falsifiés. Aucun réseau, aucun MinIO.
 */

describe('LocalStorageService', () => {
  let root: string;
  let storage: LocalStorageService;

  const settings = (overrides: Partial<StorageSettings> = {}): StorageSettings => ({
    provider: 'local',
    endpoint: '',
    port: 0,
    useSsl: false,
    accessKey: '',
    secretKey: '',
    bucket: '',
    region: '',
    presignTtlSeconds: 300,
    localRoot: root,
    maxObjectBytes: 1024 * 1024,
    ...overrides,
  });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'veille-storage-'));
    storage = new LocalStorageService(settings());
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('écrit un objet et renvoie sa taille et son empreinte', async () => {
    const body = Buffer.from('%PDF-1.7 contenu');
    const stored = await storage.upload({
      key: 'uploads/pdfs/doc.pdf',
      body,
      contentType: 'application/pdf',
    });

    expect(stored.provider).toBe('local');
    expect(stored.size).toBe(body.length);
    expect(stored.sha256).toHaveLength(64);
    expect(fs.existsSync(path.join(root, 'uploads/pdfs/doc.pdf'))).toBe(true);
    // Aucun fichier temporaire résiduel.
    expect(fs.existsSync(path.join(root, 'uploads/pdfs/doc.pdf.part'))).toBe(false);
  });

  it('relit le contenu et les métadonnées', async () => {
    const body = Buffer.from('contenu de test');
    await storage.upload({
      key: 'uploads/pdfs/doc.pdf',
      body,
      contentType: 'application/pdf',
    });

    const file = await storage.download('uploads/pdfs/doc.pdf');
    const chunks: Buffer[] = [];
    for await (const chunk of file.stream) chunks.push(chunk as Buffer);

    expect(Buffer.concat(chunks).toString()).toBe('contenu de test');
    expect(file.size).toBe(body.length);
    expect(file.contentType).toBe('application/pdf');

    const metadata = await storage.getMetadata('uploads/pdfs/doc.pdf');
    expect(metadata?.size).toBe(body.length);
    expect(metadata?.sha256).toBeUndefined(); // non stocké en local
  });

  it('répond sur exists et delete, puis signale l’absence', async () => {
    await storage.upload({
      key: 'uploads/pdfs/doc.pdf',
      body: Buffer.from('x'),
      contentType: 'application/pdf',
    });

    expect(await storage.exists('uploads/pdfs/doc.pdf')).toBe(true);
    await storage.delete('uploads/pdfs/doc.pdf');
    expect(await storage.exists('uploads/pdfs/doc.pdf')).toBe(false);
    expect(await storage.getMetadata('uploads/pdfs/doc.pdf')).toBeNull();

    await expect(storage.delete('uploads/pdfs/doc.pdf')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('ne produit aucune URL présignée', async () => {
    expect(await storage.getPresignedUrl('uploads/pdfs/doc.pdf')).toBeNull();
  });

  it('conserve les objets après recréation du service (redémarrage)', async () => {
    const body = Buffer.from('%PDF-1.7 persistant');
    await storage.upload({
      key: 'uploads/pdfs/persistant.pdf',
      body,
      contentType: 'application/pdf',
    });

    const restarted = new LocalStorageService(settings());
    const file = await restarted.download('uploads/pdfs/persistant.pdf');
    const chunks: Buffer[] = [];
    for await (const chunk of file.stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(body)).toBe(true);
    expect(await restarted.exists('uploads/pdfs/persistant.pdf')).toBe(true);
  });

  it('ne détecte aucune métadonnée incohérente côté stockage absent', async () => {
    expect(await storage.getMetadata('uploads/pdfs/absent.pdf')).toBeNull();
  });

  it('refuse un objet trop volumineux', async () => {
    const small = new LocalStorageService(settings({ maxObjectBytes: 8 }));
    await expect(
      small.upload({
        key: 'uploads/pdfs/doc.pdf',
        body: Buffer.from('0123456789'),
        contentType: 'application/pdf',
      }),
    ).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(await small.exists('uploads/pdfs/doc.pdf')).toBe(false);
  });

  it('refuse une clé qui sort de la racine', async () => {
    await expect(
      storage.upload({
        key: '../evasion.pdf',
        body: Buffer.from('x'),
        contentType: 'application/pdf',
      }),
    ).rejects.toBeInstanceOf(StorageError);

    await expect(storage.download('/etc/passwd')).rejects.toBeInstanceOf(
      StorageError,
    );
  });

  it('signale un stockage local disponible', async () => {
    await expect(storage.healthCheck()).resolves.toMatchObject({
      ok: true,
      provider: 'local',
    });
  });

  it('préfixe correctement la référence stockée', () => {
    expect(storage.reference('uploads/pdfs/doc.pdf')).toBe(
      'uploads/pdfs/doc.pdf',
    );
  });
});
