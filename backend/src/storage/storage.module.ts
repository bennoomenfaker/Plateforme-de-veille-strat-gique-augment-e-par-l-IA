import { Global, Logger, Module } from '@nestjs/common';
import { StorageConfig } from './storage.config';
import { StorageService } from './storage.service';
import { LocalStorageService } from './local-storage.service';
import { MinioStorageService } from './minio-storage.service';

/**
 * Module de stockage, global : tous les services métier injectent le même
 * `StorageService` sans importer le SDK MinIO.
 *
 * `STORAGE_PROVIDER=local` (défaut) conserve le comportement historique ;
 * `STORAGE_PROVIDER=minio` active le stockage objet.
 */
@Global()
@Module({
  providers: [
    StorageConfig,
    {
      provide: StorageService,
      useFactory: (config: StorageConfig) => {
        const logger = new Logger('StorageModule');
        if (config.provider === 'minio') {
          logger.log(
            `Fournisseur MinIO (${config.endpoint}:${config.port}, bucket ${config.bucket})`,
          );
          return new MinioStorageService(config);
        }
        logger.log(`Fournisseur local (${config.localRoot})`);
        return new LocalStorageService(config);
      },
      inject: [StorageConfig],
    },
  ],
  exports: [StorageService, StorageConfig],
})
export class StorageModule {}
