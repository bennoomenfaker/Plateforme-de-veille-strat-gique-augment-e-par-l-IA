import { Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { Client } from 'minio';
import { Readable } from 'stream';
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
} from './storage.types';
import { StorageService } from './storage.service';

/**
 * Stockage objet MinIO (compatible S3).
 *
 * Le bucket reste **privé** : ce service ne pose aucune politique publique et
 * ne demande jamais d'accès anonyme. Une URL présignée est la seule sortie
 * directe, toujours après vérification des droits côté NestJS.
 */
export class MinioStorageService extends StorageService {
  readonly provider: StorageProviderName = 'minio';
  readonly bucket: string;
  readonly maxObjectBytes: number;

  private readonly logger = new Logger(MinioStorageService.name);
  private readonly client: Client;
  private readonly settings: StorageSettings;
  private bucketChecked = false;

  constructor(settings: StorageSettings, client?: Client) {
    super();
    this.settings = settings;
    this.bucket = settings.bucket;
    this.maxObjectBytes = settings.maxObjectBytes;
    this.client =
      client ??
      new Client({
        endPoint: settings.endpoint,
        port: settings.port,
        useSSL: settings.useSsl,
        accessKey: settings.accessKey,
        secretKey: settings.secretKey,
        region: settings.region,
      });
  }

  /** Crée le bucket s'il manque. Un bucket créé reste privé. */
  async ensureReady(): Promise<void> {
    if (this.bucketChecked) return;
    try {
      const exists = await this.client.bucketExists(this.bucket);
      if (!exists) {
        await this.client.makeBucket(this.bucket, this.settings.region);
        this.logger.log(`Bucket créé (privé) : ${this.bucket}`);
      }
      this.bucketChecked = true;
    } catch (error: any) {
      this.bucketChecked = false;
      throw this.mapError(error, 'BUCKET_MISSING', `Bucket indisponible : ${this.bucket}`);
    }
  }

  async upload(input: StorageUploadInput): Promise<StoredObject> {
    const key = assertSafeObjectKey(input.key);
    await this.ensureReady();

    if (input.size && input.size > this.maxObjectBytes) {
      throw new StorageError('TOO_LARGE', 'Fichier trop volumineux');
    }

    const metadata: Record<string, string> = {
      'Content-Type': input.contentType,
      ...(input.sha256 ? { 'x-amz-meta-sha256': input.sha256 } : {}),
      ...(input.metadata ?? {}),
    };

    try {
      if (Buffer.isBuffer(input.body)) {
        const sha256 =
          input.sha256 ??
          crypto.createHash('sha256').update(input.body).digest('hex');
        await this.client.putObject(
          this.bucket,
          key,
          input.body,
          input.body.length,
          { ...metadata, 'x-amz-meta-sha256': sha256 },
        );
        return {
          provider: this.provider,
          bucket: this.bucket,
          key,
          size: input.body.length,
          contentType: input.contentType,
          sha256,
          storedAt: new Date(),
          metadata: input.metadata,
        };
      }

      if (!input.size) {
        throw new StorageError(
          'INVALID_INPUT',
          'Taille obligatoire pour un flux',
        );
      }
      await this.client.putObject(
        this.bucket,
        key,
        input.body as Readable,
        input.size,
        metadata,
      );
      const stat = await this.client.statObject(this.bucket, key);
      return {
        provider: this.provider,
        bucket: this.bucket,
        key,
        size: stat.size,
        contentType: input.contentType,
        etag: stat.etag,
        sha256: input.sha256,
        storedAt: new Date(),
        metadata: input.metadata,
      };
    } catch (error) {
      throw this.mapError(error, 'UPLOAD_FAILED', `Échec d'upload MinIO : ${key}`);
    }
  }

  async download(key: string): Promise<StorageReadResult> {
    assertSafeObjectKey(key);
    try {
      const stream = await this.client.getObject(this.bucket, key);
      const stat = await this.client.statObject(this.bucket, key);
      return {
        stream,
        size: stat.size,
        contentType:
          (stat.metaData?.['content-type'] as string) ||
          'application/octet-stream',
        etag: stat.etag,
      };
    } catch (error) {
      throw this.mapError(error, 'NOT_FOUND', `Objet introuvable : ${key}`);
    }
  }

