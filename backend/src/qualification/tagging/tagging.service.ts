/**
 * Service d'étiquetage multi-dimensions (T-5.10, convention §3.4).
 *
 * Seul composant autorisé à écrire dans `ProjectTagDefinition` et
 * `InformationTag`. Il applique la règle **le LLM propose, le backend vérifie,
 * l'analyste valide** :
 *  - toute proposition passe par `validateTagProposal` (`tag-rules.ts`) ;
 *  - une valeur inconnue du projet est refusée si `requireDefinition` est vrai ;
 *  - un alias est résolu vers la valeur canonique de la définition ;
 *  - une étiquette proposée par le LLM ne peut jamais être `validated` ni
 *    porter le statut `VALIDE` (garanti aussi par les CHECK de la migration).
 *
 * Isolation multi-projets : la preuve est vérifiée (`id` + `project_id`) avant
 * toute écriture, et les FK composites de la base interdisent de rattacher une
 * étiquette à une preuve ou une définition d'un autre projet.
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  TagDimension,
  TagSource,
  TagTargetType,
} from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import {
  EvidenceOffsetsInput,
  ProjectTagDefinitionLike,
  TagProposalInput,
  TagValidationIssue,
  normalizeTagValue,
  validateEvidenceOffsets,
  validateTagProposal,
} from './tag-rules';
import { SYSTEM_TAG_DEFINITIONS } from './tag-defaults';

export interface TagDefinitionInput {
  dimension: TagDimension;
  value: string;
  aliases?: string[];
  description?: string | null;
  category?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

export interface TagProposal {
  dimension: TagDimension;
  tagValue: string;
  targetType?: TagTargetType | null;
  targetId?: string | null;
  confidence?: number;
  source?: TagSource;
  validated?: boolean;
  justification?: string | null;
}

export interface ProposeTagsOptions {
  /** Refuse une valeur qui n'est pas définie pour le projet. */
  requireDefinition?: boolean;
  /** Lève une exception au premier lot invalide (aucune écriture partielle). */
  strict?: boolean;
}

export interface RejectedTagProposal {
  proposal: TagProposal;
  issues: TagValidationIssue[];
}

export interface ProposeTagsResult {
  applied: any[];
  rejected: RejectedTagProposal[];
  /** Étiquettes protégées qu'une proposition LLM n'a pas écrasées. */
  skipped: any[];
}

/**
 * Provenance appliquée par le serveur. Elle dépend de la route appelée, jamais
 * d'une propriété du corps HTTP : `proposeTags` → `RULE` (proposition
 * automatique), `addAnalystTags` → `ANALYST` (ajout par un analyste).
 */
export type ProposalOrigin = 'RULE' | 'ANALYST';

/** Une étiquette déjà validée ou d'origine ANALYST/RULE n'est jamais écrasée par un rejeu automatique. */
function isProtectedTag(row: any): boolean {
  return (
    row?.validated === true ||
    row?.source === TagSource.ANALYST ||
    row?.source === TagSource.RULE
  );
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as any).code === 'P2002');
}

@Injectable()
export class TaggingService {
  constructor(private readonly prisma: PrismaService) {}

  // ── Définitions par projet ────────────────────────────────────────────────

  /** Amorce les valeurs de base de la convention (idempotent). */
  async seedSystemDefinitions(projectId: string) {
    await this.assertProject(projectId);
    const data = SYSTEM_TAG_DEFINITIONS.map((definition) => ({
      project_id: projectId,
      dimension: definition.dimension,
      value: definition.value,
      normalized_value: normalizeTagValue(definition.value),
      aliases: [] as string[],
      description: null,
      category: definition.category ?? null,
      is_active: true,
      is_system: true,
      sort_order: definition.sortOrder ?? 0,
    }));
    const result = await this.prisma.projectTagDefinition.createMany({
      data,
      skipDuplicates: true,
    });
    return { seeded: result.count, total: data.length };
  }

