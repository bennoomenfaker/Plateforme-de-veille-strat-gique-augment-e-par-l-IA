import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  BadRequestException,
} from '@nestjs/common';
import { AlertesService } from './alertes.service';
import { DiffusionExplanationService } from './diffusion-explanation.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { OrgAccessService } from '../common/org-access.service';

@Controller('alertes')
@UseGuards(JwtAuthGuard)
export class AlertesController {
  constructor(
    private readonly alertesService: AlertesService,
    private readonly orgAccess: OrgAccessService,
    private readonly diffusion: DiffusionExplanationService,
  ) {}

  // POST /alertes/check → vérification manuelle globale (opération système)
  @Post('check')
  @UseGuards(SuperAdminGuard)
  async checkAll() {
    return this.alertesService.checkAllAlerts();
  }

  // POST /alertes → créer alerte manuelle
  @Post()
  async create(@Body() body: any, @Request() req: any) {
    if (!body?.projectId) {
      throw new BadRequestException('projectId est requis');
    }
    await this.orgAccess.assertProjectWrite(body.projectId, req.user.userId);
    return this.alertesService.createAlert(body, req.user.userId);
  }

  // GET /alertes → mes alertes
  @Get()
  async getMyAlerts(
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.alertesService.getMyAlerts(
      req.user.userId,
      parseInt(page),
      parseInt(limit),
    );
  }

  // GET /alertes/unread → compter non lues
  @Get('unread')
  async countUnread(@Request() req: any) {
    return this.alertesService.countUnread(req.user.userId);
  }

  // GET /alertes/project/:projectId → alertes d'un projet
  @Get('project/:projectId')
  async getProjectAlerts(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.alertesService.getProjectAlerts(projectId, req.user.userId);
  }

  // PATCH /alertes/:id/read → marquer comme lu
  @Patch(':id/read')
  async markAsRead(@Param('id') id: string, @Request() req: any) {
    return this.alertesService.markAsRead(id, req.user.userId);
  }

  // PATCH /alertes/read-all → tout marquer comme lu
  @Patch('read-all')
  async markAllAsRead(@Request() req: any) {
    return this.alertesService.markAllAsRead(req.user.userId);
  }

  // DELETE /alertes/:id → supprimer
  @Delete(':id')
  async delete(@Param('id') id: string, @Request() req: any) {
    return this.alertesService.deleteAlert(id, req.user.userId);
  }

  // POST /alertes/project/:projectId/evaluate-strategic → alertes déterministes
  @Post('project/:projectId/evaluate-strategic')
  async evaluateStrategic(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.alertesService.evaluateStrategicAlerts(
      projectId,
      req.user.userId,
    );
  }

  // PATCH /alertes/project/:projectId/:id/validate → circuit de validation avant diffusion
  @Patch('project/:projectId/:id/validate')
  async validateAlert(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Body() body: { validated: boolean },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.alertesService.validateAlert(
      id,
      projectId,
      Boolean(body?.validated),
    );
  }

  // Phase 4 Lot 2 : liste paginée filtrable (cycle de vie)
  @Get('project/:projectId/lifecycle')
  async listLifecycle(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('status') status?: string,
    @Query('severity') severity?: string,
    @Query('alert_type') alertType?: string,
    @Query('assigned_to_id') assignedToId?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.alertesService.listProjectAlertsLifecycle(projectId, {
      status,
      severity,
      alert_type: alertType,
      assigned_to_id: assignedToId,
      page: parseInt(page),
      limit: parseInt(limit),
    });
  }

  // CH-8 : pourquoi cette alerte est diffusée, preuves/sources, recommandations liées
  @Get('project/:projectId/:id/explanation')
  async explainDiffusion(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.diffusion.explainAlertDiffusion(projectId, id);
  }

  // CH-8 : évaluation méthodologique descriptive du projet
  @Get('project/:projectId/methodological-evaluation')
  async methodologicalEvaluation(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.diffusion.methodologicalEvaluation(projectId);
  }

  // Phase 4 Lot 2 : détail d'une alerte (responsable, notifications, diffusions)
  @Get('project/:projectId/:id/detail')
  async getAlertDetail(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.alertesService.getAlertDetail(id, projectId);
  }

  // Phase 4 Lot 2 : transitions de cycle de vie gardées
  // POST /alertes/project/:projectId/:id/transition {action, reason?, assigned_to_id?}
  @Post('project/:projectId/:id/transition')
  async transitionAlert(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Body() body: { action: string; reason?: string; assigned_to_id?: string },
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    if (!body?.action) throw new BadRequestException('action est requise');
    return this.alertesService.transitionAlert(id, projectId, req.user.userId, body.action, {
      reason: body.reason,
      assigned_to_id: body.assigned_to_id,
    });
  }

  // Phase 4 Lot 4 : historique des diffusions d'un projet (traçabilité envois)
  @Get('project/:projectId/deliveries')
  async listDeliveries(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.alertesService.listDeliveries(projectId, parseInt(page), parseInt(limit));
  }
}
