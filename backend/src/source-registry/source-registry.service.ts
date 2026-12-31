import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  normalizeQcvConfig,
  type QcvConfig,
} from '../common/qcv-config';

export type { QcvConfig } from '../common/qcv-config';

/** Barème unique et traçable : aucune note n'est inventée par le LLM. */
export const GRADE_SCORES: Record<string, number> = {
  A: 0.9,
  B: 0.75,
  C: 0.6,
  D: 0.4,
  E: 0.2,
  UNKNOWN: 0.5,
};

export const VALID_GRADES = ['A', 'B', 'C', 'D', 'E'] as const;

export interface SourceResolution {
  domain: string | null;
  grade: string;
  score: number;
  registry_id: string | null;
  version: number | null;
  category: string | null;
  is_official: boolean;
  justification: string | null;
  evaluated_at: Date | null;
}

export interface UpsertSourceInput {
  domain: string;
  name: string;
  category?: string;
  reliability_grade: string;
  authority?: string;
  expertise?: string;
  justification: string;
  is_official?: boolean;
}

export interface OverrideSourceInput {
  reliability_grade?: string;
  reliability_score?: number;
  justification?: string;
}

export interface AdmiraltyInput {
  sourceName: string;
  reliability: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  credibility: 1 | 2 | 3 | 4 | 5 | 6;
  rationale: string;
  userId: string;
}

@Injectable()
export class SourceRegistryService {
  constructor(private readonly prisma: PrismaService) {}

  async listAdmiralty(projectId: string) {
    return this.prisma.sourceReliability.findMany({ where: { project_id: projectId }, orderBy: { source_name: 'asc' } });
  }

  async evaluateAdmiralty(projectId: string, input: AdmiraltyInput) {
    const sourceName = this.normalizeDomain(input.sourceName) ?? input.sourceName.trim().toLowerCase();
    if (!sourceName) throw new BadRequestException('Nom de source requis.');
    if (!['A', 'B', 'C', 'D', 'E', 'F'].includes(input.reliability)) throw new BadRequestException('Fiabilité attendue : A à F.');
    if (!Number.isInteger(input.credibility) || input.credibility < 1 || input.credibility > 6) throw new BadRequestException('Crédibilité attendue : 1 à 6.');
    if (!input.rationale?.trim() || input.rationale.trim().length < 10) throw new BadRequestException('Ajoutez une justification (10 caractères minimum).');
    return this.prisma.sourceReliability.upsert({
      where: { project_id_source_name: { project_id: projectId, source_name: sourceName } },
      create: { project_id: projectId, source_name: sourceName, reliability: input.reliability, credibility: input.credibility, rationale: input.rationale.trim(), evaluated_by: input.userId },
      update: { reliability: input.reliability, credibility: input.credibility, rationale: input.rationale.trim(), evaluated_by: input.userId, evaluated_at: new Date() },
    });
  }

  /** Extrait un domaine normalisé (sans `www.`) d'une URL ou d'un domaine. */
  normalizeDomain(input?: string | null): string | null {
    if (!input) return null;
    const raw = String(input).trim().toLowerCase();
    if (!raw) return null;
    try {
      const url = raw.includes('://') ? new URL(raw) : new URL(`https://${raw}`);
      return url.hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return null;
    }
  }

  private assertGrade(grade: string) {
    if (!VALID_GRADES.includes(grade as any)) {
      throw new BadRequestException(
        `Note invalide « ${grade} » : attendu A, B, C, D ou E.`,
      );
    }
  }

  private assertJustification(justification?: string) {
    if (!justification || justification.trim().length < 20) {
      throw new BadRequestException(
        'Une note A–E doit être justifiée (au moins 20 caractères) pour être traçable.',
      );
    }
  }

  /**
   * Résout la fiabilité d'une source pour une analyse donnée.
   * Priorité : override du projet → registre global → UNKNOWN explicite.
   * Ne lève jamais d'exception : une source inconnue reste UNKNOWN (0.5).
   */
  async resolveForUrl(
    urlOrDomain: string | null | undefined,
    projectId?: string | null,
  ): Promise<SourceResolution> {
    const domain = this.normalizeDomain(urlOrDomain);
    if (!domain) {
      return {
        domain: null,
        grade: 'UNKNOWN',
        score: GRADE_SCORES.UNKNOWN,
        registry_id: null,
        version: null,
        category: null,
        is_official: false,
        justification: null,
        evaluated_at: null,
      };
    }

    const source = await this.prisma.sourceRegistry.findUnique({
      where: { domain },
    });
    if (!source) {
      return {
        domain,
        grade: 'UNKNOWN',
        score: GRADE_SCORES.UNKNOWN,
        registry_id: null,
        version: null,
        category: null,
        is_official: false,
        justification: null,
        evaluated_at: null,
      };
    }

    let grade = source.reliability_grade;
    let score = source.reliability_score;

    if (projectId) {
      const override = await this.prisma.projectSourceOverride.findUnique({
        where: {
          project_id_source_registry_id: {
            project_id: projectId,
            source_registry_id: source.id,
          },
        },
      });
      if (override) {
        if (override.reliability_grade) {
          this.assertGrade(override.reliability_grade);
          grade = override.reliability_grade;
        }
        score =
          override.reliability_score ??
          GRADE_SCORES[grade] ??
          GRADE_SCORES.UNKNOWN;
      }
    }

    return {
      domain,
      grade,
      score: score ?? GRADE_SCORES.UNKNOWN,
      registry_id: source.id,
      version: source.version,
      category: source.category,
      is_official: source.is_official,
      justification: source.justification,
      evaluated_at: source.last_evaluated_at,
    };
  }

