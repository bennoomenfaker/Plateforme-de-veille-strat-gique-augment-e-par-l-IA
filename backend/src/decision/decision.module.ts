import { GuidedAnalysisController } from './guided-analysis.controller';
import { GuidedAnalysisService } from './guided-analysis.service';
import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AiEnrichmentModule } from '../ai-enrichment/ai-enrichment.module';
import { DecisionAiService } from './decision-ai.service';
import { DecisionController } from './decision.controller';
import { DecisionService } from './decision.service';
import { PipelineStatusService } from './pipeline-status.service';
import { StrategicMethodsController } from './strategic-methods.controller';
import { StrategicMethodsService } from './strategic-methods.service';
import { BayesianUpdateService } from './bayesian-update.service';
import { DecisionOperationsController } from './decision-operations.controller';
import { DecisionOperationsService } from './decision-operations.service';
import { StrategicClassificationService } from './strategic-classification.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AiEnrichmentModule, NotificationsModule],
  controllers: [DecisionController, GuidedAnalysisController, StrategicMethodsController, DecisionOperationsController],
  providers: [PrismaService, DecisionService, PipelineStatusService, DecisionAiService, GuidedAnalysisService, StrategicMethodsService, BayesianUpdateService, DecisionOperationsService, StrategicClassificationService],
  exports: [DecisionService],
})
export class DecisionModule {}
