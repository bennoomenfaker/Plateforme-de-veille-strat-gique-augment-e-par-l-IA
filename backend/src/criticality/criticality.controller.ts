import { Body, Controller, Get, Header, Param, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { CriticalityInput, CriticalityService, OverviewQuery } from './criticality.service';

@Controller('projects/:projectId/criticality')
@UseGuards(JwtAuthGuard)
export class CriticalityController {
  constructor(
    private readonly service: CriticalityService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Get()
  async overview(@Param('projectId') projectId: string, @Query() query: OverviewQuery, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.service.overview(projectId, query);
  }

  @Get('badges')
  async badges(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.service.badges(projectId);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@Param('projectId') projectId: string, @Query() query: OverviewQuery, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.service.exportCsv(projectId, query);
  }

  @Get(':itemId/history')
  async history(@Param('projectId') projectId: string, @Param('itemId') itemId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.service.history(projectId, itemId);
  }

  @Put('thresholds')
  async thresholds(@Param('projectId') projectId: string, @Body() body: unknown, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.service.setThresholds(projectId, body);
  }

  @Post('review')
  async review(
    @Param('projectId') projectId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.service.review(
      projectId,
      body?.ids,
      body?.status,
      req.user.userId,
    );
  }

  @Post(':itemId/propose')
  async propose(
    @Param('projectId') projectId: string,
    @Param('itemId') itemId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.service.propose(projectId, itemId, req.user.userId);
  }

  @Post(':itemId')
  async save(
    @Param('projectId') projectId: string,
    @Param('itemId') itemId: string,
    @Body() body: CriticalityInput,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.service.save(projectId, itemId, req.user.userId, body ?? {});
  }
}
