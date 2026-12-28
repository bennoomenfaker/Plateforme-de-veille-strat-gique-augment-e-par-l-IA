import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DOCUMENT_SELECT, toQualificationView } from './qualification.view';
import { isEnrichmentEligible } from './qualification-review.policy';
import {
  calculateCohensKappa,
  evaluateClassification,
  type AnnotatedLabel,
  type QualificationLabel,
} from '../evaluation/classification-metrics';

export interface ReviewQueueQuery {
  page?: number;
  limit?: number;
  search?: string;
}

export interface ReviewDecisionInput {
  decision: 'APPROVED' | 'REJECTED';
  comment?: string | null;
}

const REVIEW_DOCUMENT_SELECT = {
  ...DOCUMENT_SELECT,
  content_clean: true,
  collection_plan_id: true,
  raw_item: {
    select: {
      id: true,
      metadata: true,
    },
  },
} as const;

const REVIEWER_SELECT = {
  id: true,
  nom: true,
  email: true,
} as const;

type Row = Record<string, any>;

function readPdfInfo(metadata: unknown): {
  pages: number | null;
  extraction_status: string | null;
  file_name: string | null;
} {
  if (!metadata || typeof metadata !== 'object') {
    return { pages: null, extraction_status: null, file_name: null };
  }
  const meta = metadata as Record<string, any>;
  const pdf = meta.pdf && typeof meta.pdf === 'object' ? meta.pdf : null;
  const pages =
    pdf && typeof pdf.totalPages === 'number' && pdf.totalPages > 0
      ? pdf.totalPages
      : null;
  const extractionStatus =
    pdf && typeof pdf.status === 'string' ? pdf.status : null;
  const fileName =
    typeof meta.originalName === 'string' && meta.originalName.trim()
      ? meta.originalName
      : null;
  return { pages, extraction_status: extractionStatus, file_name: fileName };
}

function toReviewView(row: Row) {
  return {
    id: row.id,
    decision: row.decision,
    qualification_id: row.qualification_id,
    processed_item_id: row.processed_item_id,
    comment: row.comment ?? null,
    created_at: row.created_at,
    reviewer: row.reviewer
      ? {
          id: row.reviewer.id,
          nom: row.reviewer.nom,
          email: row.reviewer.email,
        }
      : null,
  };
}

function normalizeComment(
  comment: unknown,
  decision: 'APPROVED' | 'REJECTED',
): string | null {
  if (comment === undefined || comment === null) {
    if (decision === 'REJECTED') {
      throw new BadRequestException(
        'Un motif est obligatoire pour refuser un document.',
      );
    }
    return null;
  }
  if (typeof comment !== 'string') {
    throw new BadRequestException('Le commentaire doit être une chaîne.');
  }
  const trimmed = comment.trim();
  if (trimmed.length > 2000) {
    throw new BadRequestException(
      'Le commentaire ne doit pas dépasser 2000 caractères.',
    );
  }
  if (decision === 'REJECTED' && !trimmed) {
    throw new BadRequestException(
      'Un motif est obligatoire pour refuser un document.',
    );
  }
  return trimmed || null;
}

