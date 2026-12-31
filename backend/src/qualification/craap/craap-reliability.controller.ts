import { Controller, Get, Param, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt.guard';
import { CraapService } from './craap.service';
import { CraapReliabilityService } from './craap-reliability.service';

@Controller('projects/:projectId/craap')
@UseGuards(JwtAuthGuard)
export class CraapReliabilityController {
  constructor(private readonly craap: CraapService, private readonly reliability: CraapReliabilityService) {}

  @Get('reliability')
  async report(@Param('projectId') projectId: string, @Request() req: any) {
    await this.craap.assertProjectReadAccess(projectId, req?.user?.userId);
    return this.reliability.report(projectId);
  }
}
