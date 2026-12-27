import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { AiEnrichmentController } from './ai-enrichment.controller';
import { AiEnrichmentService } from './ai-enrichment.service';
import { LlmProviderService } from './llm-provider.service';
import { ProjectContextService } from './project-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { QualificationModule } from '../qualification/qualification.module';
import { SourceRegistryModule } from '../source-registry/source-registry.module';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
    SourceRegistryModule,
    QualificationModule,
  ],
  controllers: [AiEnrichmentController],
  providers: [
    AiEnrichmentService,
    LlmProviderService,
    ProjectContextService,
    PrismaService,
  ],
  exports: [AiEnrichmentService, ProjectContextService, LlmProviderService],
})
export class AiEnrichmentModule {}