  async delete(key: string): Promise<void> {
    assertSafeObjectKey(key);
    try {
      await this.client.removeObject(this.bucket, key);
    } catch (error) {
      throw this.mapError(error, 'DELETE_FAILED', `Suppression impossible : ${key}`);
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      assertSafeObjectKey(key);
      await this.client.statObject(this.bucket, key);
      return true;
    } catch {
      return false;
    }
  }

  async getMetadata(key: string): Promise<StoredObject | null> {
    try {
      assertSafeObjectKey(key);
      const stat = await this.client.statObject(this.bucket, key);
      return {
        provider: this.provider,
        bucket: this.bucket,
        key,
        size: stat.size,
        contentType:
          (stat.metaData?.['content-type'] as string) ||
          'application/octet-stream',
        etag: stat.etag,
        // MinIO renvoie les métadonnées utilisateur sans le préfixe
        // `x-amz-meta-` (mesuré : `{ "sha256": "…" }`).
        sha256: (stat.metaData?.sha256 ??
          stat.metaData?.['x-amz-meta-sha256']) as string | undefined,
        storedAt: new Date(stat.lastModified ?? Date.now()),
        metadata: stat.metaData as Record<string, string> | undefined,
      };
    } catch {
      return null;
    }
  }

  /** Liste le bucket privé sans mutation; une panne remonte comme indisponibilité. */
  async listObjects(prefix = ''): Promise<ListedStorageObject[]> {
    if (prefix) assertSafeObjectKey(prefix.replace(/\/$/, ''));
    await this.ensureReady();
    return new Promise<ListedStorageObject[]>((resolve, reject) => {
      const objects: ListedStorageObject[] = [];
      const stream = this.client.listObjectsV2(this.bucket, prefix, true);
      stream.on('data', (item: any) => {
        if (item?.name && Number.isFinite(Number(item.size))) {
          objects.push({
            key: item.name,
            size: Number(item.size),
            etag: item.etag,
            storedAt: item.lastModified ? new Date(item.lastModified) : undefined,
          });
        }
      });
      stream.once('error', (error: unknown) =>
        reject(this.mapError(error, 'UNAVAILABLE', 'Énumération MinIO impossible')),
      );
      stream.once('end', () =>
        resolve(objects.sort((a, b) => a.key.localeCompare(b.key))),
      );
    });
  }

  /** URL temporaire, bornée par la configuration (300 s par défaut). */
  async getPresignedUrl(
    key: string,
    expiresInSeconds?: number,
  ): Promise<string | null> {
    assertSafeObjectKey(key);
    const requested = Math.max(
      1,
      Math.min(
        expiresInSeconds ?? this.settings.presignTtlSeconds,
        this.settings.presignTtlSeconds,
      ),
    );
    try {
      return await this.client.presignedGetObject(
        this.bucket,
        key,
        requested,
      );
    } catch (error) {
      throw this.mapError(
        error,
        'PRESIGN_FAILED',
        `URL présignée impossible : ${key}`,
      );
    }
  }

  async healthCheck(): Promise<StorageHealth> {
    try {
      const exists = await this.client.bucketExists(this.bucket);
      return {
        ok: exists,
        provider: this.provider,
        bucket: this.bucket,
        detail: exists ? 'bucket présent' : 'bucket absent',
      };
    } catch (error: any) {
      return {
        ok: false,
        provider: this.provider,
        bucket: this.bucket,
        detail: error?.message ?? 'MinIO injoignable',
      };
    }
  }

  private mapError(
    error: any,
    fallback: 'BUCKET_MISSING' | 'UPLOAD_FAILED' | 'NOT_FOUND' | 'DELETE_FAILED' | 'PRESIGN_FAILED' | 'UNAVAILABLE',
    message: string,
  ): StorageError {
    if (error instanceof StorageError) return error;
    const code = String(error?.code ?? '');
    if (code === 'NoSuchKey' || code === 'NotFound' || code === 'NoSuchObject') {
      return new StorageError('NOT_FOUND', message, error);
    }
    if (code === 'NoSuchBucket') {
      return new StorageError('BUCKET_MISSING', message, error);
    }
    if (
      code === 'ECONNREFUSED' ||
      code === 'ETIMEDOUT' ||
      code === 'ENOTFOUND' ||
      code === 'EAI_AGAIN' ||
      code === 'ECONNRESET'
    ) {
      return new StorageError('UNAVAILABLE', 'MinIO injoignable', error);
    }
    this.logger.error(`${message} (${code || 'sans code'})`);
    return new StorageError(fallback, message, error);
  }
}
