import { Controller, Get, Param, Query, UseGuards, Request } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { EvidenceService } from './evidence.service';
import { OrgAccessService } from '../common/org-access.service';

@Controller('projects/:projectId/evidence')
@UseGuards(JwtAuthGuard)
export class EvidenceController {
  constructor(
    private readonly evidence: EvidenceService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Get()
  async list(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('hypothesis_id') hypothesisId?: string,
    @Query('reliability_grade') reliabilityGrade?: string,
    @Query('polarity') polarity?: string,
    @Query('verified') verified?: string,
    @Query('min_relevance') minRelevance?: string,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.evidence.list(projectId, {
      page: page ? parseInt(page, 10) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
      hypothesis_id: hypothesisId,
      reliability_grade: reliabilityGrade,
      polarity,
      verified,
      min_relevance:
        minRelevance != null ? parseFloat(minRelevance) : undefined,
    });
  }

  @Get('summary')
  async summary(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.evidence.summary(projectId);
  }
}
