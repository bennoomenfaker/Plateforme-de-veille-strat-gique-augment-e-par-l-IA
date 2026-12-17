import {
  Body,
  Controller,
  Delete,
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
import {
  TagDefinitionInput,
  TagProposal,
  TaggingService,
} from './tagging.service';

/**
 * API d'étiquetage (T-5.10).
 *
 * Toutes les routes sont scopées à un projet et vérifient l'appartenance avant
 * lecture/écriture. Les règles métier (validation, alias, LLM/analyste,
 * offsets) restent dans `TaggingService` + `tag-rules.ts`.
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
    @Body() body: TagDefinitionInput,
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

  @Post('evidences/:evidenceId/tags')
  async proposeTags(
    @Param('projectId') projectId: string,
    @Param('evidenceId') evidenceId: string,
    @Request() req: any,
    @Body()
    body: {
      tags?: TagProposal[];
      requireDefinition?: boolean;
      strict?: boolean;
    },
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.proposeTags(
      projectId,
      evidenceId,
      Array.isArray(body?.tags) ? body.tags : [],
      {
        requireDefinition: body?.requireDefinition,
        strict: body?.strict,
      },
    );
  }

  /** Validation humaine d'une étiquette (le LLM ne peut pas se valider). */
  @Patch('tags/:tagId/validation')
  async validateTag(
    @Param('projectId') projectId: string,
    @Param('tagId') tagId: string,
    @Request() req: any,
    @Body() body: { validated?: boolean },
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.setTagValidation(
      projectId,
      tagId,
      body?.validated === true,
    );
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
    @Body()
    body: {
      paragraphIndex?: number | null;
      charStart?: number | null;
      charEnd?: number | null;
      pageNumber?: number | null;
    },
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.tagging.setEvidenceOffsets(projectId, evidenceId, body ?? {});
  }
}
