import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { InsightEngineController } from './insight-engine.controller';
import { InsightGeneratorService } from './insight-generator.service';
import { TrendDetectionService } from './trend-detection.service';
import { WeakSignalService } from './weak-signal.service';
import { AnomalyDetectionService } from './anomaly-detection.service';
import { HypothesisInsightService } from './hypothesis-insight.service';
import { StrategicInsightService } from './strategic-insight.service';
import { CrossDocumentService } from './cross-document.service';
import { WatchQuestionService } from './watch-question.service';
import { AiEnrichmentModule } from '../ai-enrichment/ai-enrichment.module';
import { PrismaService } from '../prisma/prisma.service';
import { AlertesModule } from '../alertes/alertes.module';
import { SourceRegistryModule } from '../source-registry/source-registry.module';
import { SignalProvenanceService } from './signal-provenance.service';
import { AnalysisMetricsService } from './analysis-metrics.service';
import { QualificationModule } from '../qualification/qualification.module';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
    AiEnrichmentModule,
    AlertesModule,
    SourceRegistryModule,
    QualificationModule,
  ],
  controllers: [InsightEngineController],
  providers: [
    PrismaService,
    InsightGeneratorService,
    TrendDetectionService,
    WeakSignalService,
    AnomalyDetectionService,
    HypothesisInsightService,
    StrategicInsightService,
    CrossDocumentService,
    WatchQuestionService,
    SignalProvenanceService,
    AnalysisMetricsService,
  ],
  exports: [
    InsightGeneratorService,
    TrendDetectionService,
    WeakSignalService,
    StrategicInsightService,
    CrossDocumentService,
    WatchQuestionService,
  ],
})
export class InsightEngineModule {}
