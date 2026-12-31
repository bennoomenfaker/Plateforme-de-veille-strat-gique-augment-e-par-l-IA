import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { AnalyseService } from './analyse.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';

@Controller('analyse')
@UseGuards(JwtAuthGuard)
export class AnalyseController {
  constructor(
    private readonly analyseService: AnalyseService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Post('project/:id')
  async analyseProject(@Param('id') id: string, @Request() req: any) {
    await this.orgAccess.assertProjectWrite(id, req.user.userId);
    return this.analyseService.analyseProject(id);
  }

  @Get('results/:id')
  async getResults(
    @Param('id') id: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('sentiment') sentiment?: string,
    @Query('minRelevance') minRelevance?: string,
    @Query('impact') impact?: string,
  ) {
    await this.orgAccess.assertProjectRead(id, req.user.userId);
    return this.analyseService.getResults(id, parseInt(page), parseInt(limit), {
      sentiment,
      minRelevance,
      impact,
    });
  }

  @Get('stats/:id')
  async getStats(@Param('id') id: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(id, req.user.userId);
    return this.analyseService.getStats(id);
  }

  @Get('dashboard/:id')
  async getDashboard(@Param('id') id: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(id, req.user.userId);
    return this.analyseService.getProjectDashboard(id);
  }

  @Get('user-dashboard')
  getUserDashboard(
    @Request() req: any,
    @Query('period') period = '30d',
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('compareStart') compareStart?: string,
    @Query('compareEnd') compareEnd?: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.analyseService.getUserDashboard(
      req.user.userId,
      period,
      startDate,
      endDate,
      compareStart,
      compareEnd,
      projectId,
    );
  }
}
