import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  UseGuards,
  Request,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import {
  OverrideSourceDto,
  UpsertSourceDto,
} from './dto/source-registry.dto';
import { SourceRegistryService } from './source-registry.service';
import { OrgAccessService } from '../common/org-access.service';

@Controller('source-registry')
@UseGuards(JwtAuthGuard)
export class SourceRegistryController {
  constructor(
    private readonly registry: SourceRegistryService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Get()
  list() {
    return this.registry.list();
  }

  @Get('admiralty/projects/:projectId')
  async listAdmiralty(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.registry.listAdmiralty(projectId);
  }

  @Put('admiralty/projects/:projectId')
  async evaluateAdmiralty(@Param('projectId') projectId: string, @Body() body: any, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.registry.evaluateAdmiralty(projectId, { ...body, userId: req.user.userId });
  }

  @Get(':domain')
  get(@Param('domain') domain: string) {
    return this.registry.getByDomain(domain);
  }

  // Le registre global est partagé entre organisations : sa modification est
  // réservée au Super Administrateur (les overrides projet restent par projet).
  @Put()
  @UseGuards(SuperAdminGuard)
  upsert(@Body() body: UpsertSourceDto) {
    return this.registry.upsert(body);
  }

  @Get('projects/:projectId/override/:domain')
  async getOverride(
    @Param('projectId') projectId: string,
    @Param('domain') domain: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.registry.getOverride(projectId, domain);
  }

  @Put('projects/:projectId/override/:domain')
  async setOverride(
    @Param('projectId') projectId: string,
    @Param('domain') domain: string,
    @Body() body: OverrideSourceDto,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.registry.setOverride(projectId, domain, body);
  }
}
