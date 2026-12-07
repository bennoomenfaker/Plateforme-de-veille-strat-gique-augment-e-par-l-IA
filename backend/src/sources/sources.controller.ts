import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  UseGuards,
  Request,
  BadRequestException,
} from '@nestjs/common';
import { SourcesService } from './sources.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';

@Controller('sources')
@UseGuards(JwtAuthGuard)
export class SourcesController {
  constructor(
    private readonly sourcesService: SourcesService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Post()
  async create(@Body() body: any, @Request() req: any) {
    if (!body?.projectId) {
      throw new BadRequestException('projectId est requis');
    }
    await this.orgAccess.assertProjectWrite(body.projectId, req.user.userId);
    return this.sourcesService.createSource(body);
  }

  @Get('project/:projectId')
  async findByProject(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.sourcesService.getSourcesByProject(projectId);
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Request() req: any) {
    const projectId = await this.sourcesService.getSourceProjectId(id);
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.sourcesService.deleteSource(id);
  }
}
