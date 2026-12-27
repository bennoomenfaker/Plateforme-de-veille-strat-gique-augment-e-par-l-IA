import {
  Controller,
  Get,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  BadRequestException,
} from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { DashboardService } from './dashboard.service';
import { OrgAccessService } from '../common/org-access.service';
import { JwtAuthGuard } from '../auth/jwt.guard';

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly dashboards: DashboardService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  // GET /notifications → ma liste (filtres type/severity/projectId/unread)
  @Get()
  async list(
    @Request() req: any,
    @Query('type') type?: string,
    @Query('severity') severity?: string,
    @Query('projectId') projectId?: string,
    @Query('unread') unread?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.notifications.listForUser(req.user.userId, {
      type,
      severity,
      projectId,
      unreadOnly: unread === 'true' || unread === '1',
      page: parseInt(page),
      limit: parseInt(limit),
    });
  }

  // GET /notifications/unread → compteur
  @Get('unread')
  async unread(@Request() req: any) {
    return this.notifications.countUnread(req.user.userId);
  }

  // PATCH /notifications/read-all → tout marquer comme lu
  @Patch('read-all')
  async readAll(@Request() req: any) {
    return this.notifications.markAllRead(req.user.userId);
  }

  // PATCH /notifications/:id/read → marquer comme lu (propriétaire uniquement)
  @Patch(':id/read')
  async read(@Param('id') id: string, @Request() req: any) {
    return this.notifications.markRead(id, req.user.userId);
  }

  // GET /notifications/preferences → mes préférences (défauts explicites si absentes)
  @Get('preferences')
  async getPreferences(@Request() req: any) {
    return this.notifications.getPreferences(req.user.userId);
  }

  // PATCH /notifications/preferences → mettre à jour mes préférences
  @Patch('preferences')
  async updatePreferences(@Body() body: any, @Request() req: any) {
    if (!body || typeof body !== 'object') throw new BadRequestException('Corps JSON requis');
    try {
      return await this.notifications.updatePreferences(req.user.userId, body);
    } catch (e: any) {
      throw new BadRequestException(e?.message ?? 'Préférences invalides');
    }
  }

  // Phase 4 Lot 6 : dashboard projet par rôle (données réelles agrégées)
  @Get('dashboard/project/:projectId')
  async projectDashboard(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('since') since?: string,
  ) {
    const access: any = await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    const role = this.dashboards.deriveRole({
      orgRole: access.orgRole ?? null,
      projectOwnerId: access.project?.owner_user_id ?? null,
      userId: req.user.userId,
    });
    const sinceDate = since ? new Date(since) : undefined;
    if (sinceDate && Number.isNaN(sinceDate.getTime())) {
      throw new BadRequestException('Paramètre since invalide (date ISO attendue)');
    }
    return this.dashboards.getProjectDashboard(projectId, role, sinceDate);
  }

  // Phase 4 Lot 6 : vue d'ensemble de l'utilisateur connecté
  @Get('dashboard/me')
  async myOverview(@Request() req: any) {
    return this.dashboards.getUserOverview(req.user.userId);
  }
}
