/**
 * Service de lecture des signaux déterministes CRAAP V1 (P3).
 *
 * Seule couche autorisée à lire la base pour Currency/Relevance. Le calcul
 * lui-même reste dans `craap.engine.ts` (pur, testable sans base).
 *
 * Aucune écriture, aucun appel LLM, aucun endpoint. Le service n'est pas
 * encore déclaré dans un module : il sera branché en P5.
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CRAAP_DETERMINISTIC_RULESET_VERSION,
  CraapDeterministicResult,
  QualificationCandidate,
  computeCurrencyDimension,
  computeRelevanceDimension,
  selectCurrentQualification,
} from './craap.engine';
import { CURRENCY_PROFILES_VERSION } from './craap-currency-profiles';

export interface CraapDeterministicSignals {
  projectId: string;
  processedItemId: string;
  currency: CraapDeterministicResult;
  relevance: CraapDeterministicResult;
  /** Qualification effectivement utilisée par Relevance (null si aucune). */
  qualificationId: string | null;
  unknowns: string[];
  limitations: string[];
  rulesetVersion: string;
  currencyProfilesVersion: string;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

@Injectable()
export class CraapSignalsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Calcule Currency et Relevance d'un document d'un projet.
   * Lève `NotFoundException` si le document n'appartient pas au projet.
   */
  async computeSignals(
    projectId: string,
    processedItemId: string,
    referenceDate: Date = new Date(),
  ): Promise<CraapDeterministicSignals> {
    const item = await this.prisma.processedItem.findFirst({
      where: { id: processedItemId, project_id: projectId },
      select: {
        id: true,
        published_at: true,
        project: { select: { monitoring_type: true } },
      },
    });
    if (!item) {
      throw new NotFoundException(
        `Document ${processedItemId} introuvable pour le projet ${projectId}`,
      );
    }

    // Convention du service existant : la qualification courante n'est
    // remplacée par aucune autre (`superseded_by` vide), triée par date
    // d'évaluation puis identifiant décroissants.
    const rows = await this.prisma.documentQualification.findMany({
      where: { project_id: projectId, processed_item_id: processedItemId },
      select: {
        id: true,
        project_id: true,
        processed_item_id: true,
        decision: true,
        evaluated_at: true,
        _count: { select: { superseded_by: true } },
      },
      orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
    });

    const candidates: QualificationCandidate[] = rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      processedItemId: row.processed_item_id,
      decision: row.decision,
      evaluatedAt: row.evaluated_at,
      isSuperseded: (row._count?.superseded_by ?? 0) > 0,
    }));

    const current = selectCurrentQualification(candidates, projectId, processedItemId);

    const currency = computeCurrencyDimension({
      publishedAt: item.published_at,
      monitoringType: item.project?.monitoring_type ?? null,
      referenceDate,
    });
    const relevance = computeRelevanceDimension({ qualification: current });

    return {
      projectId,
      processedItemId,
      currency,
      relevance,
      qualificationId: relevance.qualificationId,
      unknowns: unique([...currency.unknowns, ...relevance.unknowns]),
      limitations: unique([...currency.limitations, ...relevance.limitations]),
      rulesetVersion: CRAAP_DETERMINISTIC_RULESET_VERSION,
      currencyProfilesVersion: CURRENCY_PROFILES_VERSION,
    };
  }
}
