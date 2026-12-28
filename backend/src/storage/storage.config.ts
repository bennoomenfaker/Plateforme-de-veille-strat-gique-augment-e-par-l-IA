import { Injectable, Logger, Optional } from '@nestjs/common';
import * as path from 'path';
import {
  StorageError,
  StorageProviderName,
  StorageSettings,
} from './storage.types';

/**
 * Configuration du stockage, lue dans l'environnement **du processus**.
 *
 * Aucune valeur secrète n'est écrite dans le code. Les noms acceptent deux
 * variantes pour permettre au conteneur `api` de réutiliser le fichier
 * `docker/minio/.env` sans dupliquer les secrets :
 *  - `MINIO_ACCESS_KEY` ou `MINIO_ROOT_USER` ;
 *  - `MINIO_SECRET_KEY` ou `MINIO_ROOT_PASSWORD`.
 */

const DEFAULT_BUCKET = 'veilleai-documents';
const DEFAULT_REGION = 'us-east-1';
const DEFAULT_PORT = 9100;
/** Limite métier actuelle : 50 MiB, documentée dans INTEGRATION_MINIO.md. */
export const DEFAULT_MAX_OBJECT_BYTES = 50 * 1024 * 1024;

function readString(source: NodeJS.ProcessEnv, ...names: string[]): string {
  for (const name of names) {
    const value = source[name];
    if (value !== undefined && value !== '') return value;
  }
  return '';
}

function readNumber(
  source: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const raw = Number(source[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

function readBoolean(
  source: NodeJS.ProcessEnv,
  name: string,
  fallback: boolean,
): boolean {
  const raw = source[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

@Injectable()
export class StorageConfig implements StorageSettings {
  private readonly logger = new Logger(StorageConfig.name);

  readonly provider: StorageProviderName;
  readonly endpoint: string;
  readonly port: number;
  readonly useSsl: boolean;
  readonly accessKey: string;
  readonly secretKey: string;
  readonly bucket: string;
  readonly region: string;
  readonly presignTtlSeconds: number;
  readonly localRoot: string;
  readonly maxObjectBytes: number;

  /**
   * `@Optional()` : Nest n'a aucun fournisseur `NodeJS.ProcessEnv` à injecter.
   * Le paramètre existe uniquement pour les tests, qui passent un faux
   * environnement. En production, `process.env` est utilisé.
   */
  constructor(@Optional() env: NodeJS.ProcessEnv = process.env) {
    const requested = (env.STORAGE_PROVIDER || 'local').trim().toLowerCase();
    if (requested !== 'local' && requested !== 'minio') {
      throw new StorageError(
        'INVALID_INPUT',
        `STORAGE_PROVIDER inconnu : ${requested} (attendu : local ou minio)`,
      );
    }

    this.provider = requested;
    this.endpoint = readString(env, 'MINIO_ENDPOINT') || '127.0.0.1';
    this.port = readNumber(env, 'MINIO_PORT', DEFAULT_PORT);
    this.useSsl = readBoolean(env, 'MINIO_USE_SSL', false);
    this.accessKey = readString(env, 'MINIO_ACCESS_KEY', 'MINIO_ROOT_USER');
    this.secretKey = readString(env, 'MINIO_SECRET_KEY', 'MINIO_ROOT_PASSWORD');
    this.bucket = readString(env, 'MINIO_BUCKET') || DEFAULT_BUCKET;
    this.region = readString(env, 'MINIO_REGION') || DEFAULT_REGION;
    this.presignTtlSeconds = Math.min(
      3600,
      readNumber(env, 'STORAGE_PRESIGN_TTL_SECONDS', 300),
    );
    this.localRoot = path.resolve(
      readString(env, 'STORAGE_LOCAL_ROOT') || process.cwd(),
    );
    this.maxObjectBytes = readNumber(
      env,
      'STORAGE_MAX_OBJECT_BYTES',
      DEFAULT_MAX_OBJECT_BYTES,
    );

    if (this.provider === 'minio' && (!this.accessKey || !this.secretKey)) {
      throw new StorageError(
        'INVALID_INPUT',
        'STORAGE_PROVIDER=minio sans identifiants : définir MINIO_ACCESS_KEY ' +
          'et MINIO_SECRET_KEY (ou MINIO_ROOT_USER / MINIO_ROOT_PASSWORD)',
      );
    }

    this.logger.log(
      `Stockage : ${this.provider}` +
        (this.provider === 'minio'
          ? ` (${this.endpoint}:${this.port}, bucket ${this.bucket})`
          : ` (racine ${this.localRoot})`),
    );
  }

  /** Résumé sans secret, utilisable dans les logs et les diagnostics. */
  describe(): Record<string, unknown> {
    return {
      provider: this.provider,
      endpoint: this.provider === 'minio' ? this.endpoint : undefined,
      port: this.provider === 'minio' ? this.port : undefined,
      use_ssl: this.provider === 'minio' ? this.useSsl : undefined,
      bucket: this.provider === 'minio' ? this.bucket : undefined,
      region: this.region,
      presign_ttl_seconds: this.presignTtlSeconds,
      max_object_bytes: this.maxObjectBytes,
    };
  }
}
