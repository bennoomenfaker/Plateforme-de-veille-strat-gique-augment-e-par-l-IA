import {
  Body,
  BadRequestException,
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
import { AnalysisMetricsService } from './analysis-metrics.service';
import { SignalProvenanceService } from './signal-provenance.service';
import { AnomalyDetectionService } from './anomaly-detection.service';
import { CrossDocumentService } from './cross-document.service';
import { WatchQuestionService } from './watch-question.service';
import { OrgAccessService } from '../common/org-access.service';
import { AlertesService } from '../alertes/alertes.service';

@Controller('insight-engine')
@UseGuards(JwtAuthGuard)
export class InsightEngineController {
  constructor(
    private readonly insightGenerator: InsightGeneratorService,
    private readonly strategicInsight: StrategicInsightService,
    private readonly trendDetection: TrendDetectionService,
    private readonly weakSignal: WeakSignalService,
    private readonly anomalyDetection: AnomalyDetectionService,
    private readonly crossDocument: CrossDocumentService,
    private readonly watchQuestion: WatchQuestionService,
    private readonly orgAccess: OrgAccessService,
    private readonly alertes: AlertesService,
    private readonly provenance: SignalProvenanceService,
    private readonly metrics: AnalysisMetricsService,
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

  /** Compteurs réels des insights stratégiques par catégorie et statut. */
  @Get('strategic/:projectId/stats')
  async getStrategicStats(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    return this.strategicInsight.getStrategicStats(projectId, req.user.userId);
  }

  /**
   * Alias rétrocompatible du bundle Antigravity (`/summary`) :
   * même synthèse que `/stats`, pour les clients existants.
   */
  @Get('strategic/:projectId/summary')
  async getStrategicSummary(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    return this.strategicInsight.getStrategicStats(projectId, req.user.userId);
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

  /** Lot 6 : cadres méthodologiques PESTEL/Porter/SWOT/… (lecture seule). */
  @Get('methods/:projectId/frameworks')
  async getMethodFrameworks(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    return this.strategicInsight.getMethodFrameworks(projectId, req.user.userId);
  }

  /** Validation humaine d'un insight stratégique (PROPOSED / VALIDATED / REJECTED). */
  @Patch('strategic/:projectId/:insightId/status')
  async updateStrategicStatus(
    @Param('projectId') projectId: string,
    @Param('insightId') insightId: string,
    @Body() body: { status?: string; note?: string },
    @Request() req: any,
  ) {
    return this.strategicInsight.updateStatus(
      projectId,
      insightId,
      req.user.userId,
      body?.status ?? '',
      body?.note,
    );
  }

  /** Analyse stratégique multidocumentaire : convergences, contradictions, signaux, lacunes. */
  @Get('cross-document/:projectId')
  async getCrossDocumentAnalysis(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.crossDocument.analyzeProject(projectId);
  }

  /** Lot 7 : graphe déterministe des preuves (documents, sources, hypothèses). */
  @Get('evidence-graph/:projectId')
  async getEvidenceGraph(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('limit') limit?: string,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.crossDocument.getEvidenceGraph(
      projectId,
      limit ? parseInt(limit, 10) : undefined,
    );
  }

  /** Réponse sourcée et déterministe à une question de veille stratégique. */
  @Post('questions/:projectId/answer')
  async answerWatchQuestion(
    @Param('projectId') projectId: string,
    @Body()
    body: {
      question: string;
      hypothesis_id?: string;
      collection_plan_id?: string;
      use_llm?: boolean;
    },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.watchQuestion.answerQuestion(
      projectId,
      req.user.userId,
      body ?? { question: '' },
    );
  }

  /** Historique des réponses aux questions de veille du projet. */
  @Get('questions/:projectId')
  async listWatchQuestions(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('limit') limit = '30',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.watchQuestion.listAnswers(projectId, parseInt(limit, 10) || 30);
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

  @Get('trends/:projectId/statistics')
  async getTrendStatistics(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('entityName') entityName?: string,
    @Query('entityType') entityType?: string,
    @Query('days') days = '180',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    if (!entityName?.trim()) throw new BadRequestException('entityName is required.');
    if (entityType && entityType !== 'TOPIC' && entityType !== 'ENTITY') {
      throw new BadRequestException('entityType must be TOPIC or ENTITY.');
    }
    return this.trendDetection.getStatisticalAnalysis(
      projectId,
      entityName.trim(),
      parseInt(days, 10),
      entityType as 'TOPIC' | 'ENTITY' | undefined,
    );
  }

  @Post('weak-signals/detect/:projectId')
  async detectWeakSignals(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const signals = await this.weakSignal.detectWeakSignals(projectId);
    // La détection persistée alimente ensuite le centre d'alertes existant.
    // L'évaluateur applique ses seuils multi-sources et ses clés de déduplication;
    // les scores de signal faible restent distincts de QCV et de P×I.
    await this.alertes.evaluateStrategicAlerts(projectId, req.user.userId);
    return signals;
  }

  /** Revue humaine d'un signal faible (Mission 1 Lot 5). Écriture protégée :
   * un Lecteur ne peut pas valider, rejeter ni mettre en surveillance. */
  @Patch('weak-signals/:projectId/:signalId/review')
  async updateWeakSignalReview(
    @Param('projectId') projectId: string,
    @Param('signalId') signalId: string,
    @Body() body: { status?: string; note?: string },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    // Photographie de la confiance au moment de la décision (best effort).
    const snapshot = await this.provenance
      .getProvenance(projectId, signalId, req.user.userId)
      .then((p) => ({ confidence: p.confidence.level }))
      .catch(() => null);
    return this.weakSignal.updateReviewStatus(
      projectId,
      signalId,
      body?.status ?? '',
      body?.note,
      req.user.userId,
      snapshot,
    );
  }

  /** Remonte d'un signal à ses documents, preuves, sources et CRAAP. */
  @Get('weak-signals/:projectId/:signalId/provenance')
  async getWeakSignalProvenance(
    @Param('projectId') projectId: string,
    @Param('signalId') signalId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.provenance.getProvenance(projectId, signalId, req.user.userId);
  }

  /** Matrice force d'émergence × confiance informationnelle. */
  @Get('weak-signals/:projectId/matrix')
  async getWeakSignalMatrix(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.provenance.getMatrix(projectId, req.user.userId);
  }

  /** Notes CRAAP par document, avec justification de chaque critère. */
  @Get('craap-summary/:projectId')
  async getCraapSummary(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.metrics.craapSummary(projectId);
  }

  /** Méthodes d'analyse réellement exécutées et leurs résultats. */
  @Get('methods/:projectId')
  async getMethods(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.metrics.methods(projectId);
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
