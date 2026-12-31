import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectConfigurationController } from './configuration/project-configuration.controller';
import { ProjectConfigurationService } from './configuration/project-configuration.service';
import { CraapController } from './craap/craap.controller';
import { CraapPipelineBridgeService } from './craap/craap-pipeline-bridge.service';
import { CraapService } from './craap/craap.service';
import { CraapSignalsService } from './craap/craap.signals.service';
import { LlmProviderService } from '../ai-enrichment/llm-provider.service';
import { CraapLlmService } from './craap/craap-llm.service';
import { QualificationController } from './qualification.controller';
import { QualificationAiService } from './qualification-ai.service';
import { QualificationExplainabilityService } from './qualification-explainability.service';
import { QualificationReviewService } from './qualification-review.service';
import { QualificationService } from './qualification.service';
import { EvidenceTaggingBridgeService } from './tagging/evidence-tagging-bridge.service';
import { TaggingController } from './tagging/tagging.controller';
import { TaggingService } from './tagging/tagging.service';
import { ClassificationController } from './classification/classification.controller';
import { ClassificationService } from './classification/classification.service';
import { CraapReliabilityController } from './craap/craap-reliability.controller';
import { CraapReliabilityService } from './craap/craap-reliability.service';

/**
 * Module de qualification.
 *
 * T-5.6 : moteur + persistance append-only.
 * T-5.7 : API de consultation, qualification unitaire et re-qualification bornée.
 * T-5.10 : étiquetage multi-dimensions + offsets de preuve (TaggingService).
 * T-5.13 : configuration éditable des mots-clés et concurrents.
 * Le branchement dans le pipeline reste T-5.11 (étape distincte).
 */
@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
  ],
  controllers: [
    QualificationController,
    TaggingController,
    ProjectConfigurationController,
    CraapController,
    ClassificationController,
    CraapReliabilityController,
  ],
  providers: [
    QualificationAiService,
    QualificationService,
    QualificationReviewService,
    QualificationExplainabilityService,
    TaggingService,
    ProjectConfigurationService,
    CraapService,
    CraapSignalsService,
    CraapPipelineBridgeService,
    CraapLlmService,
    CraapReliabilityService,
    LlmProviderService,
    EvidenceTaggingBridgeService,
    ClassificationService,
    PrismaService,
  ],
  exports: [
    QualificationService,
    QualificationReviewService,
    QualificationExplainabilityService,
    TaggingService,
    ProjectConfigurationService,
    CraapService,
    CraapSignalsService,
    CraapPipelineBridgeService,
    EvidenceTaggingBridgeService,
    ClassificationService,
  ],
})
export class QualificationModule {}