@Injectable()
export class QualificationReviewService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * File de validation : qualifications automatiques courantes en REVIEW,
   * avec l'état de la dernière décision humaine portant sur cette qualification.
   */
  async listReviewQueue(projectId: string, query: ReviewQueueQuery = {}) {
    const page = Math.max(1, Math.floor(Number(query.page) || 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(query.limit) || 20)),
    );
    const search = query.search?.trim();

    const where: any = {
      project_id: projectId,
      decision: 'REVIEW',
      superseded_by: { none: {} },
    };
    if (search) {
      where.processed_item = {
        is: {
          OR: [
            { title: { contains: search, mode: 'insensitive' } },
            { source_name: { contains: search, mode: 'insensitive' } },
            { article_url: { contains: search, mode: 'insensitive' } },
          ],
        },
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.documentQualification.findMany({
        where,
        orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: { processed_item: { select: REVIEW_DOCUMENT_SELECT } },
      }),
      this.prisma.documentQualification.count({ where }),
    ]);

    const ids = rows.map((row) => row.id);
    const reviews = ids.length
      ? await this.prisma.documentQualificationReview.findMany({
          where: {
            project_id: projectId,
            qualification_id: { in: ids },
          },
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          include: { reviewer: { select: REVIEWER_SELECT } },
        })
      : [];

    const latestByQualification = new Map<string, Row>();
    for (const review of reviews) {
      if (!latestByQualification.has(review.qualification_id)) {
        latestByQualification.set(review.qualification_id, review);
      }
    }

    const data = rows.map((row) => {
      const view = toQualificationView(row, 'list');
      const doc = row.processed_item as Row | null;
      const pdf = readPdfInfo(doc?.raw_item?.metadata);
      const latest = latestByQualification.get(row.id) ?? null;
      const humanStatus = latest?.decision ?? 'PENDING';
      return {
        ...view,
        document: doc
          ? {
              ...view.document,
              raw_item_id: doc.raw_item?.id ?? null,
              file_name: pdf.file_name,
              pages: pdf.pages,
              extraction_status: pdf.extraction_status,
            }
          : null,
        human_review: latest ? toReviewView(latest) : null,
        human_status: humanStatus,
        enrichment_eligible: isEnrichmentEligible({
          automaticDecision: row.decision,
          currentQualificationId: row.id,
          latestReview: latest
            ? {
                decision: latest.decision,
                qualification_id: latest.qualification_id,
              }
            : null,
        }),
      };
    });

    return {
      data,
      total,
      page,
      limit,
      pages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  /** Détail complet d'un document à examiner + historique humain. */
  async getReviewDetail(projectId: string, qualificationId: string) {
    const row = await this.prisma.documentQualification.findFirst({
      where: { id: qualificationId, project_id: projectId },
      include: { processed_item: { select: REVIEW_DOCUMENT_SELECT } },
    });
    if (!row) {
      throw new NotFoundException(
        `Qualification ${qualificationId} introuvable pour le projet ${projectId}`,
      );
    }

    const doc = row.processed_item as Row | null;
    const current = await this.prisma.documentQualification.findFirst({
      where: {
        project_id: projectId,
        processed_item_id: row.processed_item_id,
        superseded_by: { none: {} },
      },
      orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
      select: { id: true, decision: true },
    });

    const [reviews, project, enriched, plan] = await Promise.all([
      this.prisma.documentQualificationReview.findMany({
        where: {
          project_id: projectId,
          processed_item_id: row.processed_item_id,
        },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
        include: { reviewer: { select: REVIEWER_SELECT } },
      }),
      this.prisma.project.findUnique({
        where: { id: projectId },
        select: {
          id: true,
          nom: true,
          description: true,
          problematique: true,
          perimeters: {
            where: { is_active: true },
            select: { id: true, name: true, type: true, value: true },
          },
        },
      }),
      this.prisma.enrichedItem.findUnique({
        where: { processed_item_id: row.processed_item_id },
        select: {
          summary: true,
          answer: true,
          relevance_score: true,
          confidence_score: true,
          model_used: true,
          enriched_at: true,
        },
      }),
      doc?.collection_plan_id
        ? this.prisma.collectionPlan.findUnique({
            where: { id: doc.collection_plan_id },
            select: {
              id: true,
              question: true,
              hypothesis: { select: { id: true, content: true } },
            },
          })
        : Promise.resolve(null),
    ]);

    const currentReviews = reviews.filter(
      (review) => review.qualification_id === row.id,
    );
    const latestCurrent =
      currentReviews.length > 0
        ? currentReviews[currentReviews.length - 1]
        : null;
    const isCurrent = current?.id === row.id;
    const pdf = readPdfInfo(doc?.raw_item?.metadata);

    return {
      qualification: toQualificationView(row, 'detail'),
      document: doc
        ? {
            ...toQualificationView(row, 'detail').document,
            raw_item_id: doc.raw_item?.id ?? null,
            file_name: pdf.file_name,
            pages: pdf.pages,
            extraction_status: pdf.extraction_status,
            content_clean: doc.content_clean ?? null,
            collection_plan_id: doc.collection_plan_id ?? null,
          }
        : null,
      project: project
        ? {
            id: project.id,
            nom: project.nom,
            description: project.description,
            problematique: project.problematique,
            perimeters: project.perimeters,
          }
        : null,
      context: {
        plan_question: plan?.question ?? null,
        hypothesis: plan?.hypothesis
          ? { id: plan.hypothesis.id, content: plan.hypothesis.content }
          : null,
      },
      keywords: {
        required: row.found_required ?? [],
        context: row.found_context ?? [],
        excluded: row.found_excluded ?? [],
        perimeters: row.found_perimeters ?? [],
        competitors: row.found_competitors ?? [],
      },
      enriched_summary: enriched?.summary ?? null,
      enriched_answer: enriched?.answer ?? null,
      review: {
        is_current: isCurrent,
        can_review: isCurrent && row.decision === 'REVIEW',
        status: latestCurrent?.decision ?? 'PENDING',
        current: latestCurrent ? toReviewView(latestCurrent) : null,
        history: reviews.map(toReviewView),
      },
      enrichment_eligible: isEnrichmentEligible({
        automaticDecision: row.decision,
        currentQualificationId: current?.id ?? null,
        latestReview: latestCurrent
          ? {
              decision: latestCurrent.decision,
              qualification_id: latestCurrent.qualification_id,
            }
          : null,
      }),
    };
  }

  /**
   * Enregistre une décision humaine (append-only) sur une qualification REVIEW
   * courante. Idempotent si la même décision est déjà la dernière : aucune
   * nouvelle ligne n'est créée.
   */
  async decide(
    projectId: string,
    qualificationId: string,
    userId: string,
    input: ReviewDecisionInput,
  ) {
    if (input.decision !== 'APPROVED' && input.decision !== 'REJECTED') {
      throw new BadRequestException(
        'Décision invalide : APPROVED ou REJECTED.',
      );
    }
    const comment = normalizeComment(input.comment, input.decision);

    return this.prisma.$transaction(async (tx: any) => {
      const qualification = await tx.documentQualification.findFirst({
        where: { id: qualificationId, project_id: projectId },
        select: {
          id: true,
          project_id: true,
          processed_item_id: true,
          decision: true,
        },
      });
      if (!qualification) {
        throw new NotFoundException(
          `Qualification ${qualificationId} introuvable pour le projet ${projectId}`,
        );
      }

      const lockKey = `qualification-review:${projectId}:${qualification.processed_item_id}`;
      await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS lock`;

      const current = await tx.documentQualification.findFirst({
        where: {
          project_id: projectId,
          processed_item_id: qualification.processed_item_id,
          superseded_by: { none: {} },
        },
        orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
        select: { id: true, decision: true },
      });
      if (!current || current.id !== qualification.id) {
        throw new ConflictException(
          "Cette qualification n'est plus la décision courante. Rechargez la file de revue.",
        );
      }
      if (qualification.decision !== 'REVIEW') {
        throw new ConflictException(
          qualification.decision === 'EXCLUDE'
            ? 'Un document EXCLUDE ne peut pas être validé directement. Utilisez la re-qualification explicite pour le réexaminer.'
            : 'Seuls les documents qualifiés REVIEW peuvent recevoir une décision humaine.',
        );
      }

      const latest = await tx.documentQualificationReview.findFirst({
        where: {
          project_id: projectId,
          processed_item_id: qualification.processed_item_id,
          qualification_id: qualification.id,
        },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        include: { reviewer: { select: REVIEWER_SELECT } },
      });

      if (latest && latest.decision === input.decision) {
        return {
          created: false,
          review: toReviewView(latest),
          human_status: latest.decision,
          enrichment_eligible: isEnrichmentEligible({
            automaticDecision: qualification.decision,
            currentQualificationId: qualification.id,
            latestReview: {
              decision: latest.decision,
              qualification_id: latest.qualification_id,
            },
          }),
        };
      }

      const created = await tx.documentQualificationReview.create({
        data: {
          project_id: projectId,
          processed_item_id: qualification.processed_item_id,
          qualification_id: qualification.id,
          decision: input.decision,
          reviewer_user_id: userId,
          comment,
        },
        include: { reviewer: { select: REVIEWER_SELECT } },
      });

      return {
        created: true,
        review: toReviewView(created),
        human_status: created.decision,
        enrichment_eligible: isEnrichmentEligible({
          automaticDecision: qualification.decision,
          currentQualificationId: qualification.id,
          latestReview: {
            decision: created.decision,
            qualification_id: created.qualification_id,
          },
        }),
      };
    });
  }

  /**
   * Mesure la qualification automatique sur les décisions humaines append-only.
   * Ce rapport n'entraîne ni seuil ni pondération : il sert uniquement à la
   * calibration documentée et reste explicitement non mesuré si le corpus est vide.
   */
  async evaluationMetrics(projectId: string) {
    const reviews = await this.prisma.documentQualificationReview.findMany({
      where: { project_id: projectId },
      // Ordre total : la première annotation rencontrée est la dernière valide.
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        created_at: true,
        processed_item_id: true,
        reviewer_user_id: true,
        decision: true,
        qualification: { select: { decision: true } },
      },
    });
    const orderedReviews = [...reviews].sort((a, b) => {
      const timeA = new Date(a.created_at).getTime();
      const timeB = new Date(b.created_at).getTime();
      if (timeA !== timeB) return timeB - timeA;
      return String(b.id).localeCompare(String(a.id));
    });

    const labelOfHuman = (decision: unknown): QualificationLabel | null => {
      if (decision === 'APPROVED') return 'KEEP';
      if (decision === 'REJECTED') return 'EXCLUDE';
      return null;
    };
    const validReviews = orderedReviews.filter(
      (review) =>
        typeof review.processed_item_id === 'string' &&
        review.processed_item_id.trim().length > 0 &&
        typeof review.reviewer_user_id === 'string' &&
        review.reviewer_user_id.trim().length > 0 &&
        labelOfHuman(review.decision) !== null,
    );

    // Une seule référence : dernière décision humaine valide par document.
    // L'historique complet reste intact et est toujours compté séparément.
    const latestByItem = new Map<string, (typeof validReviews)[number]>();
    for (const review of validReviews) {
      if (!latestByItem.has(review.processed_item_id)) {
        latestByItem.set(review.processed_item_id, review);
      }
    }
    const cases = [...latestByItem.entries()]
      .sort(([itemA], [itemB]) => itemA.localeCompare(itemB))
      .flatMap(([itemId, review]) => {
        const prediction = review.qualification?.decision;
        if (
          prediction !== 'KEEP' &&
          prediction !== 'REVIEW' &&
          prediction !== 'EXCLUDE'
        ) {
          return [];
        }
        return [
          {
            item_id: itemId,
            reference: labelOfHuman(review.decision) as QualificationLabel,
            prediction,
          },
        ];
      });

    // Une annotation révisée par le même analyste n'est pas une seconde
    // annotation indépendante : seule sa dernière décision compte par item.
    const byReviewer = new Map<string, Map<string, AnnotatedLabel>>();
    for (const review of orderedReviews) {
      const label = labelOfHuman(review.decision);
      if (
        !label ||
        typeof review.processed_item_id !== 'string' ||
        !review.processed_item_id.trim() ||
        typeof review.reviewer_user_id !== 'string' ||
        !review.reviewer_user_id.trim()
      ) {
        continue;
      }
      const annotations = byReviewer.get(review.reviewer_user_id) ?? new Map();
      if (!annotations.has(review.processed_item_id)) {
        annotations.set(review.processed_item_id, {
          item_id: review.processed_item_id,
          label,
        });
      }
      byReviewer.set(review.reviewer_user_id, annotations);
    }
    const reviewerIds = [...byReviewer.keys()].sort((a, b) =>
      a.localeCompare(b),
    );
    const reviewerPairs: Array<Record<string, unknown>> = [];
    for (let i = 0; i < reviewerIds.length; i += 1) {
      for (let j = i + 1; j < reviewerIds.length; j += 1) {
        const reviewerA = reviewerIds[i];
        const reviewerB = reviewerIds[j];
        const annotationsA = byReviewer.get(reviewerA)!;
        const annotationsB = byReviewer.get(reviewerB)!;
        const sharedItemIds = [...annotationsA.keys()]
          .filter((itemId) => annotationsB.has(itemId))
          .sort((a, b) => a.localeCompare(b));
        const pairedA = sharedItemIds.map(
          (itemId) => annotationsA.get(itemId)!,
        );
        const pairedB = sharedItemIds.map(
          (itemId) => annotationsB.get(itemId)!,
        );
        const agreement =
          sharedItemIds.length >= 2
            ? calculateCohensKappa(pairedA, pairedB)
            : {
                status: 'NOT_MEASURED' as const,
                sample_size: sharedItemIds.length,
                observed_agreement: null,
                expected_agreement: null,
                cohens_kappa: null,
              };
        reviewerPairs.push({
          reviewer_ids: [reviewerA, reviewerB],
          ...agreement,
        });
      }
    }

    return {
      version: 'qualification-metrics-v2',
      corpus: {
        reviewed_decisions: reviews.length,
        unique_items: latestByItem.size,
        reference_items: cases.length,
        annotators: reviewerIds.length,
      },
      automatic_vs_human: evaluateClassification(cases),
      inter_annotator_agreement: {
        status: reviewerPairs.some((pair) => pair.status === 'MEASURED')
          ? 'MEASURED'
          : 'NOT_MEASURED',
        method:
          'Toutes les paires d’évaluateurs sont calculées séparément sur leurs documents communs ; dernière annotation valide par évaluateur et document ; minimum de deux documents appariés. Aucun kappa global n’est agrégé.',
        minimum_pair_size: 2,
        pair_count: reviewerPairs.length,
        pairs: reviewerPairs,
      },
      calibration: {
        status:
          reviews.length >= 30 ? 'ELIGIBLE_FOR_REVIEW' : 'INSUFFICIENT_CORPUS',
        minimum_reference_size: 30,
        changes_applied: false,
        note: 'Les métriques décrivent la baseline ; aucune pondération ni seuil n’est modifié automatiquement.',
      },
    };
  }
}
