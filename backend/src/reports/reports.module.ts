import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { PrismaService } from '../prisma/prisma.service';
import { AiEnrichmentModule } from '../ai-enrichment/ai-enrichment.module';
import { ReportAiService } from './report-ai.service';
import { InsightEngineModule } from '../insight-engine/insight-engine.module';
import { NoiseModule } from '../noise/noise.module';

@Module({
  imports: [InsightEngineModule, AiEnrichmentModule, NoiseModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportAiService, PrismaService],
  exports: [ReportsService],
})
export class ReportsModule {}
