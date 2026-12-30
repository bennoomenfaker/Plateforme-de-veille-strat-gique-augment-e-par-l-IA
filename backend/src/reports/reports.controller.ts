import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
  Request,
} from '@nestjs/common';
import { Response } from 'express';
import { StrategicReportStatus } from '../../generated/prisma';
import { ReportAiService } from './report-ai.service';
import { ReportsService } from './reports.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(
    private readonly reportAi: ReportAiService,
    private readonly reportsService: ReportsService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Get('project/:projectId/html')
  async getReportHtml(
    @Param('projectId') projectId: string,
    @Query('axisId') axisId: string | undefined,
    @Request() req: any,
    @Res() res: Response,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    const html = await this.reportsService.generateProjectReport(projectId, {
      axisId,
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  }

  @Get('project/:projectId/decision-brief')
  async getDecisionBrief(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.reportsService.buildDecisionBrief(projectId);
  }

  @Get('project/:projectId/download')
  async downloadReport(
    @Param('projectId') projectId: string,
    @Query('axisId') axisId: string | undefined,
    @Request() req: any,
    @Res() res: Response,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    const project = await this.reportsService.getProjectName(projectId);
    const html = await this.reportsService.generateProjectReport(projectId, {
      axisId,
    });
    const safeName = (project?.nom || 'projet')
      .replace(/[^a-zA-Z0-9-_]/g, '-')
      .slice(0, 60);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="rapport-veille-${safeName}.html"`,
    );
    res.send(html);
  }

  @Get('project/:projectId/pdf')
  async downloadPdf(
    @Param('projectId') projectId: string,
    @Query('axisId') axisId: string | undefined,
    @Request() req: any,
    @Res() res: Response,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    const project = await this.reportsService.getProjectName(projectId);
    const pdf = await this.reportsService.generateProjectReportPdf(projectId, {
      axisId,
    });
    const safeName = (project?.nom || 'projet')
      .replace(/[^a-zA-Z0-9-_]/g, '-')
      .slice(0, 60);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="rapport-veille-${safeName}.pdf"`,
    );
    res.send(pdf);
  }

  @Post('project/:projectId/snapshots')
  async createSnapshot(
    @Param('projectId') projectId: string,
    @Body() body: { title?: string; report_type?: string; axis_id?: string },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.reportsService.createSnapshot(
      projectId,
      req.user.userId,
      body ?? {},
    );
  }

  @Post('project/:projectId/ai-snapshot')
  async createAiSnapshot(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.reportAi.createAiSnapshot(projectId, req.user.userId);
  }

  @Get('project/:projectId/snapshots')
  async listSnapshots(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.reportsService.listSnapshots(projectId);
  }

  @Get('project/:projectId/snapshots/:reportId/html')
  async getSnapshotHtml(
    @Param('projectId') projectId: string,
    @Param('reportId') reportId: string,
    @Request() req: any,
    @Res() res: Response,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    const snap = await this.reportsService.getSnapshotHtml(projectId, reportId);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(snap.html_content);
  }

  @Patch('project/:projectId/snapshots/:reportId/status')
  async validateSnapshot(
    @Param('projectId') projectId: string,
    @Param('reportId') reportId: string,
    @Body() body: { status: StrategicReportStatus },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.reportsService.validateSnapshot(
      projectId,
      reportId,
      req.user.userId,
      body?.status ?? 'VALIDATED',
    );
  }
}
