import { Controller, Get, Param, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { CollectionOverviewService } from './collection-overview.service';

@Controller('projects/:projectId/collection-overview')
@UseGuards(JwtAuthGuard)
export class CollectionOverviewController {
  constructor(
    private readonly overview: CollectionOverviewService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Get()
  async get(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.overview.build(projectId);
  }
}