  /** Configuration QCV complète du projet, avec repli sur les défauts historiques. */
  async getQcvConfig(projectId?: string | null): Promise<QcvConfig> {
    let config: unknown = null;
    if (projectId) {
      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { qcv_config: true },
      });
      config = project?.qcv_config ?? null;
    }
    return normalizeQcvConfig(config);
  }

  /** Nombre minimal de sources indépendantes applicable à ce projet. */
  async minIndependentFor(projectId?: string | null): Promise<number> {
    return (await this.getQcvConfig(projectId)).minIndependent;
  }

  async list() {
    return this.prisma.sourceRegistry.findMany({
      orderBy: [{ reliability_grade: 'asc' }, { name: 'asc' }],
    });
  }

  async getByDomain(domainInput: string) {
    const domain = this.normalizeDomain(domainInput);
    if (!domain) throw new BadRequestException('Domaine invalide.');
    const source = await this.prisma.sourceRegistry.findUnique({
      where: { domain },
      include: { history: { orderBy: { version: 'desc' } } },
    });
    if (!source) {
      throw new NotFoundException(`Source inconnue : ${domain}`);
    }
    return source;
  }

  /**
   * Crée ou met à jour une source. Toute modification de note incrémente
   * `version` et conserve l'ancienne valeur dans SourceRegistryHistory.
   */
  async upsert(input: UpsertSourceInput) {
    const domain = this.normalizeDomain(input.domain);
    if (!domain) throw new BadRequestException('Domaine invalide.');
    const grade = (input.reliability_grade || '').toUpperCase();
    this.assertGrade(grade);
    this.assertJustification(input.justification);

    const existing = await this.prisma.sourceRegistry.findUnique({
      where: { domain },
    });
    const score = GRADE_SCORES[grade];
    const isOfficial =
      input.is_official ?? (input.category === 'OFFICIAL');

    if (!existing) {
      return this.prisma.sourceRegistry.create({
        data: {
          domain,
          name: input.name || domain,
          category: (input.category as any) || 'OTHER',
          reliability_grade: grade,
          reliability_score: score,
          authority: input.authority || null,
          expertise: input.expertise || null,
          justification: input.justification.trim(),
          is_official: isOfficial,
          version: 1,
          history: {
            create: {
              version: 1,
              reliability_grade: grade,
              reliability_score: score,
              justification: input.justification.trim(),
            },
          },
        },
        include: { history: true },
      });
    }

    const unchanged =
      existing.reliability_grade === grade &&
      existing.reliability_score === score &&
      existing.justification === input.justification.trim() &&
      (!input.category || existing.category === input.category);

    if (unchanged) return existing;

    const nextVersion = existing.version + 1;
    return this.prisma.sourceRegistry.update({
      where: { id: existing.id },
      data: {
        name: input.name || existing.name,
        category: (input.category as any) || existing.category,
        reliability_grade: grade,
        reliability_score: score,
        authority: input.authority ?? existing.authority,
        expertise: input.expertise ?? existing.expertise,
        justification: input.justification.trim(),
        is_official:
          input.is_official ??
          (input.category ? input.category === 'OFFICIAL' : existing.is_official),
        version: nextVersion,
        last_evaluated_at: new Date(),
        history: {
          create: {
            version: nextVersion,
            reliability_grade: grade,
            reliability_score: score,
            justification: input.justification.trim(),
          },
        },
      },
      include: { history: { orderBy: { version: 'desc' } } },
    });
  }

  async setOverride(
    projectId: string,
    domainInput: string,
    input: OverrideSourceInput,
  ) {
    const domain = this.normalizeDomain(domainInput);
    if (!domain) throw new BadRequestException('Domaine invalide.');
    const source = await this.prisma.sourceRegistry.findUnique({
      where: { domain },
    });
    if (!source) throw new NotFoundException(`Source inconnue : ${domain}`);

    const grade = input.reliability_grade
      ? input.reliability_grade.toUpperCase()
      : source.reliability_grade;
    this.assertGrade(grade);
    this.assertJustification(input.justification);

    const score = input.reliability_score ?? GRADE_SCORES[grade];

    return this.prisma.projectSourceOverride.upsert({
      where: {
        project_id_source_registry_id: {
          project_id: projectId,
          source_registry_id: source.id,
        },
      },
      create: {
        project_id: projectId,
        source_registry_id: source.id,
        reliability_grade: grade,
        reliability_score: score,
        justification: input.justification!.trim(),
      },
      update: {
        reliability_grade: grade,
        reliability_score: score,
        justification: input.justification!.trim(),
      },
    });
  }

  async getOverride(projectId: string, domainInput: string) {
    const domain = this.normalizeDomain(domainInput);
    if (!domain) throw new BadRequestException('Domaine invalide.');
    const source = await this.prisma.sourceRegistry.findUnique({
      where: { domain },
    });
    if (!source) throw new NotFoundException(`Source inconnue : ${domain}`);
    return this.prisma.projectSourceOverride.findUnique({
      where: {
        project_id_source_registry_id: {
          project_id: projectId,
          source_registry_id: source.id,
        },
      },
    });
  }
}
