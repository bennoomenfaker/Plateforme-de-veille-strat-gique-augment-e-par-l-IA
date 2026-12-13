import { Module } from '@nestjs/common';
import { ProcessingService } from './processing.service';
import { ProcessingController } from './processing.controller';
import { PrismaService } from '../prisma/prisma.service';
import { QualificationModule } from '../qualification/qualification.module';

/**
 * Traitement des `RawItem` → `ProcessedItem`.
 *
 * T-5.11 : importe `QualificationModule` pour déclencher la qualification
 * automatique juste après la persistance d'un `ProcessedItem` (voir
 * `ProcessingService.processOneItem`). Aucune dépendance circulaire :
 * `QualificationModule` ne dépend pas du traitement.
 */
@Module({
  imports: [QualificationModule],
  providers: [ProcessingService, PrismaService],
  controllers: [ProcessingController],
  exports: [ProcessingService],
})
export class ProcessingModule {}
