import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt.guard';
import { OrgAccessService } from '../../common/org-access.service';
import { TagDimension } from '../../../generated/prisma';
import { TaggingService } from './tagging.service';
import {
  ProposeTagsDto,
  SetEvidenceLocationDto,
  UpsertTagDefinitionDto,
  ValidateTagDto,
} from './dto/tagging.dto';

/**
 * API d'étiquetage (T-5.10).
 *
 * Toutes les routes sont scopées à un projet et vérifient l'appartenance avant
 * lecture/écriture. Les règles métier (validation, alias, LLM/analyste,
 * offsets) restent dans `TaggingService` + `tag-rules.ts`.
 *
 * P1-01 : les corps sont des DTO (`class-validator`) et la provenance est une
 * propriété de la route, jamais du corps. `PATCH validation` est la seule route
 * qui produit `validated = true` ; elle est réservée à PROPRIETAIRE/MANAGER.
 */
@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class TaggingController {
  constructor(
    private readonly tagging: TaggingService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  // ── Définitions ───────────────────────────────────────────────────────────

  @Get('tag-definitions')
  async listDefinitions(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('dimension') dimension?: string,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.tagging.listDefinitions(
      projectId,
      dimension ? (dimension as TagDimension) : undefined,
    );
  }

  @Post('tag-definitions')
  async upsertDefinition(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Body() body: UpsertTagDefinitionDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.upsertDefinition(projectId, body);
  }

  /** Amorce idempotemment les valeurs de base de la convention §3.4. */
  @Post('tag-definitions/seed')
  async seedDefinitions(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.seedSystemDefinitions(projectId);
  }

  @Delete('tag-definitions/:definitionId')
  async deleteDefinition(
    @Param('projectId') projectId: string,
    @Param('definitionId') definitionId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.deleteDefinition(projectId, definitionId);
  }

  // ── Étiquettes ────────────────────────────────────────────────────────────

  @Get('evidences/:evidenceId/tags')
  async listTags(
    @Param('projectId') projectId: string,
    @Param('evidenceId') evidenceId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.tagging.listTags(projectId, evidenceId);
  }

  /**
   * Proposition automatique : la provenance (`RULE`) et l'absence de
   * validation sont imposées par le serveur.
   */
  @Post('evidences/:evidenceId/tags')
  async proposeTags(
    @Param('projectId') projectId: string,
    @Param('evidenceId') evidenceId: string,
    @Request() req: any,
    @Body() body: ProposeTagsDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.proposeTags(projectId, evidenceId, body.tags, {
      requireDefinition: body.requireDefinition,
      strict: body.strict,
    });
  }

  /**
   * Ajout d'une étiquette par un analyste : provenance `ANALYST`, jamais
   * validée. Accessible aux rôles d'écriture (LECTEUR exclu).
   */
  @Post('evidences/:evidenceId/tags/analyst')
  async addAnalystTags(
    @Param('projectId') projectId: string,
    @Param('evidenceId') evidenceId: string,
    @Request() req: any,
    @Body() body: ProposeTagsDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.addAnalystTags(projectId, evidenceId, body.tags, {
      requireDefinition: body.requireDefinition,
      strict: body.strict,
    });
  }

  /** Validation humaine d'une étiquette (le LLM ne peut pas se valider). */
  @Patch('tags/:tagId/validation')
  async validateTag(
    @Param('projectId') projectId: string,
    @Param('tagId') tagId: string,
    @Request() req: any,
    @Body() body: ValidateTagDto,
  ) {
    await this.assertTagValidationPermission(projectId, req.user.userId);
    return this.tagging.setTagValidation(projectId, tagId, body.validated);
  }

  /** Retire une étiquette d'une preuve (action analyste). */
  @Delete('tags/:tagId')
  async deleteTag(
    @Param('projectId') projectId: string,
    @Param('tagId') tagId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.deleteTag(projectId, tagId);
  }

  // ── Localisation vérifiée ─────────────────────────────────────────────────

  @Put('evidences/:evidenceId/location')
  async setLocation(
    @Param('projectId') projectId: string,
    @Param('evidenceId') evidenceId: string,
    @Request() req: any,
    @Body() body: SetEvidenceLocationDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.setEvidenceOffsets(projectId, evidenceId, body ?? {});
  }

  // ── Autorité de validation (option A) ─────────────────────────────────────

  /**
   * Miroir exact de `CraapService.assertReviewPermission`
   * (`craap/craap.service.ts:233-243`) : propriétaire du projet, ou rôle
   * d'organisation PROPRIETAIRE/MANAGER. Une seule autorité pour « validation
   * humaine » dans le produit.
   *
   * Dupliqué ici volontairement : `org-access.service.ts` et `craap/**` sont
   * gelés par le lot, et injecter `CraapService` dans l'étiquetage créerait un
   * couplage inutile entre deux domaines.
   */
  private async assertTagValidationPermission(
    projectId: string,
    userId: string,
  ): Promise<void> {
    const access = await this.orgAccess.assertProjectWrite(projectId, userId);
    const role = access.orgRole;
    const isOwner =
      access.project.owner_user_id === userId || role === 'PROPRIETAIRE';
    const isManager = role === 'MANAGER';
    if (!isOwner && !isManager) {
      throw new ForbiddenException(
        'Seuls les rôles PROPRIETAIRE ou MANAGER peuvent valider une étiquette',
      );
    }
  }
}
