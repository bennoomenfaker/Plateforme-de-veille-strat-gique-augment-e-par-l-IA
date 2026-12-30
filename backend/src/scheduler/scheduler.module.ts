// backend/src/scheduler/scheduler.module.ts
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { SchedulerService } from './scheduler.service';
import { PrismaService } from '../prisma/prisma.service';
import { CollectionEngineModule } from '../collection-engine/collection-engine.module';
import { ProcessingModule } from '../processing/processing.module';
import { AiEnrichmentModule } from '../ai-enrichment/ai-enrichment.module';
import { PipelineOrchestrationController } from './pipeline-orchestration.controller';
import { PipelineOrchestrationService } from './pipeline-orchestration.service';
import { InsightEngineModule } from '../insight-engine/insight-engine.module';
import { AlertesModule } from '../alertes/alertes.module';

@Module({
  imports: [ScheduleModule.forRoot(), CollectionEngineModule, ProcessingModule, AiEnrichmentModule, InsightEngineModule, AlertesModule],
  controllers: [PipelineOrchestrationController],
  providers: [SchedulerService, PipelineOrchestrationService, PrismaService],
})
export class SchedulerModule {}
