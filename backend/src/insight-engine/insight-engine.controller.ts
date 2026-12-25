import {
  Body,
  Controller,
  Get,
  Post,
  Param,
  Patch,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { InsightGeneratorService } from './insight-generator.service';
import { StrategicInsightService } from './strategic-insight.service';
import { TrendDetectionService } from './trend-detection.service';
import { WeakSignalService } from './weak-signal.service';
import { AnomalyDetectionService } from './anomaly-detection.service';
import { OrgAccessService } from '../common/org-access.service';

@Controller('insight-engine')
@UseGuards(JwtAuthGuard)
export class InsightEngineController {
  constructor(
    private readonly insightGenerator: InsightGeneratorService,
    private readonly strategicInsight: StrategicInsightService,
    private readonly trendDetection: TrendDetectionService,
    private readonly weakSignal: WeakSignalService,
    private readonly anomalyDetection: AnomalyDetectionService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Post('generate/:projectId')
  async generate(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const count = await this.insightGenerator.generateAll(projectId);
    return { generated: count, message: `${count} insight(s) généré(s)` };
  }

  @Get('insights/:projectId')
  async getInsights(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('type') type?: string,
    @Query('limit') limit = '50',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.insightGenerator.getInsights(projectId, type, parseInt(limit));
  }

  @Get('insights/:projectId/stats')
  async getStats(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.insightGenerator.getStats(projectId);
  }

  @Patch('insights/:id/read')
  async markRead(@Param('id') id: string, @Request() req: any) {
    const projectId = await this.insightGenerator.getInsightProjectId(id);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.insightGenerator.markRead(id);
  }

  @Patch('insights/:id/dismiss')
  async dismiss(@Param('id') id: string, @Request() req: any) {
    const projectId = await this.insightGenerator.getInsightProjectId(id);
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.insightGenerator.dismissInsight(id);
  }

  /** Persiste les insights stratégiques (4 catégories) depuis les enrichissements validés. */
  @Post('strategic/generate/:projectId')
  async generateStrategic(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    return this.strategicInsight.generateForProject(projectId, req.user.userId);
  }

  /** Liste paginée des insights stratégiques persistés, filtrable par catégorie/statut. */
  @Get('strategic/:projectId')
  async getStrategicInsights(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('category') category?: string,
    @Query('status') status?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.strategicInsight.listStrategic(projectId, req.user.userId, {
      category,
      status,
      page: parseInt(page, 10),
      limit: parseInt(limit, 10),
    });
  }

  /** Synthèse chiffrée des insights stratégiques par catégorie et statut. */
  @Get('strategic/:projectId/summary')
  async getStrategicSummary(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    return this.strategicInsight.getStrategicSummary(projectId, req.user.userId);
  }

  /** Détail d'un insight stratégique avec ses preuves et évaluations d'hypothèses. */
  @Get('strategic/:projectId/:insightId')
  async getStrategicInsight(
    @Param('projectId') projectId: string,
    @Param('insightId') insightId: string,
    @Request() req: any,
  ) {
    return this.strategicInsight.getStrategicDetail(
      projectId,
      insightId,
      req.user.userId,
    );
  }

  /** Valide ou rejette un insight stratégique (PROPOSED / VALIDATED / REJECTED). */
  @Patch('strategic/:projectId/:insightId/status')
  async updateStrategicStatus(
    @Param('projectId') projectId: string,
    @Param('insightId') insightId: string,
    @Body() body: { status: string },
    @Request() req: any,
  ) {
    return this.strategicInsight.updateStrategicStatus(
      projectId,
      insightId,
      body?.status,
      req.user.userId,
    );
  }

  @Post('trends/detect/:projectId')
  async detectTrends(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.trendDetection.detectTrends(projectId);
  }

  @Get('trends/:projectId')
  async getTrends(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('days') days = '90',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.trendDetection.getTrendHistory(projectId, parseInt(days));
  }

  @Post('weak-signals/detect/:projectId')
  async detectWeakSignals(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.weakSignal.detectWeakSignals(projectId);
  }

  @Get('weak-signals/:projectId')
  async getWeakSignals(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.weakSignal.getStoredSignals(projectId);
  }

  @Post('anomalies/detect/:projectId')
  async detectAnomalies(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.anomalyDetection.detectAnomalies(projectId);
  }
}
