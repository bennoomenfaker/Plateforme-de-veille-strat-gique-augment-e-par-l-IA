import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Competitor,
  CompetitorType,
  KeywordGroup,
  KeywordMatchMode,
  Prisma,
  ProjectKeyword,
} from '../../../generated/prisma';
import { normalizeForMatch } from '../../common/text-normalize';
import { PrismaService } from '../../prisma/prisma.service';
import { QualificationService } from '../qualification.service';
import {
  CreateCompetitorDto,
  UpdateCompetitorDto,
} from './dto/competitor.dto';
import {
  CreateProjectKeywordDto,
  KeywordListFilters,
  UpdateProjectKeywordDto,
} from './dto/keyword.dto';

export interface ConfigMutationResult<T> {
  item: T;
  config_version: number;
  deleted?: boolean;
}

type KeywordWrite = {
  phrase?: string;
  normalized_phrase?: string;
  group?: KeywordGroup;
  weight?: number;
  language?: string;
  aliases?: string[];
  match_mode?: KeywordMatchMode;
  is_active?: boolean;
};

type CompetitorWrite = {
  name?: string;
  normalized_name?: string;
  aliases?: string[];
  type?: CompetitorType;
  website?: string | null;
  is_active?: boolean;
};

/**
 * CRUD de la configuration de qualification (`ProjectKeyword`, `Competitor`).
 *
 * Règles :
 *  - toute écriture exige un accès projet en écriture (vérifié par le
 *    contrôleur avant d'appeler ce service) ;
 *  - le nom/phrase normalisé est calculé ici, jamais accepté du client ;
 *  - chaque écriture incrémente `Project.qualification_config_version` dans la
 *    même transaction, ce qui rend le numéro de version exploitable en audit ;
 *  - aucune re-qualification implicite : `POST qualifications/run` reste le
 *    seul déclencheur, la configuration peut donc être modifiée par étapes.
 */
