import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Query,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import { AiEnrichmentService } from './ai-enrichment.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { EnrichProjectDto } from './dto/enrich-project.dto';
import { OrgAccessService } from '../common/org-access.service';

@Controller()
@UseGuards(JwtAuthGuard)
export class AiEnrichmentController {
  constructor(
    private readonly aiService: AiEnrichmentService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Post('projects/:projectId/enrich')
  async enrichProject(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('force') force?: string,
    @Query('hypothesis_id') hypothesisIdQuery?: string,
    @Body() body?: EnrichProjectDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const hypothesisId = body?.hypothesis_id || hypothesisIdQuery;
    return this.aiService.enrichProject(
      projectId,
      force === 'true',
      hypothesisId,
    );
  }

  @Post('projects/:projectId/enrich/retry-failed')
  async retryFailed(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('force') _force?: string,
    @Query('hypothesis_id') hypothesisIdQuery?: string,
    @Query('limit') limit?: string,
    @Body() body?: EnrichProjectDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const hypothesisId = body?.hypothesis_id || hypothesisIdQuery;
    const parsedLimit = limit ? parseInt(limit, 10) : undefined;
    return this.aiService.retryFailed(
      projectId,
      hypothesisId,
      Number.isFinite(parsedLimit) && parsedLimit! > 0 ? parsedLimit : undefined,
    );
  }

  @Get('projects/:projectId/enrichment-attempts')
  async getAttempts(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.aiService.getAttemptSummary(projectId);
  }

  @Post('collection-plans/:planId/enrich')
  async enrichPlan(
    @Param('planId') planId: string,
    @Request() req: any,
  ) {
    const projectId = await this.aiService.getPlanProjectId(planId);
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.aiService.enrichPlan(planId);
  }

  @Get('projects/:projectId/enriched-items')
  async getEnrichedItems(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('hypothesis_id') hypothesisId?: string,
    @Query('impact') impact?: string,
    @Query('min_score') minScore?: string,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.aiService.getEnrichedItems(
      projectId,
      parseInt(page),
      parseInt(limit),
      {
        hypothesis_id: hypothesisId,
        impact,
        min_score: minScore != null ? parseFloat(minScore) : undefined,
      },
    );
  }

  @Get('projects/:projectId/enrichment-jobs')
  async getEnrichmentJobs(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('limit') limit = '10',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.aiService.getEnrichmentJobs(projectId, parseInt(limit, 10));
  }

  @Get('enrichment-jobs/:jobId')
  async getJobStatus(
    @Param('jobId') jobId: string,
    @Request() req: any,
  ) {
    const projectId = await this.aiService.getJobProjectId(jobId);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.aiService.getJobById(jobId);
  }

  @Patch('enrichment-jobs/:jobId/cancel')
  async cancelJob(@Param('jobId') jobId: string, @Request() req: any) {
    const projectId = await this.aiService.getJobProjectId(jobId);
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.aiService.cancelJob(jobId);
  }

  @Get('projects/:projectId/enrichment-stats')
  async getStats(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.aiService.getEnrichmentStats(projectId);
  }

  @Get('projects/:projectId/hypothesis-evaluations')
  async getHypothesisEvals(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.aiService.getHypothesisEvaluations(projectId);
  }

  @Get('projects/:projectId/hypothesis-evaluations/:hypothesisId/detail')
  async getHypothesisEvalDetail(
    @Param('projectId') projectId: string,
    @Param('hypothesisId') hypothesisId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.aiService.getHypothesisEvaluationDetail(projectId, hypothesisId);
  }
}