  async listDefinitions(projectId: string, dimension?: TagDimension) {
    await this.assertProject(projectId);
    return this.prisma.projectTagDefinition.findMany({
      where: { project_id: projectId, ...(dimension ? { dimension } : {}) },
      orderBy: [{ dimension: 'asc' }, { sort_order: 'asc' }, { value: 'asc' }],
    });
  }

  /** Crée ou met à jour une définition (une valeur système n'est jamais écrasée). */
  async upsertDefinition(projectId: string, input: TagDefinitionInput) {
    await this.assertProject(projectId);
    const value = String(input?.value ?? '').trim();
    if (!value) {
      throw new BadRequestException(
        "La valeur d'une définition ne peut pas être vide.",
      );
    }
    if (!Object.values(TagDimension).includes(input.dimension)) {
      throw new BadRequestException('Dimension inconnue.');
    }
    const normalized = normalizeTagValue(value);

    const existing = await this.prisma.projectTagDefinition.findUnique({
      where: {
        project_id_dimension_normalized_value: {
          project_id: projectId,
          dimension: input.dimension,
          normalized_value: normalized,
        },
      },
    });

    if (existing) {
      // On ne modifie jamais la valeur canonique ni le marqueur système.
      return this.prisma.projectTagDefinition.update({
        where: { id: existing.id },
        data: {
          ...(input.aliases !== undefined ? { aliases: input.aliases } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.isActive !== undefined ? { is_active: input.isActive } : {}),
          ...(input.sortOrder !== undefined
            ? { sort_order: input.sortOrder }
            : {}),
        },
      });
    }

    return this.prisma.projectTagDefinition.create({
      data: {
        project_id: projectId,
        dimension: input.dimension,
        value,
        normalized_value: normalized,
        aliases: input.aliases ?? [],
        description: input.description ?? null,
        category: input.category ?? null,
        is_active: input.isActive ?? true,
        is_system: false,
        sort_order: input.sortOrder ?? 0,
      },
    });
  }

  /** Supprime une définition personnalisée (les valeurs système sont protégées). */
  async deleteDefinition(projectId: string, definitionId: string) {
    const definition = await this.prisma.projectTagDefinition.findFirst({
      where: { id: definitionId, project_id: projectId },
    });
    if (!definition) {
      throw new NotFoundException('Définition introuvable pour ce projet.');
    }
    if (definition.is_system) {
      throw new BadRequestException(
        'Une valeur fournie par la convention ne peut pas être supprimée.',
      );
    }
    await this.prisma.projectTagDefinition.delete({
      where: { id: definition.id },
    });
    return { deleted: true };
  }

  // ── Étiquettes d'une preuve ───────────────────────────────────────────────

  async listTags(projectId: string, evidenceId?: string) {
    await this.assertProject(projectId);
    return this.prisma.informationTag.findMany({
      where: {
        project_id: projectId,
        ...(evidenceId ? { evidence_id: evidenceId } : {}),
      },
      orderBy: [{ dimension: 'asc' }, { created_at: 'asc' }],
    });
  }

  /**
   * Proposition automatique (moteur, P9). Écrit **toujours** `source = RULE`
   * et `validated = false`, quel que soit le contenu des objets reçus.
   */
  async proposeTags(
    projectId: string,
    evidenceId: string,
    proposals: TagProposal[],
    options: ProposeTagsOptions = {},
  ): Promise<ProposeTagsResult> {
    return this.writeProposals(projectId, evidenceId, proposals, options, 'RULE');
  }

  /**
   * Ajout d'étiquettes par un analyste. Écrit **toujours** `source = ANALYST`
   * et `validated = false` : ajouter n'est jamais valider.
   */
  async addAnalystTags(
    projectId: string,
    evidenceId: string,
    proposals: TagProposal[],
    options: ProposeTagsOptions = {},
  ): Promise<ProposeTagsResult> {
    return this.writeProposals(
      projectId,
      evidenceId,
      proposals,
      options,
      'ANALYST',
    );
  }

