import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { mkdirSync, readdirSync, rmSync } from 'fs';
import { extname, resolve } from 'path';
import { UploadController } from './upload.controller';
import { UploadService } from './upload.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrgAccessService } from '../common/org-access.service';
import { StorageReferenceAuditService } from '../storage/storage-reference-audit.service';
import { DEFAULT_MAX_OBJECT_BYTES } from '../storage/storage.config';
import { AntivirusModule } from '../antivirus/antivirus.module';

/**
 * Dossier d'atterrissage temporaire des uploads (CH-3/CH-4).
 *
 * Les fichiers y transitent le temps du scan antivirus, de l'extraction et
 * de la persistance définitive via `StorageService` (local pérenne ou
 * MinIO) : ce dossier n'est **pas** le stockage de référence. Il est
 * configurable (`UPLOAD_TEMP_DIR`) pour les environnements conteneurisés
 * où `./uploads/pdfs` relatif au répertoire de travail n'est pas fiable,
 * et nettoyé après chaque upload réussi ou échoué (`UploadService`).
 */
export function uploadTempDir(): string {
  const configured = (process.env.UPLOAD_TEMP_DIR ?? '').trim();
  return configured ? resolve(configured) : resolve('./uploads/pdfs');
}

@Module({
  imports: [
    AntivirusModule,
    MulterModule.register({
      storage: diskStorage({
        destination: (req, file, cb) => {
          const dir = uploadTempDir();
          try {
            mkdirSync(dir, { recursive: true });
            cb(null, dir);
          } catch (error) {
            cb(error as Error, dir);
          }
        },
        filename: (req, file, cb) => {
          const uniqueSuffix =
            Date.now() + '-' + Math.round(Math.random() * 1e9);
          cb(null, `${uniqueSuffix}${extname(file.originalname)}`);
        },
      }),
      // Le type réel est contrôlé dans UploadService (extension + signature
      // binaire) : ne pas rejeter DOCX/TXT grâce au Content-Type client.
      limits: { fileSize: DEFAULT_MAX_OBJECT_BYTES, files: 1 },
    }),
  ],
  controllers: [UploadController],
  providers: [
    UploadService,
    PrismaService,
    OrgAccessService,
    StorageReferenceAuditService,
  ],
})
export class UploadModule {
  /** Nettoie les restes du dossier temporaire au démarrage (échecs antérieurs). */
  constructor() {
    try {
      const dir = uploadTempDir();
      mkdirSync(dir, { recursive: true });
      for (const entry of readdirSync(dir)) {
        rmSync(resolve(dir, entry), { recursive: true, force: true });
      }
    } catch {
      // Le dossier sera recréé à la demande par Multer ; ne pas bloquer le boot.
    }
  }
}
