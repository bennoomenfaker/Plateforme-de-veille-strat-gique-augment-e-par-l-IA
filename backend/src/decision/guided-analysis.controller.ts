import { Body, Controller, Get, Param, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { GuidedAnalysisService } from './guided-analysis.service';
import { BayesianUpdateService } from './bayesian-update.service';

@Controller('projects/:projectId/guided-analysis')
@UseGuards(JwtAuthGuard)
export class GuidedAnalysisController {
  constructor(
    private readonly service: GuidedAnalysisService,
    private readonly orgAccess: OrgAccessService,
    private readonly bayesian: BayesianUpdateService,
  ) {}

  @Get()
  async overview(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.service.overview(projectId);
  }

  @Post('hypotheses/:hypothesisId')
  async analyze(
    @Param('projectId') projectId: string,
    @Param('hypothesisId') hypothesisId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.service.analyze(projectId, hypothesisId);
  }

  @Post('hypotheses/:hypothesisId/bayesian-update')
  async updateBayesian(@Param('projectId') projectId: string, @Param('hypothesisId') hypothesisId: string, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.bayesian.update(projectId, hypothesisId);
  }

  @Get('hypotheses/:hypothesisId/bayesian-history')
  async bayesianHistory(@Param('projectId') projectId: string, @Param('hypothesisId') hypothesisId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.bayesian.getHistory(projectId, hypothesisId);
  }

  @Post('proposals/:insightId')
  async decide(
    @Param('projectId') projectId: string,
    @Param('insightId') insightId: string,
    @Body() body: { accept?: boolean },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.service.decide(projectId, insightId, req.user.userId, body?.accept === true);
  }
}
