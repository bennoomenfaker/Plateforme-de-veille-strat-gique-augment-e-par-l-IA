import { QualificationAiService } from './qualification-ai.service';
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
import {
  parseReviewDecisionBody,
  parseReviewQueueQuery,
} from './qualification-review.dto';
import { QualificationExplainabilityService } from './qualification-explainability.service';
import { QualificationReviewService } from './qualification-review.service';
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
    private readonly review: QualificationReviewService,
    private readonly explainability: QualificationExplainabilityService,
    private readonly orgAccess: OrgAccessService,
    private readonly ai: QualificationAiService,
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

  /** File de validation humaine : décisions automatiques REVIEW courantes. */
  @Get('qualifications/review')
  async reviewQueue(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query() query: Record<string, unknown>,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.review.listReviewQueue(projectId, parseReviewQueueQuery(query));
  }

  /** Détail d'un document à examiner (texte, motifs, périmètre, historique). */
  @Get('qualifications/review/:qualificationId')
  async reviewDetail(
    @Param('projectId') projectId: string,
    @Param('qualificationId') qualificationId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.review.getReviewDetail(projectId, qualificationId);
  }

  /** Décision humaine : approuver un document REVIEW pour l'analyse. */
  @Get('qualifications/:qualificationId/ai-opinion')
  async getAiOpinion(
    @Param('projectId') projectId: string,
    @Param('qualificationId') qualificationId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.ai.latest(projectId, qualificationId);
  }

  @Post('qualifications/:qualificationId/ai-opinion')
  async askAiOpinion(
    @Param('projectId') projectId: string,
    @Param('qualificationId') qualificationId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.ai.propose(projectId, qualificationId, req.user.userId);
  }

  @Post('qualifications/:qualificationId/approve')
  async approveReview(
    @Param('projectId') projectId: string,
    @Param('qualificationId') qualificationId: string,
    @Request() req: any,
    @Body() body: Record<string, unknown>,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.review.decide(projectId, qualificationId, req.user.userId, {
      decision: 'APPROVED',
      ...parseReviewDecisionBody(body),
    });
  }

  /** Décision humaine : refuser un document REVIEW (motif obligatoire). */
  @Post('qualifications/:qualificationId/reject')
  async rejectReview(
    @Param('projectId') projectId: string,
    @Param('qualificationId') qualificationId: string,
    @Request() req: any,
    @Body() body: Record<string, unknown>,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.review.decide(projectId, qualificationId, req.user.userId, {
      decision: 'REJECTED',
      ...parseReviewDecisionBody(body),
    });
  }

  /** Métriques baseline calculées sur les décisions humaines persistées. */
  @Get('qualifications/evaluation')
  async evaluation(@Param('projectId') projectId: string, @Request() req: any) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.review.evaluationMetrics(projectId);
  }

  /** CH-5 : explicabilité complète (scores, preuves, traçabilité humain/auto, ambiguïté). */
  @Get('qualifications/:id/explain')
  async explain(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.explainability.explainQualification(projectId, id);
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
