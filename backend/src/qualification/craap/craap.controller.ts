import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { MonitoringType } from '../../../generated/prisma';
import { JwtAuthGuard } from '../../auth/jwt.guard';
import { CraapService } from './craap.service';
import { CraapPipelineBridgeService } from './craap-pipeline-bridge.service';
import { CraapSignalsService } from './craap.signals.service';
import {
  CRAAP_EFFECTIVE_STATES,
  CRAAP_MONITORING_TYPES,
  CraapEffectiveStateValue,
} from './craap.types';
import { CraapLlmService } from './craap-llm.service';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value.trim())) {
    throw new BadRequestException(`${field} doit être un UUID valide`);
  }
  return value.trim();
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Payload CRAAP invalide');
  }
  return value as Record<string, unknown>;
}

/**
 * API CRAAP V1.
 *
 * Toutes les routes sont scellées à un projet : l'identité de l'acteur vient
 * exclusivement du JWT (`req.user.userId`), jamais du payload. Les contrôles
 * RBAC, de périmètre, d'idempotence et de fraîcheur restent dans `CraapService`.
 * Aucune route PATCH/DELETE : évaluations et reviews sont append-only.
 */
@Controller('projects/:projectId/craap')
@UseGuards(JwtAuthGuard)
export class CraapController {
  constructor(
    private readonly craap: CraapService,
    private readonly signals: CraapSignalsService,
    private readonly craapBridge: CraapPipelineBridgeService,
    private readonly craapLlm: CraapLlmService,
  ) {}

  private actor(req: any): string {
    return req?.user?.userId;
  }

  /**
   * P0.2 : liste paginée des documents évalués du projet. Un seul appel HTTP
   * remplace les ~42 appels de l'ancien agrégat frontend (latest + effective
   * par document). RBAC délégué au service, comme pour toutes les routes.
   */
  @Get('evaluations')
  async listProjectEvaluations(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('state') state?: string,
    @Query('monitoring_type') monitoringType?: string,
  ) {
    const p = assertUuid(projectId, 'projectId');
    if (
      state !== undefined &&
      !CRAAP_EFFECTIVE_STATES.includes(state as CraapEffectiveStateValue)
    ) {
      throw new BadRequestException(
        'state doit être NO_REVIEWS, VALIDATED, REJECTED ou CORRECTED',
      );
    }
    if (
      monitoringType !== undefined &&
      !CRAAP_MONITORING_TYPES.includes(monitoringType as MonitoringType)
    ) {
      throw new BadRequestException(
        'monitoring_type doit être un type de veille valide',
      );
    }
    return this.craap.listProjectEvaluations(p, this.actor(req), {
      page: parseInt(page, 10),
      limit: parseInt(limit, 10),
      state: state as CraapEffectiveStateValue | undefined,
      monitoringType: monitoringType as MonitoringType | undefined,
    });
  }

  /** Évaluations d'un document, de la plus récente à la plus ancienne. */
  @Get('documents/:processedItemId/evaluations')
  async listEvaluations(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const item = assertUuid(processedItemId, 'processedItemId');
    return this.craap.listEvaluations(p, item, this.actor(req));
  }

  /** Dernière évaluation d'un document. */
  @Get('documents/:processedItemId/evaluations/latest')
  async getLatest(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const item = assertUuid(processedItemId, 'processedItemId');
    return this.craap.getLatestEvaluation(p, item, this.actor(req));
  }

  /** État effectif A9 (résolution de la chaîne de corrections). */
  @Get('documents/:processedItemId/effective')
  async getEffective(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const item = assertUuid(processedItemId, 'processedItemId');
    return this.craap.getEffectiveEvaluation(p, item, this.actor(req));
  }

  /** Signaux déterministes CRAAP (Currency, Relevance) d'un document. */
  @Get('documents/:processedItemId/signals')
  async getSignals(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const item = assertUuid(processedItemId, 'processedItemId');
    // RBAC lecture délégué au service CRAAP avant toute lecture de signaux.
    await this.craap.assertProjectReadAccess(p, this.actor(req));
    return this.signals.computeSignals(p, item);
  }

  /** Détail d'une évaluation. */
  @Get('evaluations/:evaluationId')
  async getEvaluation(
    @Param('projectId') projectId: string,
    @Param('evaluationId') evaluationId: string,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const evalId = assertUuid(evaluationId, 'evaluationId');
    return this.craap.getEvaluation(p, evalId, this.actor(req));
  }

  /** Historique des reviews d'une évaluation. */
  @Get('evaluations/:evaluationId/reviews')
  async listReviews(
    @Param('projectId') projectId: string,
    @Param('evaluationId') evaluationId: string,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const evalId = assertUuid(evaluationId, 'evaluationId');
    return this.craap.listReviews(p, evalId, this.actor(req));
  }

  /**
   * Proposition d'évaluation CRAAP (V1 : `PROPOSED_RULE` uniquement, origine
   * imposée par le serveur). Empreinte et snapshot sont calculés côté serveur.
   */
  @Post('documents/:processedItemId/evaluations')
  async createEvaluation(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Body() body: Record<string, unknown>,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const item = assertUuid(processedItemId, 'processedItemId');
    const payload = asObject(body);
    if (payload.projectId !== undefined && payload.projectId !== p) {
      throw new BadRequestException(
        'projectId du payload incohérent avec la route',
      );
    }
    if (
      payload.processedItemId !== undefined &&
      payload.processedItemId !== item
    ) {
      throw new BadRequestException(
        'processedItemId du payload incohérent avec la route',
      );
    }
    return this.craap.createEvaluation(
      { ...payload, projectId: p, processedItemId: item },
      this.actor(req),
    );
  }

  /**
   * Déclenche l'évaluation déterministe CRAAP d'un document (signaux
   * Currency/Relevance + dimensions inconnues), avec l'acteur authentifié.
   * Idempotent : une évaluation inchangée n'est pas dupliquée.
   */
  @Post('documents/:processedItemId/evaluations/auto')
  async evaluateDocument(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const item = assertUuid(processedItemId, 'processedItemId');
    return this.craapBridge.evaluateAfterQualification(
      p,
      item,
      this.actor(req),
    );
  }

  /** Proposition du LLM (Authority, Accuracy, Purpose), à valider ou corriger. */
  @Post('documents/:processedItemId/evaluations/llm')
  async proposeWithLlm(
    @Param('projectId') projectId: string,
    @Param('processedItemId') processedItemId: string,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const item = assertUuid(processedItemId, 'processedItemId');
    return this.craapLlm.propose(p, item, this.actor(req));
  }

  /** Validation, rejet ou correction humaine (PROPRIETAIRE / MANAGER). */
  @Post('evaluations/:evaluationId/reviews')
  async createReview(
    @Param('projectId') projectId: string,
    @Param('evaluationId') evaluationId: string,
    @Body() body: Record<string, unknown>,
    @Request() req: any,
  ) {
    const p = assertUuid(projectId, 'projectId');
    const evalId = assertUuid(evaluationId, 'evaluationId');
    const payload = asObject(body);
    if (payload.projectId !== undefined && payload.projectId !== p) {
      throw new BadRequestException(
        'projectId du payload incohérent avec la route',
      );
    }
    if (
      payload.craapEvaluationId !== undefined &&
      payload.craapEvaluationId !== evalId
    ) {
      throw new BadRequestException(
        'craapEvaluationId du payload incohérent avec la route',
      );
    }
    return this.craap.createReview(
      { ...payload, projectId: p, craapEvaluationId: evalId },
      this.actor(req),
    );
  }
}
