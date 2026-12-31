import { Module } from '@nestjs/common';
import { LlmProviderService } from '../ai-enrichment/llm-provider.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaService } from '../prisma/prisma.service';
import { CriticalityController } from './criticality.controller';
import { CriticalityService } from './criticality.service';

@Module({
  imports: [NotificationsModule],
  controllers: [CriticalityController],
  providers: [CriticalityService, LlmProviderService, PrismaService],
})
export class CriticalityModule {}
