import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  computeNoise,
  NoiseQuery,
  NoiseResult,
} from './noise.calculator';

/**
 * T-6.2 — mesure du bruit par projet, par lot (plan de collecte) et par période.
 *
 * Lecture seule : ce service n'écrit jamais. Il agrège :
 *  - `RawItem` (documents vus/persistés) et `CollectionJob.logs` (doublons
 *    exacts, échecs de source) ;
 *  - `ProcessedItem` (statut, motifs T-4.4/T-4.5/T-6.2 dans `metadata`) ;
 *  - `DocumentQualification` courante (hors périmètre).
 *
 * Les erreurs techniques sont isolées du bruit éditorial.
 */
@Injectable()
export class NoiseService {
  constructor(private readonly prisma: PrismaService) {}

  async getStats(
    projectId: string,
    query: NoiseQuery = {},
  ): Promise<NoiseResult> {
    const plans = await this.prisma.collectionPlan.findMany({
      where: {
        hypothesis: {
          axis: { objective: { project_id: projectId } },
        },
        ...(query.plan_id ? { id: query.plan_id } : {}),
      },
      select: { id: true, question: true },
    });

    if (query.plan_id && plans.length === 0) {
      throw new NotFoundException(
        `Plan de collecte ${query.plan_id} introuvable pour le projet ${projectId}`,
      );
    }

    const planIds = plans.map((plan) => plan.id);
    const planFilter =
      query.plan_id && planIds.length > 0
        ? { collection_plan_id: { in: planIds } }
        : {};
    const dateFilter = buildDateFilter(query);

    const [rawItems, processed, jobs] = await Promise.all([
      this.prisma.rawItem.findMany({
        where: {
          project_id: projectId,
          ...planFilter,
          ...(dateFilter ? { fetched_at: dateFilter } : {}),
        },
        select: { collection_plan_id: true },
      }),
      this.prisma.processedItem.findMany({
        where: {
          project_id: projectId,
          ...planFilter,
          ...(dateFilter ? { processed_at: dateFilter } : {}),
        },
        select: {
          id: true,
          collection_plan_id: true,
          processing_status: true,
          error_message: true,
          title: true,
          content_clean: true,
          content_excerpt: true,
          metadata: true,
        },
      }),
      this.prisma.collectionJob.findMany({
        where: {
          ...(query.plan_id && planIds.length > 0
            ? { collection_plan_id: { in: planIds } }
            : planIds.length > 0
              ? { collection_plan_id: { in: planIds } }
              : { collection_plan_id: '__none__' }),
          ...(dateFilter ? { created_at: dateFilter } : {}),
        },
        select: { collection_plan_id: true, logs: true },
      }),
    ]);

    const processedIds = processed.map((row) => row.id);
    const qualifications = processedIds.length
      ? await this.prisma.documentQualification.findMany({
          where: {
            project_id: projectId,
            processed_item_id: { in: processedIds },
            superseded_by: { none: {} },
          },
          select: {
            processed_item_id: true,
            decision: true,
            geo_decision: true,
            reasons: true,
          },
        })
      : [];

    return computeNoise({
      projectId,
      planId: query.plan_id ?? null,
      from: query.from ?? null,
      to: query.to ?? null,
      rawItems,
      processed,
      qualifications,
      jobs,
      plans,
    });
  }
}

function buildDateFilter(
  query: NoiseQuery,
): { gte?: Date; lte?: Date } | null {
  const filter: { gte?: Date; lte?: Date } = {};
  if (query.from) filter.gte = new Date(query.from);
  if (query.to) filter.lte = new Date(query.to);
  return Object.keys(filter).length > 0 ? filter : null;
}
