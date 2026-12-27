/**
 * Pont d'intégration CRAAP V1 dans le pipeline automatique (A1 / A2).
 *
 * Ce service est le SEUL nouveau point d'entrée entre le pipeline et CRAAP :
 * il réutilise exclusivement `CraapSignalsService.computeSignals` et
 * `CraapService.createEvaluation` / `getEffectiveEvaluation`. Aucune règle
 * CRAAP n'est réimplémentée, aucun score n'est inventé, aucun moteur gelé
 * n'est modifié.
 *
 * A1 — après qualification automatique : construit un payload 5 dimensions à
 * partir des signaux déterministes (Currency/Relevance) et laisse les trois
 * autres dimensions en `UNKNOWN` avec une justification explicite. L'acteur
 * est le propriétaire du projet résolu en base (RBAC existant conservé, aucun
 * acteur fictif). L'idempotence repose sur `input_fingerprint` + advisory lock
 * déjà présents dans `CraapService`.
 *
 * A2 — lecture contextuelle : résout l'évaluation EFFECTIVE (chaîne de reviews
 * A9/C2), jamais `latest`, et renvoie un indice informatif borné. Une
 * évaluation absente, rejetée ou non validée n'est jamais interprétée comme
 * une condamnation du document : l'incertitude est représentée explicitement.
 */
import { Injectable, Logger } from '@nestjs/common';
import { describeConnectorError } from '../../common/sanitize-error';
import { PrismaService } from '../../prisma/prisma.service';
import { CraapService } from './craap.service';
import {
  CraapDeterministicSignals,
  CraapSignalsService,
} from './craap.signals.service';
import {
  CRAAP_DIMENSIONS,
  CraapDimensionInput,
  CraapDimensionName,
  CraapEffectiveStateValue,
} from './craap.types';

const UNKNOWN_RATIONALE =
  "Dimension non évaluée par le calcul automatique CRAAP V1 déterministe : aucune règle validée ni évaluation humaine disponible. Incertitude conservée (UNKNOWN), aucun score inventé.";

export interface CraapBridgeEvaluationResult {
  created: boolean;
  evaluationId?: string;
  skippedReason?: 'OWNER_MISSING';
}

export interface CraapContextHint {
  processedItemId: string;
  /** État effectif A9/C2 : NO_REVIEWS | VALIDATED | REJECTED | CORRECTED. */
  state: CraapEffectiveStateValue;
  /** Dimensions restées UNKNOWN dans l'évaluation effective. */
  unknownDimensions: CraapDimensionName[];
  /** Limites signalées (bornées, informatives). */
  limitations: string[];
  /** Vrai tant qu'aucune review humaine n'a résolu l'évaluation. */
  uncertainty: boolean;
  /** Problème de résolution A9/C2, le cas échéant (jamais masqué). */
  resolutionIssue?: string;
}

function toDimensionInput(result: CraapDeterministicSignals['currency']): CraapDimensionInput {
  return {
    status: result.status,
    score: result.score,
    rationale: result.rationale,
    origin: 'RULE',
  };
}

function unknownDimension(name: CraapDimensionName): CraapDimensionInput {
  return {
    status: 'UNKNOWN',
    score: null,
    rationale: `${name}: ${UNKNOWN_RATIONALE}`,
    origin: 'RULE',
  };
}

function compactNote(value: unknown, max = 160): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim().slice(0, max);
  return text || null;
}

@Injectable()
export class CraapPipelineBridgeService {
  private readonly logger = new Logger(CraapPipelineBridgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly signals: CraapSignalsService,
    private readonly craap: CraapService,
  ) {}

