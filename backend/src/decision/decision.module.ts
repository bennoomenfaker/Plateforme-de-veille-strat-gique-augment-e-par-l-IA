import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AiEnrichmentModule } from '../ai-enrichment/ai-enrichment.module';
import { DecisionAiService } from './decision-ai.service';
import { DecisionController } from './decision.controller';
import { DecisionService } from './decision.service';
import { PipelineStatusService } from './pipeline-status.service';

@Module({
  imports: [AiEnrichmentModule],
  controllers: [DecisionController],
  providers: [PrismaService, DecisionService, PipelineStatusService, DecisionAiService],
  exports: [DecisionService],
})
export class DecisionModule {}
