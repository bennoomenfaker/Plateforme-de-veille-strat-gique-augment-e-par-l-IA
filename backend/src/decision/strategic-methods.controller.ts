import { Body, Controller, Get, Param, Patch, Post, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { StrategicMethodsService } from './strategic-methods.service';
import { StrategicClassificationService } from './strategic-classification.service';

@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class StrategicMethodsController {
  constructor(private readonly methods: StrategicMethodsService, private readonly classifications: StrategicClassificationService, private readonly access: OrgAccessService) {}

  @Get('strategic-map')
  async getStrategicMap(@Param('projectId') projectId: string, @Request() req: any) {
    await this.access.assertProjectRead(projectId, req.user.userId);
    return this.classifications.getMap(projectId);
  }
  @Post('strategic-map/classify')
  async classifyStrategicMap(@Param('projectId') projectId: string, @Request() req: any) {
    await this.access.assertProjectWrite(projectId, req.user.userId);
    return this.classifications.classifyProject(projectId, req.user.userId);
  }

  @Get('ahp')
  async getAHP(@Param('projectId') projectId: string, @Request() req: any) {
    await this.access.assertProjectRead(projectId, req.user.userId);
    return this.methods.getAHP(projectId);
  }
  @Put('ahp')
  async saveAHP(@Param('projectId') projectId: string, @Body() body: any, @Request() req: any) {
    await this.access.assertProjectWrite(projectId, req.user.userId);
    return this.methods.saveAHP(projectId, body?.weights ?? body ?? {});
  }
  @Patch('risks/:riskId/amdec')
  async saveAMDEC(@Param('projectId') projectId: string, @Param('riskId') riskId: string, @Body() body: any, @Request() req: any) {
    await this.access.assertProjectWrite(projectId, req.user.userId);
    return this.methods.saveAMDEC(projectId, riskId, { severity: Number(body?.severity), occurrence: Number(body?.occurrence), detection: Number(body?.detection) });
  }
  @Get('triangulation')
  async list(@Param('projectId') projectId: string, @Request() req: any) {
    await this.access.assertProjectRead(projectId, req.user.userId);
    return this.methods.listContradictions(projectId);
  }
  @Post('triangulation/detect')
  async detect(@Param('projectId') projectId: string, @Request() req: any) {
    await this.access.assertProjectWrite(projectId, req.user.userId);
    return this.methods.detectContradictions(projectId);
  }
  @Patch('triangulation/:id')
  async review(@Param('projectId') projectId: string, @Param('id') id: string, @Body() body: any, @Request() req: any) {
    await this.access.assertProjectWrite(projectId, req.user.userId);
    return this.methods.reviewContradiction(projectId, id, body?.status, req.user.userId);
  }
}