  /** Résout le propriétaire du projet : jamais d'UUID fictif ni de contournement RBAC. */
  /**
   * Acteur légitime pour un projet : propriétaire individuel, ou à défaut
   * propriétaire actif de l'organisation (POLICY-01 / RBAC existant).
   * Aucun UUID fictif ni contournement des contrôles d'accès.
   */
  private async resolveOwnerUserId(projectId: string): Promise<string | null> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { owner_user_id: true, organisation_id: true },
    });
    const owner = project?.owner_user_id?.trim();
    if (owner) return owner;

    if (project?.organisation_id) {
      const orgOwner = await this.prisma.membreOrganisation.findFirst({
        where: {
          organisation_id: project.organisation_id,
          role: 'PROPRIETAIRE',
          statut: 'ACTIF',
        },
        select: { user_id: true },
      });
      return orgOwner?.user_id?.trim() || null;
    }
    return null;
  }

  /**
   * A1 — calcul automatique après qualification persistée.
   * Ne lève pas : le pont est non bloquant (l'appelant trace l'échec).
   * Une erreur d'isolation (NotFoundException/ForbiddenException) est
   * remontée à l'appelant pour journalisation, sans aucune écriture hors périmètre.
   */
  async evaluateAfterQualification(
    projectId: string,
    processedItemId: string,
    actorUserId?: string,
  ): Promise<CraapBridgeEvaluationResult> {
    const ownerUserId = actorUserId?.trim() || (await this.resolveOwnerUserId(projectId));
    if (!ownerUserId) {
      this.logger.warn(
        `[CRAAP] propriétaire absent pour le projet ${projectId} : évaluation automatique ignorée (aucun acteur fictif).`,
      );
      return { created: false, skippedReason: 'OWNER_MISSING' };
    }

    const signals = await this.signals.computeSignals(projectId, processedItemId);
    const payload = {
      projectId,
      processedItemId,
      qualificationId: signals.qualificationId,
      currency: toDimensionInput(signals.currency),
      relevance: toDimensionInput(signals.relevance),
      authority: unknownDimension('authority'),
      accuracy: unknownDimension('accuracy'),
      purpose: unknownDimension('purpose'),
      unknowns: [
        ...signals.unknowns,
        'Authority, Accuracy et Purpose non évalués par le calcul automatique V1.',
      ],
      limitations: [
        ...signals.limitations,
        'Évaluation proposée automatiquement : aucune review humaine enregistrée.',
      ],
      rulesetVersion: signals.rulesetVersion,
    };

    const result = await this.craap.createEvaluation(payload, ownerUserId);
    return {
      created: result.created,
      evaluationId: (result.evaluation as { id?: string } | null)?.id,
    };
  }

  /**
   * A2 — verdict EFFECTIF en lecture seule pour le contexte d'enrichissement.
   * Réutilise `getEffectiveEvaluation` (RBAC + résolution de la chaîne de reviews),
   * sans dupliquer la logique A9/C2. Retourne `null` si aucune lecture possible.
   * Aucun score numérique n'est exposé : uniquement des statuts et des limites
   * textuelles non normatives.
   */
  async getEffectiveContextHint(
    projectId: string,
    processedItemId: string,
  ): Promise<CraapContextHint | null> {
    const ownerUserId = await this.resolveOwnerUserId(projectId);
    if (!ownerUserId) return null;

    try {
      const effective = await this.craap.getEffectiveEvaluation(
        projectId,
        processedItemId,
        ownerUserId,
      );
      const row = effective.effectiveEvaluation as Record<string, any> | null;
      const unknownDimensions: CraapDimensionName[] = [];
      const limitations: string[] = [];

      if (row && typeof row === 'object') {
        for (const name of CRAAP_DIMENSIONS) {
          if (row[`${name}_status`] === 'UNKNOWN') {
            unknownDimensions.push(name);
          }
        }
        if (Array.isArray(row.limitations)) {
          for (const item of row.limitations.slice(0, 3)) {
            const note = compactNote(item);
            if (note && !limitations.includes(note)) limitations.push(note);
          }
        }
      }

      const resolutionIssue = compactNote(effective.resolutionIssue, 120) ?? undefined;
      return {
        processedItemId,
        state: effective.state,
        unknownDimensions,
        limitations,
        uncertainty:
          !row ||
          effective.state === 'NO_REVIEWS' ||
          effective.state === 'REJECTED' ||
          Boolean(effective.resolutionIssue),
        ...(resolutionIssue ? { resolutionIssue } : {}),
      };
    } catch (error) {
      this.logger.warn(
        `[CRAAP] lecture du contexte effectif impossible pour ${processedItemId} : ${describeConnectorError(error, { projectId })}`,
      );
      return null;
    }
  }
}
