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
import { ProcessingService } from './processing.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';

@Controller()
@UseGuards(JwtAuthGuard)
export class ProcessingController {
  constructor(
    private readonly processingService: ProcessingService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Post('projects/:id/process')
  @HttpCode(HttpStatus.OK)
  async processProject(@Param('id') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const result = await this.processingService.processProject(projectId);
    return { message: 'Processing terminé', ...result };
  }

  @Post('collection-plans/:id/process')
  @HttpCode(HttpStatus.OK)
  async processByPlan(@Param('id') planId: string, @Request() req: any) {
    const projectId = await this.processingService.getPlanProjectId(planId);
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const result = await this.processingService.processByPlan(planId);
    return { message: 'Processing terminé', ...result };
  }

  @Get('projects/:id/processed-items')
  async getByProject(
    @Param('id') projectId: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('language') language?: string,
    @Query('source_type') sourceType?: string,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.processingService.getByProject(
      projectId,
      parseInt(page),
      parseInt(limit),
      language,
      sourceType,
    );
  }

  @Get('collection-plans/:id/processed-items')
  async getByPlan(
    @Param('id') planId: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const projectId = await this.processingService.getPlanProjectId(planId);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.processingService.getByPlan(
      planId,
      parseInt(page),
      parseInt(limit),
    );
  }

  @Get('projects/:id/processing-stats')
  async getStats(@Param('id') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.processingService.getStats(projectId);
  }

  @Get('processed-items/:id')
  async getById(@Param('id') id: string, @Request() req: any) {
    const projectId = await this.processingService.getProcessedItemProjectId(id);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.processingService.getById(id);
  }

  /** T-5.10 — index de paragraphes avec offsets absolus. */
  @Get('processed-items/:id/paragraphs')
  async getParagraphs(@Param('id') id: string, @Request() req: any) {
    const projectId = await this.processingService.getProcessedItemProjectId(id);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.processingService.getParagraphs(id);
  }

  /** T-5.10 — localise une citation exacte dans les paragraphes du document. */
  @Get('processed-items/:id/paragraphs/locate')
  async locateQuote(
    @Param('id') id: string,
    @Query('quote') quote: string,
    @Request() req: any,
  ) {
    const projectId = await this.processingService.getProcessedItemProjectId(id);
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.processingService.locateQuote(id, quote);
  }
}
