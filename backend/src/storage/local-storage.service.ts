import { Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import {
  StorageError,
  StorageHealth,
  StorageProviderName,
  StorageReadResult,
  StorageSettings,
  StorageUploadInput,
  StoredObject,
  ListedStorageObject,
  assertSafeObjectKey,
  SERVED_MIME_TYPES,
} from './storage.types';
import { StorageService } from './storage.service';

/**
 * Stockage local (système de fichiers), fournisseur par défaut.
 *
 * Il reproduit exactement l'organisation existante (`uploads/pdfs/…`) : les
 * documents déjà enregistrés restent lisibles, et l'application fonctionne sans
 * MinIO. C'est le filet de sécurité de la migration progressive.
 */
export class LocalStorageService extends StorageService {
  readonly provider: StorageProviderName = 'local';
  readonly bucket = '';
  readonly maxObjectBytes: number;
  private readonly logger = new Logger(LocalStorageService.name);
  private readonly root: string;

  constructor(private readonly settings: StorageSettings) {
    super();
    this.root = path.resolve(settings.localRoot);
    this.maxObjectBytes = settings.maxObjectBytes;
  }

  /** Résout une clé relative en chemin absolu, confiné à la racine. */
  private resolveKey(key: string): string {
    // Un chemin local historique (`uploads/pdfs/x.pdf`) est déjà une clé.
    const normalized = key.replace(/^\/+/, '');
    assertSafeObjectKey(normalized);

    const absolute = path.resolve(this.root, normalized);
    if (absolute !== this.root && !absolute.startsWith(this.root + path.sep)) {
      throw new StorageError('INVALID_INPUT', 'Chemin hors racine de stockage');
    }
    return absolute;
  }

  async upload(input: StorageUploadInput): Promise<StoredObject> {
    const target = this.resolveKey(input.key);
    const temp = `${target}.part`;

    let size = input.size ?? 0;
    let sha256 = input.sha256;

    try {
      await fs.promises.mkdir(path.dirname(target), { recursive: true });

      if (Buffer.isBuffer(input.body)) {
        size = input.body.length;
        sha256 = sha256 ?? crypto.createHash('sha256').update(input.body).digest('hex');
        await fs.promises.writeFile(temp, input.body, { mode: 0o600 });
      } else {
        const hash = crypto.createHash('sha256');
        input.body.on('data', (chunk: Buffer) => hash.update(chunk));
        await pipeline(input.body, fs.createWriteStream(temp, { mode: 0o600 }));
        size = (await fs.promises.stat(temp)).size;
        sha256 = sha256 ?? hash.digest('hex');
      }

      if (size > this.maxObjectBytes) {
        await fs.promises.unlink(temp).catch(() => undefined);
        throw new StorageError('TOO_LARGE', 'Fichier trop volumineux');
      }

      await fs.promises.rename(temp, target);
      const stats = await fs.promises.stat(target);

      return {
        provider: this.provider,
        bucket: this.bucket,
        key: input.key,
        size: stats.size,
        contentType: input.contentType,
        sha256,
        storedAt: new Date(),
        metadata: input.metadata,
      };
    } catch (error) {
      await fs.promises.unlink(temp).catch(() => undefined);
      if (error instanceof StorageError) throw error;
      this.logger.error(`Échec d'écriture locale : ${(error as Error).message}`);
      throw new StorageError('UPLOAD_FAILED', 'Échec du stockage local', error);
    }
  }

  async download(key: string): Promise<StorageReadResult> {
    const target = this.resolveKey(key);
    try {
      const stats = await fs.promises.stat(target);
      if (!stats.isFile()) throw new Error('pas un fichier');
      return {
        stream: fs.createReadStream(target),
        size: stats.size,
        contentType: SERVED_MIME_TYPES[path.extname(target).toLowerCase()] ??
          'application/octet-stream',
      };
    } catch (error) {
      throw new StorageError('NOT_FOUND', `Fichier introuvable : ${key}`, error);
    }
  }

  async delete(key: string): Promise<void> {
    const target = this.resolveKey(key);
    try {
      await fs.promises.unlink(target);
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        throw new StorageError('NOT_FOUND', `Fichier introuvable : ${key}`);
      }
      throw new StorageError('DELETE_FAILED', `Suppression impossible : ${key}`, error);
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      const stats = await fs.promises.stat(this.resolveKey(key));
      return stats.isFile();
    } catch {
      return false;
    }
  }

  async getMetadata(key: string): Promise<StoredObject | null> {
    try {
      const target = this.resolveKey(key);
      const stats = await fs.promises.stat(target);
      if (!stats.isFile()) return null;
      return {
        provider: this.provider,
        bucket: this.bucket,
        key,
        size: stats.size,
        contentType:
          SERVED_MIME_TYPES[path.extname(target).toLowerCase()] ??
          'application/octet-stream',
        storedAt: stats.mtime,
      };
    } catch {
      return null;
    }
  }

  /** Énumération récursive en lecture seule, sans suivre les liens symboliques. */
  async listObjects(prefix = ''): Promise<ListedStorageObject[]> {
    const normalizedPrefix = prefix.replace(/\/$/, '');
    const start = normalizedPrefix ? this.resolveKey(normalizedPrefix) : this.root;
    const objects: ListedStorageObject[] = [];

    const visit = async (directory: string): Promise<void> => {
      const entries = await fs.promises.readdir(directory, { withFileTypes: true });
      for (const entry of entries) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          await visit(absolute);
        } else if (entry.isFile() && !entry.name.endsWith('.part')) {
          const stat = await fs.promises.stat(absolute);
          const key = path.relative(this.root, absolute).split(path.sep).join('/');
          objects.push({ key, size: stat.size, storedAt: stat.mtime });
        }
      }
    };

    try {
      await visit(start);
    } catch (error: any) {
      if (error?.code !== 'ENOENT') {
        throw new StorageError('UNAVAILABLE', 'Énumération du stockage local impossible', error);
      }
    }
    return objects
      .filter((object) => !normalizedPrefix || object.key === normalizedPrefix || object.key.startsWith(`${normalizedPrefix}/`))
      .sort((a, b) => a.key.localeCompare(b.key));
  }

  async getPresignedUrl(
    _key: string,
    _expiresInSeconds?: number,
  ): Promise<string | null> {
    // Aucun mécanisme d'URL temporaire en local : route authentifiée.
    return null;
  }

  async healthCheck(): Promise<StorageHealth> {
    try {
      await fs.promises.access(this.root, fs.constants.W_OK);
      return { ok: true, provider: this.provider, detail: this.root };
    } catch (error: any) {
      return { ok: false, provider: this.provider, detail: error?.message };
    }
  }
}