@Injectable()
export class ProjectConfigurationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly qualification: QualificationService,
  ) {}

  // ---------------------------------------------------------------------
  // Mots-clés
  // ---------------------------------------------------------------------

  async listKeywords(projectId: string, filters: KeywordListFilters) {
    return this.prisma.projectKeyword.findMany({
      where: {
        project_id: projectId,
        ...(filters.group ? { group: filters.group as KeywordGroup } : {}),
        ...(filters.isActive === undefined
          ? {}
          : { is_active: filters.isActive }),
      },
      orderBy: [{ group: 'asc' }, { phrase: 'asc' }],
    });
  }

  async createKeyword(
    projectId: string,
    dto: CreateProjectKeywordDto,
  ): Promise<ConfigMutationResult<ProjectKeyword>> {
    const phrase = dto.phrase.trim();
    const normalized = normalizeForMatch(phrase);
    if (!normalized) {
      throw new BadRequestException(
        'La phrase du mot-clé est vide après normalisation',
      );
    }

    const group = dto.group as KeywordGroup;
    const language = this.normalizeLanguage(dto.language);

    const duplicate = await this.prisma.projectKeyword.findFirst({
      where: {
        project_id: projectId,
        normalized_phrase: normalized,
        group,
        language,
      },
      select: { id: true, phrase: true },
    });
    if (duplicate) {
      throw new ConflictException(
        `Le mot-clé « ${duplicate.phrase} » existe déjà dans le groupe ${group} (${language})`,
      );
    }

    return this.runMutation(projectId, (tx) =>
      tx.projectKeyword.create({
        data: {
          project_id: projectId,
          phrase,
          normalized_phrase: normalized,
          group,
          weight: dto.weight ?? 1,
          language,
          aliases: this.normalizeAliases(dto.aliases),
          match_mode: (dto.match_mode ?? 'WORD') as KeywordMatchMode,
          is_active: dto.is_active ?? true,
        },
      }),
    );
  }

  async updateKeyword(
    projectId: string,
    keywordId: string,
    dto: UpdateProjectKeywordDto,
  ): Promise<ConfigMutationResult<ProjectKeyword>> {
    const existing = await this.prisma.projectKeyword.findFirst({
      where: { id: keywordId, project_id: projectId },
    });
    if (!existing) {
      throw new NotFoundException('Mot-clé introuvable pour ce projet');
    }

    const data: KeywordWrite = {};

    if (dto.phrase !== undefined) {
      const phrase = dto.phrase.trim();
      const normalized = normalizeForMatch(phrase);
      if (!normalized) {
        throw new BadRequestException(
          'La phrase du mot-clé est vide après normalisation',
        );
      }
      data.phrase = phrase;
      data.normalized_phrase = normalized;
    }
    if (dto.group !== undefined) data.group = dto.group as KeywordGroup;
    if (dto.weight !== undefined) data.weight = dto.weight;
    if (dto.language !== undefined) {
      data.language = this.normalizeLanguage(dto.language);
    }
    if (dto.aliases !== undefined) {
      data.aliases = this.normalizeAliases(dto.aliases);
    }
    if (dto.match_mode !== undefined) {
      data.match_mode = dto.match_mode as KeywordMatchMode;
    }
    if (dto.is_active !== undefined) data.is_active = dto.is_active;

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }

    // L'unicité porte sur (phrase normalisée, groupe, langue) : on la vérifie
    // seulement si la clé change, et en excluant la ligne courante.
    const nextKey = {
      normalized_phrase: data.normalized_phrase ?? existing.normalized_phrase,
      group: data.group ?? existing.group,
      language: data.language ?? existing.language,
    };
    const keyChanged =
      nextKey.normalized_phrase !== existing.normalized_phrase ||
      nextKey.group !== existing.group ||
      nextKey.language !== existing.language;

    if (keyChanged) {
      const duplicate = await this.prisma.projectKeyword.findFirst({
        where: { project_id: projectId, ...nextKey, NOT: { id: keywordId } },
        select: { id: true, phrase: true },
      });
      if (duplicate) {
        throw new ConflictException(
          `Un autre mot-clé « ${duplicate.phrase} » utilise déjà cette clé (${nextKey.group}, ${nextKey.language})`,
        );
      }
    }

    return this.runMutation(projectId, (tx) =>
      tx.projectKeyword.update({ where: { id: keywordId }, data }),
    );
  }

  async removeKeyword(
    projectId: string,
    keywordId: string,
  ): Promise<ConfigMutationResult<ProjectKeyword>> {
    return this.runMutation(
      projectId,
      async (tx) => {
        const existing = await tx.projectKeyword.findFirst({
          where: { id: keywordId, project_id: projectId },
        });
        if (!existing) {
          throw new NotFoundException('Mot-clé introuvable pour ce projet');
        }
        await tx.projectKeyword.delete({ where: { id: existing.id } });
        return existing;
      },
      true,
    );
  }

  // ---------------------------------------------------------------------
  // Concurrents
  // ---------------------------------------------------------------------

  async listCompetitors(projectId: string) {
    return this.prisma.competitor.findMany({
      where: { project_id: projectId },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
  }

  async createCompetitor(
    projectId: string,
    dto: CreateCompetitorDto,
  ): Promise<ConfigMutationResult<Competitor>> {
    const name = dto.name.trim();
    const normalized = normalizeForMatch(name);
    if (!normalized) {
      throw new BadRequestException(
        'Le nom du concurrent est vide après normalisation',
      );
    }

    const duplicate = await this.prisma.competitor.findFirst({
      where: { project_id: projectId, normalized_name: normalized },
      select: { id: true, name: true },
    });
    if (duplicate) {
      throw new ConflictException(
        `Le concurrent « ${duplicate.name} » existe déjà pour ce projet`,
      );
    }

    return this.runMutation(projectId, (tx) =>
      tx.competitor.create({
        data: {
          project_id: projectId,
          name,
          normalized_name: normalized,
          aliases: this.normalizeAliases(dto.aliases),
          type: (dto.type ?? 'DIRECT') as CompetitorType,
          website: this.normalizeWebsite(dto.website),
          is_active: dto.is_active ?? true,
        },
      }),
    );
  }

  async updateCompetitor(
    projectId: string,
    competitorId: string,
    dto: UpdateCompetitorDto,
  ): Promise<ConfigMutationResult<Competitor>> {
    const existing = await this.prisma.competitor.findFirst({
      where: { id: competitorId, project_id: projectId },
    });
    if (!existing) {
      throw new NotFoundException('Concurrent introuvable pour ce projet');
    }

    const data: CompetitorWrite = {};

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      const normalized = normalizeForMatch(name);
      if (!normalized) {
        throw new BadRequestException(
          'Le nom du concurrent est vide après normalisation',
        );
      }
      data.name = name;
      data.normalized_name = normalized;
    }
    if (dto.aliases !== undefined) {
      data.aliases = this.normalizeAliases(dto.aliases);
    }
    if (dto.type !== undefined) data.type = dto.type as CompetitorType;
    if (dto.website !== undefined) {
      data.website = this.normalizeWebsite(dto.website);
    }
    if (dto.is_active !== undefined) data.is_active = dto.is_active;

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }

    if (
      data.normalized_name !== undefined &&
      data.normalized_name !== existing.normalized_name
    ) {
      const duplicate = await this.prisma.competitor.findFirst({
        where: {
          project_id: projectId,
          normalized_name: data.normalized_name,
          NOT: { id: competitorId },
        },
        select: { id: true, name: true },
      });
      if (duplicate) {
        throw new ConflictException(
          `Un autre concurrent « ${duplicate.name} » utilise déjà ce nom`,
        );
      }
    }

    return this.runMutation(projectId, (tx) =>
      tx.competitor.update({ where: { id: competitorId }, data }),
    );
  }

  async removeCompetitor(
    projectId: string,
    competitorId: string,
  ): Promise<ConfigMutationResult<Competitor>> {
    return this.runMutation(
      projectId,
      async (tx) => {
        const existing = await tx.competitor.findFirst({
          where: { id: competitorId, project_id: projectId },
        });
        if (!existing) {
          throw new NotFoundException('Concurrent introuvable pour ce projet');
        }
        await tx.competitor.delete({ where: { id: existing.id } });
        return existing;
      },
      true,
    );
  }

  // ---------------------------------------------------------------------
  // Vue d'ensemble
  // ---------------------------------------------------------------------

  /**
   * Résumé de la configuration active : version, hash réellement utilisé par le
   * moteur et compteurs. Le hash est celui du moteur, pas un recalcul local.
   */
  async summary(projectId: string) {
    const [bundle, keywords, competitors, perimeters] = await Promise.all([
      this.qualification.loadProjectConfig(projectId),
      this.prisma.projectKeyword.findMany({
        where: { project_id: projectId },
        select: { group: true, is_active: true },
      }),
      this.prisma.competitor.findMany({
        where: { project_id: projectId },
        select: { is_active: true },
      }),
      this.prisma.projectPerimeter.findMany({
        where: { project_id: projectId },
        select: { is_active: true },
      }),
    ]);

    const byGroup = { REQUIRED: 0, CONTEXT: 0, EXCLUDED: 0 };
    const activeByGroup = { REQUIRED: 0, CONTEXT: 0, EXCLUDED: 0 };
    for (const keyword of keywords) {
      byGroup[keyword.group] += 1;
      if (keyword.is_active) activeByGroup[keyword.group] += 1;
    }

    const countActive = (rows: Array<{ is_active: boolean }>) =>
      rows.filter((row) => row.is_active).length;

    return {
      project_id: projectId,
      config_version: bundle.config.configVersion,
      config_hash: bundle.configHash,
      engine_version: bundle.config.engineVersion,
      schema_version: bundle.config.schemaVersion,
      auto_exclude: bundle.config.autoExclude,
      gate_collection: bundle.config.gateCollection,
      keywords: {
        total: keywords.length,
        active: countActive(keywords),
        inactive: keywords.length - countActive(keywords),
        by_group: byGroup,
        active_by_group: activeByGroup,
      },
      competitors: {
        total: competitors.length,
        active: countActive(competitors),
        inactive: competitors.length - countActive(competitors),
      },
      perimeters: {
        total: perimeters.length,
        active: countActive(perimeters),
        inactive: perimeters.length - countActive(perimeters),
      },
    };
  }

  // ---------------------------------------------------------------------
  // Internes
  // ---------------------------------------------------------------------

  private async runMutation<T>(
    projectId: string,
    write: (tx: Prisma.TransactionClient) => Promise<T>,
    deleted = false,
  ): Promise<ConfigMutationResult<T>> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const item = await write(tx);
        const configVersion = await this.bumpVersion(tx, projectId);
        return { item, config_version: configVersion, ...(deleted ? { deleted } : {}) };
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          'Cette configuration existe déjà pour le projet (doublon)',
        );
      }
      if (this.isRecordNotFound(error)) {
        throw new NotFoundException('Ressource introuvable pour ce projet');
      }
      throw error;
    }
  }

  private async bumpVersion(
    tx: Prisma.TransactionClient,
    projectId: string,
  ): Promise<number> {
    const project = await tx.project.update({
      where: { id: projectId },
      data: { qualification_config_version: { increment: 1 } },
      select: { qualification_config_version: true },
    });
    return project.qualification_config_version;
  }

  private normalizeLanguage(language: string | undefined): string {
    return normalizeForMatch(language) || 'und';
  }

  private normalizeAliases(aliases: string[] | undefined): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const alias of aliases ?? []) {
      const trimmed = alias.trim();
      const key = normalizeForMatch(trimmed);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed);
    }
    return result;
  }

  private normalizeWebsite(website: string | null | undefined): string | null {
    if (website === undefined || website === null) return null;
    const trimmed = website.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  private isRecordNotFound(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === 'P2025'
    );
  }
}
