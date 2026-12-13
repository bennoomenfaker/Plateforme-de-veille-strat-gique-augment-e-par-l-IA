import { StorageConfig } from '../storage.config';
import { StorageError } from '../storage.types';
import { LocalStorageService } from '../local-storage.service';
import { MinioStorageService } from '../minio-storage.service';

/**
 * Configuration : aucune valeur secrète codée, deux alias de variables pour
 * réutiliser `docker/minio/.env` dans le conteneur `api`.
 */

describe('StorageConfig', () => {
  it('utilise le stockage local par défaut', () => {
    const config = new StorageConfig({} as NodeJS.ProcessEnv);
    expect(config.provider).toBe('local');
    expect(config.bucket).toBe('veilleai-documents');
    expect(config.presignTtlSeconds).toBe(300);
  });

  it('refuse un fournisseur inconnu', () => {
    expect(
      () => new StorageConfig({ STORAGE_PROVIDER: 's3-magique' } as any),
    ).toThrow(StorageError);
  });

  it('refuse minio sans identifiants', () => {
    expect(
      () => new StorageConfig({ STORAGE_PROVIDER: 'minio' } as any),
    ).toThrow(/identifiants/);
  });

  it('accepte les alias MINIO_ROOT_USER / MINIO_ROOT_PASSWORD', () => {
    const config = new StorageConfig({
      STORAGE_PROVIDER: 'minio',
      MINIO_ROOT_USER: 'user',
      MINIO_ROOT_PASSWORD: 'secret',
      MINIO_ENDPOINT: '127.0.0.1',
      MINIO_PORT: '9100',
    } as any);

    expect(config.provider).toBe('minio');
    expect(config.accessKey).toBe('user');
    expect(config.secretKey).toBe('secret');
    expect(config.port).toBe(9100);
    expect(config.useSsl).toBe(false);
  });

  it('ne divulgue aucun secret dans describe()', () => {
    const config = new StorageConfig({
      STORAGE_PROVIDER: 'minio',
      MINIO_ACCESS_KEY: 'cle-secrete-abcdef',
      MINIO_SECRET_KEY: 'valeur-tres-secrete',
    } as any);

    const described = JSON.stringify(config.describe());
    expect(described).not.toContain('cle-secrete-abcdef');
    expect(described).not.toContain('valeur-tres-secrete');
  });
});

describe('sélection du fournisseur', () => {
  it('retourne le service attendu selon la configuration', () => {
    const local = new StorageConfig({} as NodeJS.ProcessEnv);
    expect(local.provider).toBe('local');

    const minio = new StorageConfig({
      STORAGE_PROVIDER: 'minio',
      MINIO_ACCESS_KEY: 'k',
      MINIO_SECRET_KEY: 's',
    } as any);
    expect(minio.provider).toBe('minio');
  });

  it('instancie sans réseau les deux services', () => {
    const local = new LocalStorageService(new StorageConfig({} as any));
    expect(local.provider).toBe('local');

    const minio = new MinioStorageService(
      new StorageConfig({
        STORAGE_PROVIDER: 'minio',
        MINIO_ACCESS_KEY: 'k',
        MINIO_SECRET_KEY: 's',
      } as any),
    );
    expect(minio.provider).toBe('minio');
  });
});
