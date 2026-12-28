import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Request,
  BadRequestException,
  Body,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { UploadService } from './upload.service';
import { StorageReferenceAuditService } from '../storage/storage-reference-audit.service';
import { DEFAULT_MAX_OBJECT_BYTES } from '../storage/storage.config';

@Controller('uploads')
@UseGuards(JwtAuthGuard)
export class UploadController {
  constructor(
    private readonly uploadService: UploadService,
    private readonly storageAudit: StorageReferenceAuditService,
  ) {}

  /**
   * Import d'un document : PDF, DOCX ou TXT.
   * Le nom de route reste `pdf` pour ne pas casser le frontend existant ;
   * le type réel est détecté côté service, signature binaire comprise.
   * Taille limitée avant écriture (50 MiB, choix métier documenté), un seul
   * fichier par requête.
   */
  @Post('pdf')
  @Post('document')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: DEFAULT_MAX_OBJECT_BYTES, files: 1 },
    }),
  )
  async uploadPdf(
    @UploadedFile() file: any,
    @Body('plan_id') planId: string,
    @Request() req: any,
  ) {
    if (!file) throw new BadRequestException('Aucun fichier envoyé');
    if (!planId) throw new BadRequestException('plan_id obligatoire');
    return this.uploadService.uploadPdf(file, planId, req.user.userId);
  }

  @Get('plan/:planId')
  async getByPlan(@Param('planId') planId: string, @Request() req: any) {
    return this.uploadService.getUploadsByPlan(planId, req.user.userId);
  }

  /**
   * Sert le fichier d'un document (stockage objet ou fichier local) après
   * vérification des droits du projet.
   */
  @Get('raw-item/:rawItemId/file')
  async serveDocument(@Param('rawItemId') rawItemId: string, @Request() req: any, @Res() res: Response) {
    return this.uploadService.serveDocument(rawItemId, req.user.userId, res);
  }

  /**
   * URL temporaire d'un document (MinIO) ou route authentifiée (local).
   * Les droits sont vérifiés avant toute génération d'URL.
   */
  @Get('raw-item/:rawItemId/url')
  async getDocumentUrl(@Param('rawItemId') rawItemId: string, @Request() req: any) {
    return this.uploadService.getDocumentUrl(rawItemId, req.user.userId);
  }

  /**
   * Rapport de contrôle en lecture seule des références de stockage d'un
   * projet. Aucun chemin interne ni clé de stockage n'est renvoyé.
   */
  @Get('projects/:projectId/storage-audit')
  async auditProjectStorage(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    return this.storageAudit.auditProject(projectId, req.user.userId);
  }

  /**
   * Sert un fichier (avatar ou PDF) après authentification.
   * Déclaré après les routes spécifiques. Remplace l'ancien montage statique
   * public de `uploads/` (`main.ts`).
   */
  @Get('*')
  async serveFile(@Request() req: any, @Res() res: Response) {
    return this.uploadService.serveFile(req.params[0], req.user.userId, res);
  }

  @Delete('raw-item/:rawItemId')
  async deleteUpload(
    @Param('rawItemId') rawItemId: string,
    @Request() req: any,
  ) {
    return this.uploadService.deleteUpload(rawItemId, req.user.userId);
  }
}
