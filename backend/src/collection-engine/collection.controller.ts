import {
  Body,
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { CollectionManager } from './collection.manager';
import { CollectionSimulationService } from './collection-simulation.service';
import { ExternalSourcesService } from './connectors/external-sources.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';

@Controller()
export class CollectionController {
  constructor(
    private readonly collectionManager: CollectionManager,
    private readonly simulationService: CollectionSimulationService,
    private readonly externalSources: ExternalSourcesService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  // ─── Catalogue vérifié des sources externes & API ouvertes ────────────────
  @Get('collection-engine/external-sources/catalog')
  @UseGuards(JwtAuthGuard)
  getExternalSourcesCatalog() {
    return this.externalSources.getCatalog();
  }

  // ─── Legacy ETL (Sprint 1/2) ──────────────────────────────────────────────
  @Post('etl/collect/project/:id')
  @UseGuards(JwtAuthGuard)
  async runCollection(@Param('id') projectId: string, @Request() req: any) {
    const stats = await this.collectionManager.startCollection(
      projectId,
      req.user.userId,
    );
    return { message: 'Collecte terminée avec succès', ...stats };
  }

  // ─── Sprint 3 — Lancer collecte via collection plan ───────────────────────
  @Post('collection-plans/:planId/run')
  @UseGuards(JwtAuthGuard)
  async runPlan(@Param('planId') planId: string, @Request() req: any) {
    return this.collectionManager.runCollectionPlan(planId, req.user.userId);
  }

  // ─── Filtrage avancé (style Google Alerts), simulation & historique ───────
  @Get('collection-plans/:planId/filter-rules')
  @UseGuards(JwtAuthGuard)
  getPlanFilterRules(@Param('planId') planId: string, @Request() req: any) {
    return this.simulationService.getPlanFilterRules(planId, req.user.userId);
  }

  @Patch('collection-plans/:planId/filter-rules')
  @UseGuards(JwtAuthGuard)
  savePlanFilterRules(
    @Param('planId') planId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    return this.simulationService.savePlanFilterRules(
      planId,
      req.user.userId,
      body?.rules ?? body ?? {},
    );
  }

  @Post('collection-plans/:planId/filter-rules/simulate')
  @UseGuards(JwtAuthGuard)
  simulatePlanFilterRules(
    @Param('planId') planId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    return this.simulationService.simulatePlanFilterRules(
      planId,
      req.user.userId,
      body?.rules,
      body?.limit,
    );
  }

  @Get('collection-plans/:planId/filter-rules/versions')
  @UseGuards(JwtAuthGuard)
  getPlanFilterVersions(@Param('planId') planId: string, @Request() req: any) {
    return this.simulationService.getPlanFilterVersions(planId, req.user.userId);
  }

  @Post('collection-plans/:planId/filter-rules/compare')
  @UseGuards(JwtAuthGuard)
  comparePlanSimulations(
    @Param('planId') planId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    return this.simulationService.comparePlanSimulations(
      planId,
      req.user.userId,
      body?.beforeRules,
      body?.afterRules ?? body?.rules,
      body?.limit,
    );
  }

  @Get('collection-plans/:planId/filter-history')
  @UseGuards(JwtAuthGuard)
  getPlanFilterHistory(@Param('planId') planId: string, @Request() req: any) {
    return this.simulationService.getPlanFilterHistory(planId, req.user.userId);
  }

  // ─── Sprint 3 — Voir les jobs d'un plan ───────────────────────────────────
  @Get('collection-plans/:planId/jobs')
  @UseGuards(JwtAuthGuard)
  async getJobs(@Param('planId') planId: string, @Request() req: any) {
    const projectId = await this.collectionManager.getPlanProjectId(planId);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.collectionManager.getJobsByPlan(planId);
  }

  // ─── Sprint 8 — Voir un job par ID (pour le polling progress) ─────────────
  @Get('collection-jobs/:jobId')
  @UseGuards(JwtAuthGuard)
  async getJobById(@Param('jobId') jobId: string, @Request() req: any) {
    const projectId = await this.collectionManager.getJobProjectId(jobId);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.collectionManager.getJobById(jobId);
  }

  // ─── Lot 3 — Relancer un job échoué (sources FAILED uniquement) ──────────
  // Crée un nouveau job persisté qui ne recollete que les sources en échec
  // du job d'origine ; l'autorisation d'écriture est vérifiée dans le manager.
  @Post('collection-jobs/:jobId/retry')
  @UseGuards(JwtAuthGuard)
  async retryJob(@Param('jobId') jobId: string, @Request() req: any) {
    return this.collectionManager.retryFailedJob(jobId, req.user.userId);
  }

  // ─── Sprint 3 — Voir les raw items d'un plan ──────────────────────────────
  @Get('collection-plans/:planId/raw-items')
  @UseGuards(JwtAuthGuard)
  async getRawByPlan(
    @Param('planId') planId: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const projectId = await this.collectionManager.getPlanProjectId(planId);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.collectionManager.getRawItemsByPlan(
      planId,
      parseInt(page),
      parseInt(limit),
    );
  }

  // ─── Sprint 3 — Voir les raw items d'un projet ────────────────────────────
  @Get('projects/:projectId/raw-items')
  @UseGuards(JwtAuthGuard)
  async getRawByProject(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.collectionManager.getRawItemsByProject(
      projectId,
      parseInt(page),
      parseInt(limit),
    );
  }
}
