import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { parseListQuery, parseRunOptions } from './qualification.dto';
import { QualificationService } from './qualification.service';

/**
 * API de qualification (T-5.7).
 *
 * Toutes les routes sont scopées à un projet et vérifient l'accès avant toute
 * lecture ou écriture. Aucune route PATCH/DELETE : la décision est append-only.
 */
@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class QualificationController {
  constructor(
    private readonly qualification: QualificationService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  /** Liste paginée des décisions courantes (filtres decision / geo / recherche). */
  @Get('qualifications')
  async list(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query() query: Record<string, unknown>,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.qualification.list(projectId, parseListQuery(query));
  }

  /** Compteurs par décision et taux de couverture. */
  @Get('qualifications/summary')
  async summary(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.qualification.summary(projectId);
  }

  /** Re-qualification bornée des documents non qualifiés ou obsolètes. */
  @Post('qualifications/run')
  async run(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Body() body: Record<string, unknown>,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.qualification.runProject(projectId, parseRunOptions(body));
  }

  /** Détail d'une décision + historique du document. */
  @Get('qualifications/:id')
  async findOne(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.qualification.findById(projectId, id);
  }

  /** Dernière décision courante d'un document traité. */
  @Get('processed-items/:processedItemId/qualification')
  async latestForItem(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.qualification.findLatestForItem(projectId, processedItemId);
  }

  /** Qualifie un document (déclencheur MANUAL). Idempotent sans changement. */
  @Post('processed-items/:processedItemId/qualify')
  async qualify(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    const outcome = await this.qualification.qualifyDocument(
      projectId,
      processedItemId,
      'MANUAL',
    );
    return {
      created: outcome.created,
      would_exclude: outcome.result.wouldExclude,
      qualification: await this.qualification.findLatestForItem(
        projectId,
        processedItemId,
      ),
    };
  }
}
