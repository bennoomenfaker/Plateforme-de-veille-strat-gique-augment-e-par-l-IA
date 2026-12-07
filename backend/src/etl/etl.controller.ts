import {
  Controller,
  Post,
  Get,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  Request,
} from '@nestjs/common';
import { EtlService } from './etl.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { OrgAccessService } from '../common/org-access.service';

@Controller('etl')
@UseGuards(JwtAuthGuard)
export class EtlController {
  constructor(
    private readonly etlService: EtlService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Post('collect')
  @UseGuards(SuperAdminGuard)
  @HttpCode(HttpStatus.OK)
  async collectAll() {
    const result = await this.etlService.collectAllSources();
    return { message: 'Collecte terminee', ...result };
  }

  @Post('collect/project/:projectId')
  @HttpCode(HttpStatus.OK)
  async collectByProject(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const result = await this.etlService.collectByProject(projectId);
    return { message: 'Collecte terminee', ...result };
  }

  @Post('collect/:sourceId')
  @HttpCode(HttpStatus.OK)
  async collectOne(
    @Param('sourceId') sourceId: string,
    @Request() req: any,
  ) {
    const projectId = await this.etlService.getSourceProjectId(sourceId);
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const result = await this.etlService.collectSource(sourceId);
    return { message: `Collecte terminee`, ...result };
  }

  @Get('raw-data/:projectId')
  async getRawData(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.etlService.getRawDataByProject(
      projectId,
      parseInt(page),
      parseInt(limit),
    );
  }
}
