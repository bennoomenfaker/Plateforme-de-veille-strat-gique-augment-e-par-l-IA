import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { DecisionAiService } from './decision-ai.service';
import { DecisionService } from './decision.service';
import { PipelineStatusService } from './pipeline-status.service';

@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class DecisionController {
  constructor(
    private readonly ai: DecisionAiService,
    private readonly decision: DecisionService,
    private readonly orgAccess: OrgAccessService,
    private readonly pipeline: PipelineStatusService,
  ) {}

  @Get('pipeline-status')
  async getPipelineStatus(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.pipeline.getStatus(projectId);
  }

  @Post('ai/risk-from-signal/:id')
  async riskFromSignalFromAi(@Param('projectId') projectId: string, @Param('id') id: string, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.ai.riskFromSignal(projectId, req.user.userId, id);
  }

  @Post('ai/recommendations-from-risk/:id')
  async recommendationsFromRiskFromAi(@Param('projectId') projectId: string, @Param('id') id: string, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.ai.recommendationsFromRisk(projectId, req.user.userId, id);
  }

  @Post('ai/action-plan-from-recommendation/:id')
  async actionPlanFromRecommendationFromAi(@Param('projectId') projectId: string, @Param('id') id: string, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.ai.actionPlanFromRecommendation(projectId, req.user.userId, id);
  }

  @Get('validation/history')
  async getValidationHistory(
    @Param('projectId') projectId: string,
    @Query('limit') limit: string | undefined,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    const parsedLimit = limit === undefined ? 100 : Number(limit);
    return this.decision.getValidationHistory(
      projectId,
      Number.isInteger(parsedLimit) ? parsedLimit : 100,
    );
  }

  // ── Risques & Matrice 5×5 ─────────────────────────────────────────────────

  @Get('risks/matrix')
  async getMatrix(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.decision.getRiskMatrix(projectId);
  }

  @Patch('risks/thresholds')
  async updateThresholds(
    @Param('projectId') projectId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.updateRiskThresholds(projectId, body ?? {});
  }

  @Post('risks/criticality-preview')
  async previewCriticality(
    @Param('projectId') projectId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.decision.previewCriticality(projectId, body ?? {});
  }

  @Get('risks')
  async listRisks(
    @Param('projectId') projectId: string,
    @Query('level') level: string | undefined,
    @Query('validation_status') validation_status: string | undefined,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.decision.listRisks(projectId, { level, validation_status });
  }

  @Post('risks')
  async createRisk(
    @Param('projectId') projectId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.createRisk(projectId, req.user.userId, body ?? {});
  }

  @Get('risks/:riskId')
  async getRisk(
    @Param('projectId') projectId: string,
    @Param('riskId') riskId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.decision.getRiskDetail(projectId, riskId);
  }

  @Patch('risks/:riskId')
  async updateRisk(
    @Param('projectId') projectId: string,
    @Param('riskId') riskId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.updateRisk(
      projectId,
      riskId,
      req.user.userId,
      body ?? {},
    );
  }

  @Patch('risks/:riskId/validation')
  async validateRisk(
    @Param('projectId') projectId: string,
    @Param('riskId') riskId: string,
    @Body() body: { status: string; comment?: string },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.validateRisk(
      projectId,
      riskId,
      req.user.userId,
      body?.status,
      body?.comment,
    );
  }

  @Delete('risks/:riskId')
  async deleteRisk(
    @Param('projectId') projectId: string,
    @Param('riskId') riskId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.deleteRisk(projectId, riskId);
  }

  // ── Recommandations ───────────────────────────────────────────────────────

  @Get('recommendations')
  async listRecommendations(
    @Param('projectId') projectId: string,
    @Query('status') status: string | undefined,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.decision.listRecommendations(projectId, status);
  }

  @Post('recommendations')
  async createRecommendation(
    @Param('projectId') projectId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.createRecommendation(
      projectId,
      req.user.userId,
      body ?? {},
    );
  }

  @Patch('recommendations/:recId/status')
  async updateRecommendationStatus(
    @Param('projectId') projectId: string,
    @Param('recId') recId: string,
    @Body() body: { status: string; comment?: string },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.updateRecommendationStatus(
      projectId,
      recId,
      req.user.userId,
      body?.status,
      body?.comment,
    );
  }

  @Delete('recommendations/:recId')
  async deleteRecommendation(
    @Param('projectId') projectId: string,
    @Param('recId') recId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.deleteRecommendation(projectId, recId);
  }

  // ── Plans d'action ────────────────────────────────────────────────────────

  @Get('action-plans')
  async listActionPlans(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.decision.listActionPlans(projectId);
  }

  @Post('action-plans')
  async createActionPlan(
    @Param('projectId') projectId: string,
    @Body() body: { title: string; description?: string },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.createActionPlan(
      projectId,
      req.user.userId,
      body ?? { title: '' },
    );
  }

  @Post('action-plans/:planId/items')
  async addActionItem(
    @Param('projectId') projectId: string,
    @Param('planId') planId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.addActionItem(projectId, planId, body ?? {});
  }

  @Patch('action-items/:itemId')
  async updateActionItem(
    @Param('projectId') projectId: string,
    @Param('itemId') itemId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.updateActionItem(projectId, itemId, body ?? {});
  }

  @Delete('action-items/:itemId')
  async deleteActionItem(
    @Param('projectId') projectId: string,
    @Param('itemId') itemId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.decision.deleteActionItem(projectId, itemId);
  }
}
