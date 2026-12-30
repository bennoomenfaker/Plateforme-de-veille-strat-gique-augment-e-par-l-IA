import { Body, Controller, Param, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { OrgAccessService } from '../common/org-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { PipelineOrchestrationService } from './pipeline-orchestration.service';

/**
 * CH-7 — Déclenchement explicite et gardé de l’orchestration par plan.
 * Le projet est résolu depuis le plan en base (jamais depuis un champ client),
 * puis l’accès en écriture est vérifié. L’enrichissement IA n’est lancé que
 * si `runAiEnrichment: true` est explicite.
 */
@Controller('collection-plans')
@UseGuards(JwtAuthGuard)
export class PipelineOrchestrationController {
  constructor(
    private readonly orchestration: PipelineOrchestrationService,
    private readonly orgAccess: OrgAccessService,
    private readonly prisma: PrismaService,
  ) {}

  @Post(':planId/orchestrate')
  async orchestrate(
    @Param('planId') planId: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    const plan: any = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      select: {
        hypothesis: {
          select: { axis: { select: { objective: { select: { project_id: true } } } } },
        },
      },
    });
    const projectId = plan?.hypothesis?.axis?.objective?.project_id;
    if (projectId) {
      await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    }
    // Plan introuvable : le service lève NotFound proprement (aucune fuite).
    return this.orchestration.orchestratePlan(planId, {
      trigger: 'ORCHESTRATED',
      runAiEnrichment: body?.runAiEnrichment === true,
      runAnalysis: body?.runAnalysis === true,
      userId: req.user.userId,
    });
  }
}