  /**
   * Cœur commun : valide puis persiste un lot de propositions d'étiquettes
   * pour une preuve. Aucune proposition invalide n'est écrite ; en mode
   * `strict` le lot entier est refusé avant la moindre écriture.
   *
   * `origin` est un paramètre interne : `proposal.source` et
   * `proposal.validated` ne sont jamais lus.
   */
  private async writeProposals(
    projectId: string,
    evidenceId: string,
    proposals: TagProposal[],
    options: ProposeTagsOptions,
    origin: ProposalOrigin,
  ): Promise<ProposeTagsResult> {
    const evidence = await this.prisma.evidence.findFirst({
      where: { id: evidenceId, project_id: projectId },
      select: { id: true },
    });
    if (!evidence) {
      throw new NotFoundException(
        'Preuve introuvable pour ce projet (isolation multi-projets).',
      );
    }

    const definitions = await this.prisma.projectTagDefinition.findMany({
      where: { project_id: projectId },
    });
    const definitionLikes: ProjectTagDefinitionLike[] = definitions.map(
      (definition) => ({
        id: definition.id,
        projectId: definition.project_id,
        dimension: definition.dimension,
        value: definition.value,
        normalizedValue: definition.normalized_value,
        aliases: definition.aliases,
        isActive: definition.is_active,
      }),
    );

    const valid: Array<Record<string, any>> = [];
    const rejected: RejectedTagProposal[] = [];

    for (const proposal of proposals ?? []) {
      const validation = validateTagProposal(proposal as TagProposalInput, {
        projectId,
        definitions: definitionLikes,
        requireDefinition: options.requireDefinition ?? false,
      });
      if (!validation.valid) {
        rejected.push({ proposal, issues: validation.issues });
        continue;
      }
      // Provenance imposée par la route : la valeur du corps est ignorée.
      const source =
        origin === 'ANALYST' ? TagSource.ANALYST : TagSource.RULE;
      const definitionId = validation.definition?.id ?? null;
      valid.push({
        project_id: projectId,
        evidence_id: evidenceId,
        dimension: proposal.dimension,
        tag_value: validation.canonicalValue ?? proposal.tagValue.trim(),
        target_type: proposal.targetType ?? null,
        target_id: String(proposal.targetId ?? '').trim(),
        confidence: proposal.confidence ?? 0,
        source,
        justification: proposal.justification ?? null,
        // Aucune route de proposition ne produit une validation. Seul
        // `setTagValidation` écrit `validated = true`.
        validated: false,
        definition_id: definitionId,
      });
    }

    if (options.strict && rejected.length > 0) {
      throw new BadRequestException({
        message: 'Au moins une étiquette est invalide : lot refusé.',
        rejected,
      });
    }

    const applied: any[] = [];
    const skipped: any[] = [];

    // Écriture groupée dans une transaction interactive : les rejeux
    // concurrents ne peuvent plus laisser un lot partiellement écrit.
    // En cas de collision P2002 (concurrence entre deux lots), on relit les
    // clés naturelles hors transaction (la transaction avortée ne peut plus
    // lire) puis on ne réessaie que les lignes non protégées.
    let pending = [...valid];
    for (let attempt = 0; attempt < 3 && pending.length > 0; attempt++) {
      const batchApplied: any[] = [];
      const batchSkipped: any[] = [];
      try {
        await this.prisma.$transaction(async (tx: any) => {
          for (const row of pending) {
            const where = {
              evidence_id_dimension_tag_value_target_id: {
                evidence_id: row.evidence_id,
                dimension: row.dimension,
                tag_value: row.tag_value,
                target_id: row.target_id,
              },
            };
            const existing = await tx.informationTag.findUnique({ where });

            if (existing) {
              // protection ANALYST / RULE / validated : aussi bien face à un
              // rejeu LLM que face au proposal RULE automatique P9.
              if (
                isProtectedTag(existing) &&
                (row.source === TagSource.LLM || row.source === TagSource.RULE)
              ) {
                batchSkipped.push(existing);
                continue;
              }
              batchApplied.push(
                await tx.informationTag.update({
                  where,
                  data: {
                    target_type: row.target_type,
                    confidence: row.confidence,
                    source: row.source,
                    justification: row.justification,
                    validated: existing.validated || row.validated,
                    definition_id: row.definition_id ?? existing.definition_id,
                  },
                }),
              );
            } else {
              batchApplied.push(
                await tx.informationTag.create({ data: row as any }),
              );
            }
          }
        });
        applied.push(...batchApplied);
        skipped.push(...batchSkipped);
        pending = [];
      } catch (error) {
        if (!isPrismaUniqueViolation(error) || attempt === 2) {
          throw error;
        }
        const nowExisting = await this.prisma.informationTag.findMany({
          where: {
            evidence_id: evidenceId,
            OR: pending.map((row) => ({
              dimension: row.dimension,
              tag_value: row.tag_value,
              target_id: row.target_id,
            })),
          },
        });
        const existingByKey = new Map(
          nowExisting.map((row: any) => [
            `${row.dimension}|${row.tag_value}|${row.target_id}`,
            row,
          ]),
        );
        const nextPending: typeof valid = [];
        for (const row of pending) {
          const existing = existingByKey.get(
            `${row.dimension}|${row.tag_value}|${row.target_id}`,
          );
          if (!existing) {
            nextPending.push(row);
          } else if (isProtectedTag(existing)) {
            batchSkipped.push(existing);
          } else {
            nextPending.push(row);
          }
        }
        skipped.push(...batchSkipped);
        pending = nextPending;
      }
    }

    return { applied, rejected, skipped };
  }

