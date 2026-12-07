import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { QualificationService } from './qualification.service';

/**
 * Module de qualification P3.3.
 *
 * Aucun controller : P3.4 ajoutera l'API/UI. Le module est enregistré pour que
 * les futurs appelants (collecte, CLI, controller) puissent injecter le service
 * sans modifier l'architecture.
 */
@Module({
  providers: [QualificationService, PrismaService],
  exports: [QualificationService],
})
export class QualificationModule {}
