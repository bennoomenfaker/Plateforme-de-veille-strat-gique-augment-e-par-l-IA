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
import { JwtAuthGuard } from '../auth/jwt.guard';

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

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
}
