import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt.guard';
import { OrgAccessService } from '../../common/org-access.service';
import {
  CreateCompetitorDto,
  UpdateCompetitorDto,
} from './dto/competitor.dto';
import {
  CreateProjectKeywordDto,
  InvalidKeywordFilter,
  KeywordListFilters,
  parseKeywordListQuery,
  UpdateProjectKeywordDto,
} from './dto/keyword.dto';
import { ProjectConfigurationService } from './project-configuration.service';
import { UpdateQualificationSettingsDto } from './dto/qualification-settings.dto';
import { UpdateQcvSettingsDto } from './dto/qcv-settings.dto';

/**
 * Configuration de qualification éditable, scopée projet.
 *
 * Avant ce contrôleur, `ProjectKeyword` et `Competitor` n'étaient écrits que par
 * script : la configuration du moteur n'était pas modifiable par un utilisateur.
 * Les lectures exigent un accès projet, toutes les écritures un accès en
 * écriture (le rôle `LECTEUR` est refusé).
 */
@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class ProjectConfigurationController {
  constructor(
    private readonly config: ProjectConfigurationService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  /** Version, hash moteur et compteurs de la configuration active. */
  @Get('qualification-config')
  async summary(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.config.summary(projectId);
  }

  // ---------------------------------------------------------------------
  // Paramètres de qualification et QCV
  // ---------------------------------------------------------------------

  /** Configuration complète des paramètres de qualification. */
  @Get('qualification-config/settings')
  async qualificationSettings(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.config.qualificationSettings(projectId);
  }

  @Patch('qualification-config/settings')
  async updateQualificationSettings(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Body() body: UpdateQualificationSettingsDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.config.updateQualificationSettings(projectId, body);
  }

  @Get('qcv-config')
  async qcvSettings(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.config.qcvSettings(projectId);
  }

  @Patch('qcv-config')
  async updateQcvSettings(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Body() body: UpdateQcvSettingsDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.config.updateQcvSettings(projectId, body);
  }

  // ---------------------------------------------------------------------
  // Mots-clés
  // ---------------------------------------------------------------------

  @Get('keywords')
  async listKeywords(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query() query: Record<string, unknown>,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.config.listKeywords(projectId, this.filters(query));
  }

  @Post('keywords')
  async createKeyword(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Body() body: CreateProjectKeywordDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.config.createKeyword(projectId, body);
  }

  @Patch('keywords/:keywordId')
  async updateKeyword(
    @Param('projectId') projectId: string,
    @Param('keywordId') keywordId: string,
    @Request() req: any,
    @Body() body: UpdateProjectKeywordDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.config.updateKeyword(projectId, keywordId, body);
  }

  @Delete('keywords/:keywordId')
  async removeKeyword(
    @Param('projectId') projectId: string,
    @Param('keywordId') keywordId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.config.removeKeyword(projectId, keywordId);
  }

  // ---------------------------------------------------------------------
  // Concurrents
  // ---------------------------------------------------------------------

  @Get('competitors')
  async listCompetitors(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectRead(projectId, req.user.userId);
    return this.config.listCompetitors(projectId);
  }

  @Post('competitors')
  async createCompetitor(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Body() body: CreateCompetitorDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.config.createCompetitor(projectId, body);
  }

  @Patch('competitors/:competitorId')
  async updateCompetitor(
    @Param('projectId') projectId: string,
    @Param('competitorId') competitorId: string,
    @Request() req: any,
    @Body() body: UpdateCompetitorDto,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.config.updateCompetitor(projectId, competitorId, body);
  }

  @Delete('competitors/:competitorId')
  async removeCompetitor(
    @Param('projectId') projectId: string,
    @Param('competitorId') competitorId: string,
    @Request() req: any,
  ) {
    await this.orgAccess.assertProjectWrite(projectId, req.user.userId);
    return this.config.removeCompetitor(projectId, competitorId);
  }

  private filters(query: Record<string, unknown>): KeywordListFilters {
    try {
      return parseKeywordListQuery(query);
    } catch (error) {
      if (error instanceof InvalidKeywordFilter) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
