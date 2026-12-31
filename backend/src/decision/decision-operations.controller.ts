import { Body, Controller, Get, Param, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { DecisionOperationsService } from './decision-operations.service';

@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class DecisionOperationsController {
  constructor(private readonly operations: DecisionOperationsService, private readonly access: OrgAccessService) {}

  @Get('recommendations/:recommendationId/decision-tree')
  async getTree(@Param('projectId') projectId: string, @Param('recommendationId') recommendationId: string, @Request() req: any) {
    await this.access.assertProjectRead(projectId, req.user.userId);
    return this.operations.getDecisionTree(projectId, recommendationId);
  }

  @Put('recommendations/:recommendationId/decision-tree')
  async saveTree(@Param('projectId') projectId: string, @Param('recommendationId') recommendationId: string, @Body() body: any, @Request() req: any) {
    await this.access.assertProjectWrite(projectId, req.user.userId);
    return this.operations.saveDecisionTree(projectId, recommendationId, req.user.userId, body?.options ?? []);
  }

  @Get('action-plans/:planId/pre-mortem')
  async getPreMortem(@Param('projectId') projectId: string, @Param('planId') planId: string, @Request() req: any) {
    await this.access.assertProjectRead(projectId, req.user.userId);
    return this.operations.getPreMortem(projectId, planId);
  }

  @Get('action-plans/:planId/pre-mortem/check')
  async checkPreMortem(@Param('projectId') projectId: string, @Param('planId') planId: string, @Request() req: any) {
    await this.access.assertProjectRead(projectId, req.user.userId);
    return this.operations.checkPreMortem(projectId, planId);
  }

  @Put('action-plans/:planId/pre-mortem/generate')
  async generate(@Param('projectId') projectId: string, @Param('planId') planId: string, @Request() req: any) {
    await this.access.assertProjectWrite(projectId, req.user.userId);
    return this.operations.generateFailureModes(projectId, planId);
  }

  @Put('action-plans/:planId/pre-mortem')
  async savePreMortem(@Param('projectId') projectId: string, @Param('planId') planId: string, @Body() body: any, @Request() req: any) {
    await this.access.assertProjectWrite(projectId, req.user.userId);
    return this.operations.savePreMortem(projectId, planId, req.user.userId, body);
  }
}
