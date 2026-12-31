import {
  Body,
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  Query,
  UseGuards,
  Request,
  Headers,
  UnauthorizedException,
} from '@nestjs/common';
import { CollectionManager } from './collection.manager';
import { CollectionSimulationService } from './collection-simulation.service';
import { ExternalSourcesService } from './connectors/external-sources.service';
import {
  ExternalIngestionService,
  type ExternalIngestionChannel,
} from './connectors/external-ingestion.service';
import { ConnectedAccountsService } from './connectors/connected-accounts.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';

@Controller()
export class CollectionController {
  constructor(
    private readonly collectionManager: CollectionManager,
    private readonly simulationService: CollectionSimulationService,
    private readonly externalSources: ExternalSourcesService,
    private readonly orgAccess: OrgAccessService,
    private readonly externalIngestion: ExternalIngestionService,
    private readonly connectedAccounts: ConnectedAccountsService,
  ) {}

  // ─── Catalogue vérifié des sources externes & API ouvertes ────────────────
  @Get('collection-engine/external-sources/catalog')
  @UseGuards(JwtAuthGuard)
  getExternalSourcesCatalog() {
    return this.externalSources.getCatalog();
  }

  // ─── CH-1 : comptes connectés externes (n8n, Feedly, Google Alerts, Hexabot)
  @Get('collection-engine/connected-accounts')
  @UseGuards(JwtAuthGuard)
  listConnectedAccounts(@Request() req: any) {
    return this.connectedAccounts.list(req.user.userId);
  }

  @Post('collection-engine/connected-accounts')
  @UseGuards(JwtAuthGuard)
  createConnectedAccount(@Body() body: any, @Request() req: any) {
    return this.connectedAccounts.create(req.user.userId, {
      provider: body?.provider,
      label: body?.label,
      secret: body?.secret ?? null,
    });
  }

  @Patch('collection-engine/connected-accounts/:id')
  @UseGuards(JwtAuthGuard)
  setConnectedAccountActive(
    @Param('id') id: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    return this.connectedAccounts.setActive(req.user.userId, id, Boolean(body?.is_active));
  }

  @Post('collection-engine/connected-accounts/:id/rotate-token')
  @UseGuards(JwtAuthGuard)
  rotateConnectedAccountToken(@Param('id') id: string, @Request() req: any) {
    return this.connectedAccounts.rotateToken(req.user.userId, id);
  }

  @Delete('collection-engine/connected-accounts/:id')
  @UseGuards(JwtAuthGuard)
  deleteConnectedAccount(@Param('id') id: string, @Request() req: any) {
    return this.connectedAccounts.remove(req.user.userId, id);
  }

  // ─── CH-1 : ingestion externe via webhook (n8n, relais Feedly/Google Alerts)
  // Authentification par jeton de compte connecté (en-tête X-VeilleAI-Token
  // ou Authorization: Bearer). L’écriture exige le rôle projet adéquat.
  // Aucun accès base direct : les éléments sont normalisés puis persistés
  // comme les items des connecteurs natifs.
  @Post('collection-engine/ingest')
  async ingestExternal(
    @Body() body: any,
    @Headers('x-veilleai-token') headerToken?: string,
    @Headers('authorization') authorization?: string,
  ) {
    const token =
      headerToken ??
      (authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined);
    const account = token ? await this.connectedAccounts.authenticateToken(token) : null;
    if (!account) {
      throw new UnauthorizedException('Jeton d’ingestion invalide ou compte révoqué');
    }
    const channel = (account.channelOverride ?? this.providerChannel(account.provider)) as ExternalIngestionChannel;
    const result = await this.externalIngestion.ingest(
      {
        channel,
        sourceId: body?.source_id ?? body?.sourceId,
        items: body?.items ?? [],
        connectedAccountId: account.id,
        correlationId: body?.correlation_id ?? null,
      },
      { userId: account.user_id, requireWrite: true },
    );
    await this.connectedAccounts.recordIngestion(account.id);
    return result;
  }

  // ─── CH-1 : adaptateur Hexabot (complémentaire, jamais le cœur d'analyse)
  // Déclenche une collecte ou interroge les résultats via l'API VeilleAI.
  @Post('collection-engine/hexabot/action')
  @UseGuards(JwtAuthGuard)
  async hexabotAction(@Body() body: any, @Request() req: any) {
    const action = String(body?.action ?? '').trim();
    if (action === 'run_collection') {
      const planId = body?.collection_plan_id ?? body?.planId;
      if (!planId) {
        throw new UnauthorizedException('collection_plan_id requis pour run_collection');
      }
      return this.collectionManager.runCollectionPlan(planId, req.user.userId);
    }
    if (action === 'list_raw_items') {
      const projectId = body?.project_id ?? body?.projectId;
      if (!projectId) {
        throw new UnauthorizedException('project_id requis pour list_raw_items');
      }
      await this.orgAccess.assertProjectRead(projectId, req.user.userId);
      return this.collectionManager.getRawItemsByProject(
        projectId,
        Number(body?.page ?? 1),
        Number(body?.limit ?? 20),
      );
    }
    if (action === 'ingest_items') {
      return this.externalIngestion.ingest(
        {
          channel: 'HEXABOT',
          sourceId: body?.source_id ?? body?.sourceId,
          items: body?.items ?? [],
          connectedAccountId: body?.connected_account_id ?? null,
          correlationId: body?.correlation_id ?? null,
        },
        { userId: req.user.userId, requireWrite: true },
      );
    }
    throw new UnauthorizedException(
      'Action Hexabot non reconnue : run_collection | list_raw_items | ingest_items',
    );
  }

  private providerChannel(provider: string): ExternalIngestionChannel {
    switch (provider) {
      case 'N8N':
        return 'N8N';
      case 'FEEDLY':
        return 'FEEDLY_RELAY';
      case 'GOOGLE_ALERTS':
        return 'GOOGLE_ALERTS_RELAY';
      case 'HEXABOT':
        return 'HEXABOT';
      default:
        return 'WEBHOOK';
    }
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

  // ─── Lot 3 — Relancer les échecs source d'un job ─────────────────────────
  // Le manager retourne le périmètre réel (TARGETED/FULL_PLAN), conserve le
  // lien historique et vérifie l'autorisation d'écriture organisationnelle.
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
