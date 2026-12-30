import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DecisionController } from './decision.controller';
import { DecisionService } from './decision.service';
import { PipelineStatusService } from './pipeline-status.service';

@Module({
  controllers: [DecisionController],
  providers: [PrismaService, DecisionService, PipelineStatusService],
  exports: [DecisionService],
})
export class DecisionModule {}