  /**
   * Validation par l'analyste. Une étiquette `LLM` validée devient `ANALYST`
   * pour satisfaire le CHECK `llm_cannot_validate` ; la provenance d'origine
   * reste lisible dans `justification`/`created_at`.
   */
  async setTagValidation(
    projectId: string,
    tagId: string,
    validated: boolean,
  ) {
    const tag = await this.prisma.informationTag.findFirst({
      where: { id: tagId, project_id: projectId },
    });
    if (!tag) {
      throw new NotFoundException('Étiquette introuvable pour ce projet.');
    }
    return this.prisma.informationTag.update({
      where: { id: tag.id },
      data: {
        validated,
        source:
          validated && tag.source === TagSource.LLM
            ? TagSource.ANALYST
            : tag.source,
      },
    });
  }

  /** Retire une étiquette d'une preuve (isolation projet vérifiée). */
  async deleteTag(projectId: string, tagId: string) {
    const tag = await this.prisma.informationTag.findFirst({
      where: { id: tagId, project_id: projectId },
    });
    if (!tag) {
      throw new NotFoundException('Étiquette introuvable pour ce projet.');
    }
    await this.prisma.informationTag.delete({ where: { id: tag.id } });
    return { deleted: true, tag_id: tag.id, evidence_id: tag.evidence_id };
  }

  // ── Localisation vérifiée de la preuve ────────────────────────────────────

  /**
   * Persiste les offsets d'une citation déjà vérifiée. Aucune page n'est
   * inventée : `pageNumber` reste `null` si l'extracteur ne la fournit pas.
   */
  async setEvidenceOffsets(
    projectId: string,
    evidenceId: string,
    offsets: EvidenceOffsetsInput,
  ) {
    const result = validateEvidenceOffsets(offsets);
    if (!result.valid) {
      throw new BadRequestException({
        message: 'Offsets de preuve invalides.',
        issues: result.issues,
      });
    }
    const evidence = await this.prisma.evidence.findFirst({
      where: { id: evidenceId, project_id: projectId },
      select: { id: true },
    });
    if (!evidence) {
      throw new NotFoundException(
        'Preuve introuvable pour ce projet (isolation multi-projets).',
      );
    }
    return this.prisma.evidence.update({
      where: { id: evidence.id },
      data: {
        paragraph_index: result.offsets.paragraphIndex,
        char_start: result.offsets.charStart,
        char_end: result.offsets.charEnd,
        page_number: result.offsets.pageNumber,
      },
    });
  }

  private async assertProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException('Projet introuvable.');
    }
  }
}
