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
import {
  normalizeQcvConfig,
  toStoredQcvConfig,
  validateQcvConfigPatch,
} from '../../common/qcv-config';
import { PrismaService } from '../../prisma/prisma.service';
import { MAX_GEO_REFERENCE_TERMS, parseGeoReferenceTerms } from '../geo-reference';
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
import { UpdateQualificationSettingsDto } from './dto/qualification-settings.dto';
import { UpdateQcvSettingsDto } from './dto/qcv-settings.dto';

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
  // Paramètres de qualification (hors mots-clés / concurrents)
  // ---------------------------------------------------------------------

  /** Configuration complète des paramètres du moteur de qualification. */
  async qualificationSettings(projectId: string) {
    const bundle = await this.qualification.loadProjectConfig(projectId);
    return this.serializeQualificationSettings(projectId, bundle);
  }

  /**
   * Met à jour les paramètres autorisés et incrémente la version de config.
   * `keepPolicy` reste verrouillé sur `REQUIRED_GATE`. Aucune re-qualification
   * implicite n'est déclenchée.
   */
  async updateQualificationSettings(
    projectId: string,
    dto: UpdateQualificationSettingsDto,
  ) {
    const bundle = await this.qualification.loadProjectConfig(projectId);
    const current = bundle.config;
    const patch = dto as unknown as Record<string, unknown>;

    if (
      typeof patch !== 'object' ||
      patch === null ||
      Array.isArray(patch) ||
      Object.keys(patch).length === 0
    ) {
      throw new BadRequestException(
        'Aucun paramètre de qualification à mettre à jour.',
      );
    }

    const allowed = new Set([
      'autoExclude',
      'gateCollection',
      'keepPolicy',
      'strongSignalCompetitor',
      'allowIndirectGeoKeep',
      'accentInsensitive',
      'weights',
      'thresholds',
      'geoReferenceTerms',
    ]);
    const issues: string[] = [];
    for (const key of Object.keys(patch)) {
      if (!allowed.has(key)) {
        issues.push(`Paramètre de qualification inconnu : « ${key} ».`);
      }
    }

    const next = {
      autoExclude: current.autoExclude,
      gateCollection: current.gateCollection,
      keepPolicy: 'REQUIRED_GATE',
      strongSignalCompetitor: current.strongSignalCompetitor,
      allowIndirectGeoKeep: current.allowIndirectGeoKeep,
      accentInsensitive: current.accentInsensitive,
      weights: { ...current.weights },
      thresholds: { ...current.thresholds },
      geoReferenceTerms: [...current.geoReferenceTerms],
    };

    const booleanFields = [
      'autoExclude',
      'gateCollection',
      'strongSignalCompetitor',
      'allowIndirectGeoKeep',
      'accentInsensitive',
    ] as const;
    for (const field of booleanFields) {
      if (field in patch) {
        const value = patch[field];
        if (typeof value !== 'boolean') {
          issues.push(`${field} doit être un booléen (true ou false).`);
        } else {
          next[field] = value;
        }
      }
    }

    if ('keepPolicy' in patch) {
      if (patch.keepPolicy !== 'REQUIRED_GATE') {
        issues.push(
          'keepPolicy est verrouillé sur « REQUIRED_GATE » et ne peut pas être modifié.',
        );
      }
    }

    if ('weights' in patch) {
      const weights = patch.weights;
      if (!isPlainObject(weights)) {
        issues.push('weights doit être un objet JSON.');
      } else {
        const keys = Object.keys(weights);
        if (keys.length === 0) {
          issues.push('weights ne peut pas être vide.');
        }
        for (const key of keys) {
          if (!['keyword', 'geo', 'competitor'].includes(key)) {
            issues.push(`Poids de qualification inconnu : « ${key} ».`);
          }
        }
        for (const key of ['keyword', 'geo', 'competitor'] as const) {
          if (!(key in weights)) continue;
          const value = weights[key];
          if (
            typeof value !== 'number' ||
            !Number.isFinite(value) ||
            value < 0 ||
            value > 1
          ) {
            issues.push(
              `weights.${key} doit être un nombre compris entre 0 et 1.`,
            );
          } else {
            next.weights[key] = value;
          }
        }
        if (
          next.weights.keyword + next.weights.geo + next.weights.competitor <=
          0
        ) {
          issues.push(
            'La somme des poids de qualification doit être strictement positive.',
          );
        }
      }
    }

    if ('thresholds' in patch) {
      const thresholds = patch.thresholds;
      if (!isPlainObject(thresholds)) {
        issues.push('thresholds doit être un objet JSON.');
      } else {
        const keys = Object.keys(thresholds);
        if (keys.length === 0) {
          issues.push('thresholds ne peut pas être vide.');
        }
        for (const key of keys) {
          if (key !== 'diagnosticRelevance') {
            issues.push(`Seuil de qualification inconnu : « ${key} ».`);
          }
        }
        if ('diagnosticRelevance' in thresholds) {
          const value = thresholds.diagnosticRelevance;
          if (
            typeof value !== 'number' ||
            !Number.isFinite(value) ||
            value < 0 ||
            value > 1
          ) {
            issues.push(
              'thresholds.diagnosticRelevance doit être un nombre compris entre 0 et 1.',
            );
          } else {
            next.thresholds.diagnosticRelevance = value;
          }
        }
      }
    }

    if ('geoReferenceTerms' in patch) {
      const terms = patch.geoReferenceTerms;
      if (!Array.isArray(terms) || terms.length === 0) {
        issues.push(
          'geoReferenceTerms doit être un tableau non vide de termes géographiques.',
        );
      } else if (terms.length > MAX_GEO_REFERENCE_TERMS) {
        issues.push(
          `geoReferenceTerms ne peut pas contenir plus de ${MAX_GEO_REFERENCE_TERMS} termes.`,
        );
      } else {
        const cleaned: string[] = [];
        let invalid = false;
        for (const entry of terms) {
          if (typeof entry !== 'string') {
            issues.push(
              'Chaque terme de geoReferenceTerms doit être une chaîne de caractères.',
            );
            invalid = true;
            continue;
          }
          const trimmed = entry.trim();
          if (trimmed.length === 0) {
            issues.push(
              'geoReferenceTerms ne peut pas contenir de terme vide.',
            );
            invalid = true;
            continue;
          }
          if (trimmed.length > 120) {
            issues.push(
              `Le terme géographique « ${trimmed.slice(0, 30)}… » dépasse 120 caractères.`,
            );
            invalid = true;
            continue;
          }
          cleaned.push(trimmed);
        }
        if (!invalid) {
          next.geoReferenceTerms = parseGeoReferenceTerms(cleaned);
        }
      }
    }

    if (issues.length > 0) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: issues.join(' '),
      });
    }

    const currentRaw = isPlainObject(current.rawConfig)
      ? { ...current.rawConfig }
      : {};
    const nextRaw: Record<string, unknown> = {
      ...currentRaw,
      schema_version: current.schemaVersion,
      auto_exclude: next.autoExclude,
      gate_collection: next.gateCollection,
      keep_policy: 'REQUIRED_GATE',
      strong_signal_competitor: next.strongSignalCompetitor,
      allow_indirect_geo_keep: next.allowIndirectGeoKeep,
      accent_insensitive: next.accentInsensitive,
      weights: {
        keyword: next.weights.keyword,
        geo: next.weights.geo,
        competitor: next.weights.competitor,
      },
      thresholds: {
        diagnostic_relevance: next.thresholds.diagnosticRelevance,
      },
      geo_reference_terms: next.geoReferenceTerms,
    };
    // Supprimer d'éventuelles clés camelCase héritées pour éviter deux sources.
    for (const camelKey of [
      'autoExclude',
      'gateCollection',
      'keepPolicy',
      'strongSignalCompetitor',
      'allowIndirectGeoKeep',
      'accentInsensitive',
      'geoReferenceTerms',
    ]) {
      delete nextRaw[camelKey];
    }

    await this.runMutation(projectId, async (tx) => {
      await tx.project.update({
        where: { id: projectId },
        data: { qualification_config: nextRaw as Prisma.InputJsonValue },
      });
      return null;
    });
    const updatedBundle = await this.qualification.loadProjectConfig(projectId);
    return this.serializeQualificationSettings(projectId, updatedBundle);
  }

  private serializeQualificationSettings(projectId: string, bundle: any) {
    const config = bundle.config;
    return {
      project_id: projectId,
      config_version: config.configVersion,
      config_hash: bundle.configHash,
      engine_version: config.engineVersion,
      schema_version: config.schemaVersion,
      autoExclude: config.autoExclude,
      gateCollection: config.gateCollection,
      keepPolicy: config.keepPolicy,
      strongSignalCompetitor: config.strongSignalCompetitor,
      allowIndirectGeoKeep: config.allowIndirectGeoKeep,
      accentInsensitive: config.accentInsensitive,
      weights: {
        keyword: config.weights.keyword,
        geo: config.weights.geo,
        competitor: config.weights.competitor,
      },
      thresholds: {
        diagnosticRelevance: config.thresholds.diagnosticRelevance,
      },
      geoReferenceTerms: config.geoReferenceTerms,
    };
  }

  // ---------------------------------------------------------------------
  // Configuration QCV
  // ---------------------------------------------------------------------

  async qcvSettings(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { qcv_config: true },
    });
    if (!project) {
      throw new NotFoundException(`Projet ${projectId} introuvable`);
    }
    return {
      project_id: projectId,
      ...normalizeQcvConfig(project.qcv_config),
    };
  }

  async updateQcvSettings(projectId: string, dto: UpdateQcvSettingsDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { qcv_config: true },
    });
    if (!project) {
      throw new NotFoundException(`Projet ${projectId} introuvable`);
    }

    const current = normalizeQcvConfig(project.qcv_config);
    const result = validateQcvConfigPatch(current, dto);
    if (!result.valid) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: result.issues.join(' '),
      });
    }

    const stored = toStoredQcvConfig(result.config);
    const existingRaw = isPlainObject(project.qcv_config)
      ? project.qcv_config
      : {};
    // Conserver d'éventuelles métadonnées inconnues sans écraser la config.
    const nextRaw: Record<string, unknown> = { ...existingRaw, ...stored };
    for (const camelKey of [
      'minIndependent',
      'allowSingleOfficial',
      'officialMinGrade',
      'minRelevance',
      'minExploitable',
    ]) {
      delete nextRaw[camelKey];
    }

    await this.prisma.project.update({
      where: { id: projectId },
      data: { qcv_config: nextRaw as Prisma.InputJsonValue },
    });

    return { project_id: projectId, ...result.config };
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

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
