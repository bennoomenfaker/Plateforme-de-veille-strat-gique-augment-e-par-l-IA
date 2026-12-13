import { Controller, Get, Param, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { parseNoiseQuery } from './noise.dto';
import { NoiseService } from './noise.service';

/**
 * T-6.2 — API de mesure du bruit.
 *
 * Lecture seule, scopée projet. Aucune donnée n'est modifiée : les compteurs
 * proviennent des documents et journaux déjà persistés.
 */
@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class NoiseController {
  constructor(
    private readonly noise: NoiseService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Get('noise-stats')
  async stats(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query() query: Record<string, unknown>,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.noise.getStats(projectId, parseNoiseQuery(query));
  }
}
