/**
 * Pont d'étiquetage P9 automatique après persistance des `Evidence` (B2).
 *
 * Contract :
 *  - strictement isolé par projet (`project_id` scellé par le job) ;
 *  - idempotent : les étiquettes déjà présentes ne sont jamais réécrites,
 *    ce qui protège les tags `ANALYST`, `RULE` et `validated` ;
 *  - non bloquant : toute erreur est tracée et avalée, l'`Evidence` et la QCV
 *    restent intactes ;
 *  - aucune auto-validation : `proposeDeterministicTags` produit toujours
 *    `source=RULE`, `validated=false`, sans `ATTACHMENT` ni statut `VALIDE`.
 *
 * Le service réutilise `TaggingService` (seul écrivain autorisé de
 * `InformationTag`) et `proposeDeterministicTags` (module pur B1).
 */
import { Injectable, Logger } from '@nestjs/common';
import { describeConnectorError } from '../../common/sanitize-error';
import { PrismaService } from '../../prisma/prisma.service';
import {
  EvidenceTagCandidate,
  proposeDeterministicTags,
} from './evidence-tag-proposer';
import { ProjectTagDefinitionLike } from './tag-rules';
import { TaggingService } from './tagging.service';

export interface EvidenceTaggingBridgeResult {
  evidences: number;
  proposed: number;
  applied: number;
  skipped: number;
  rejected: number;
  failed: number;
}

@Injectable()
export class EvidenceTaggingBridgeService {
  private readonly logger = new Logger(EvidenceTaggingBridgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tagging: TaggingService,
  ) {}

  async tagPersistedEvidence(
    projectId: string,
    evidenceIds: string[],
  ): Promise<EvidenceTaggingBridgeResult> {
    const result: EvidenceTaggingBridgeResult = {
      evidences: 0,
      proposed: 0,
      applied: 0,
      skipped: 0,
      rejected: 0,
      failed: 0,
    };
    const uniqueIds = [...new Set(evidenceIds.filter(Boolean))];
    if (uniqueIds.length === 0) return result;

    try {
      // Amorçage idempotent des définitions système (aucune valeur inventée).
      await this.tagging.seedSystemDefinitions(projectId);
    } catch (error) {
      this.logger.warn(
        `[P9] amorçage des définitions impossible pour ${projectId} : ${describeConnectorError(error, { projectId })}`,
      );
      return result;
    }

    const evidenceRows = await this.prisma.evidence.findMany({
      where: { project_id: projectId, id: { in: uniqueIds } },
      select: {
        id: true,
        polarity: true,
        reliability_grade: true,
        is_official: true,
        source_category: true,
        claim: true,
        quote: true,
        paragraph_index: true,
        verified: true,
      },
    });
    result.evidences = evidenceRows.length;
    if (evidenceRows.length === 0) return result;

    const definitionRows = await this.prisma.projectTagDefinition.findMany({
      where: { project_id: projectId },
    });
    const definitions: ProjectTagDefinitionLike[] = definitionRows.map((d) => ({
      id: d.id,
      projectId: d.project_id,
      dimension: d.dimension,
      value: d.value,
      normalizedValue: d.normalized_value,
      aliases: d.aliases,
      isActive: d.is_active,
    }));

    // Clés naturelles déjà persistées : ne jamais écraser un tag existant
    // (notamment ANALYST, RULE ou validated par un analyste).
    const existingRows = await this.prisma.informationTag.findMany({
      where: {
        project_id: projectId,
        evidence_id: { in: evidenceRows.map((e) => e.id) },
      },
      select: {
        evidence_id: true,
        dimension: true,
        tag_value: true,
        target_id: true,
      },
    });
    const existingKeys = new Set(
      existingRows.map(
        (row) => `${row.evidence_id}|${row.dimension}|${row.tag_value}|${row.target_id}`,
      ),
    );

    for (const evidence of evidenceRows) {
      try {
        const all = proposeDeterministicTags(
          projectId,
          evidence as EvidenceTagCandidate,
          definitions,
        );
        const remaining = all.filter(
          (proposal) =>
            !existingKeys.has(
              `${evidence.id}|${proposal.dimension}|${proposal.tagValue}|${String(proposal.targetId ?? '').trim()}`,
            ),
        );
        result.skipped += all.length - remaining.length;
        if (remaining.length === 0) continue;

        const outcome = await this.tagging.proposeTags(
          projectId,
          evidence.id,
          remaining,
          { strict: false, requireDefinition: true },
        );
        result.proposed += remaining.length;
        result.applied += outcome.applied.length;
        result.skipped += outcome.skipped.length;
        result.rejected += outcome.rejected.length;
        for (const applied of outcome.applied as Array<Record<string, any>>) {
          existingKeys.add(
            `${applied.evidence_id}|${applied.dimension}|${applied.tag_value}|${applied.target_id}`,
          );
        }
      } catch (error) {
        result.failed++;
        this.logger.warn(
          `[P9] tagging automatique échoué pour ${evidence.id} : ${describeConnectorError(error, { projectId })}`,
        );
      }
    }

    return result;
  }
}
