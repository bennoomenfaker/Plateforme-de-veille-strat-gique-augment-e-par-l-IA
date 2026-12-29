import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { mkdirSync } from 'fs';
import { extname } from 'path';
import { UploadController } from './upload.controller';
import { UploadService } from './upload.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrgAccessService } from '../common/org-access.service';
import { StorageReferenceAuditService } from '../storage/storage-reference-audit.service';
import { DEFAULT_MAX_OBJECT_BYTES } from '../storage/storage.config';
import { AntivirusModule } from '../antivirus/antivirus.module';

@Module({
  imports: [
    AntivirusModule,
    MulterModule.register({
      storage: diskStorage({
        destination: (req, file, cb) => {
          const dir = './uploads/pdfs';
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
      // binaire) : ne pas rejeter DOCX/TXT à cause du Content-Type client.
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
export class UploadModule {}
