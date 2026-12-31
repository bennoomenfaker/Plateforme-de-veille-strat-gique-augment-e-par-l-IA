/**
 * Service CRAAP (P2 / P2.1 - couche métier, append-only).
 *
 * Responsabilités : RBAC, identité authentifiée, validation périmètre,
 * création/relecture d'évaluations et reviews, idempotence avec comparaison
 * de payload, atomicité CORRECTED, vérification des ancrages.
 * Aucune règle déterministe Currency/Relevance (P3) ni appel LLM (P4) ni route (P5).
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { MonitoringType, Prisma } from '../../../generated/prisma';
import { OrgAccessService } from '../../common/org-access.service';
import { PrismaService } from '../../prisma/prisma.service';
import { findExactQuote } from '../../ai-enrichment/quote-verification';
import {
  CRAAP_DIMENSIONS,
  CraapAnchor,
  CraapDimensionInput,
  CraapEffectiveEvaluationResult,
  CraapEffectiveStateValue,
  CraapEvaluationCandidate,
  CraapEvaluationInput,
  CraapProjectEvaluationListOptions,
  CraapProjectEvaluationListResult,
  CraapProjectEvaluationListRow,
  CraapReviewInput,
  CraapSupersededEdge,
  CreateCraapEvaluationResult,
  CreateCraapReviewResult,
} from './craap.types';
import {
  normalizeCraapEvaluationInput,
  normalizeCraapReviewInput,
} from './craap-validation';
import {
  CRAAP_DETERMINISTIC_RULESET_VERSION,
} from './craap.engine';
import {
  CURRENCY_PROFILES_VERSION,
  CurrencyProfile,
  resolveCurrencyProfile,
} from './craap-currency-profiles';
import {
  computeCraapInputFingerprint,
  currencyThresholdsHash,
  deriveCurrencyTemporalKey,
} from './craap-fingerprint';
import { buildCraapConfigSnapshot } from './craap-config-snapshot';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

interface ItemSource {
  id: string;
  title: string | null;
  content_clean: string | null;
  content_excerpt: string | null;
  published_at?: Date | null;
  document_hash?: string | null;
  monitoring_type?: string | null;
}

/** Entrées lues dans la transaction pour l'empreinte et le snapshot. */
interface EvaluationContext {
  source: ItemSource;
  profile: CurrencyProfile;
  referenceDate: Date;
  qualification: {
    id: string | null;
    decision: string | null;
    config_hash: string | null;
    config_version: number | null;
    evaluated_at: Date | null;
  } | null;
  /** Tête courante P3 au moment de l'écriture (null si aucune). */
  currentQualificationId: string | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isP2002(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function isP2003(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2003'
  );
}

/** Sérialisation canonique : clés triées, valeurs JSON stables. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalAnchors(anchors: unknown): unknown {
  if (!Array.isArray(anchors)) return null;
  return anchors.map((raw) => {
    const anchor = (raw ?? {}) as Record<string, unknown>;
    return {
      field: anchor.field ?? null,
      quote: anchor.quote ?? null,
      note: anchor.note ?? null,
    };
  });
}

function canonicalJson(value: unknown): unknown {
  return value === undefined || value === null ? null : canonicalize(value);
}

function canonicalDimensionInput(dimension: CraapDimensionInput): unknown {
  return {
    status: dimension.status,
    score: dimension.score,
    rationale: dimension.rationale,
    origin: dimension.origin,
    anchors: canonicalAnchors(dimension.anchors ?? null),
  };
}

/**
 * Payload comparable pour l'idempotence. L'empreinte et le snapshot sont
 * exclus : ce sont des valeurs dérivées des autres champs (C3/D10).
 */
function canonicalEvaluationInput(input: CraapEvaluationInput): unknown {
  return {
    qualification_id: input.qualificationId ?? null,
    currency: canonicalDimensionInput(input.currency),
    relevance: canonicalDimensionInput(input.relevance),
    authority: canonicalDimensionInput(input.authority),
    accuracy: canonicalDimensionInput(input.accuracy),
    purpose: canonicalDimensionInput(input.purpose),
    unknowns: input.unknowns ?? [],
    limitations: input.limitations ?? [],
    origin: input.origin,
    ruleset_version: input.rulesetVersion,
    prompt_version: input.promptVersion ?? null,
    model_used: input.modelUsed ?? null,
    llm_raw_response: canonicalJson(input.llmRawResponse),
  };
}

type EvaluationRow = Record<string, any>;

function canonicalDimensionRow(row: EvaluationRow, name: string): unknown {
  return {
    status: row[`${name}_status`],
    score: row[`${name}_score`],
    rationale: row[`${name}_rationale`],
    origin: row[`${name}_origin`],
    anchors: canonicalAnchors(row[`${name}_anchors`]),
  };
}

function canonicalEvaluationRow(row: EvaluationRow): unknown {
  return {
    qualification_id: row.qualification_id ?? null,
    currency: canonicalDimensionRow(row, 'currency'),
    relevance: canonicalDimensionRow(row, 'relevance'),
    authority: canonicalDimensionRow(row, 'authority'),
    accuracy: canonicalDimensionRow(row, 'accuracy'),
    purpose: canonicalDimensionRow(row, 'purpose'),
    unknowns: row.unknowns ?? [],
    limitations: row.limitations ?? [],
    origin: row.origin,
    ruleset_version: row.ruleset_version,
    prompt_version: row.prompt_version ?? null,
    model_used: row.model_used ?? null,
    llm_raw_response: canonicalJson(row.llm_raw_response),
  };
}

function sameEvaluation(row: EvaluationRow, input: CraapEvaluationInput): boolean {
  return stableStringify(canonicalEvaluationRow(row)) === stableStringify(canonicalEvaluationInput(input));
}

@Injectable()
export class CraapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  private assertActor(userId: unknown): string {
    if (typeof userId !== 'string' || !UUID_PATTERN.test(userId.trim())) {
      throw new UnauthorizedException('Utilisateur authentifié requis');
    }
    return userId.trim();
  }

  async assertProjectReadAccess(projectId: string, userId: string): Promise<void> {
    await this.orgAccess.assertProjectRead(projectId, userId);
  }

  /**
   * Écriture projet (propriétaire/manager/équipe) — utilisé pour proposer une
   * évaluation (pas pour valider/rejeter/corriger humainement).
   */
  async assertProjectWriteAccess(projectId: string, userId: string): Promise<void> {
    await this.orgAccess.assertProjectWrite(projectId, userId);
  }

  /**
   * Validation/rejet/correction humaine : PROPRIETAIRE ou MANAGER uniquement.
   * On réutilise le contrôle d'accès projet existant puis on vérifie le rôle.
   */
  async assertReviewPermission(projectId: string, userId: string): Promise<void> {
    const access = await this.orgAccess.assertProjectWrite(projectId, userId);
    const role = access.orgRole;
    const isOwner = access.project.owner_user_id === userId || role === 'PROPRIETAIRE';
    const isManager = role === 'MANAGER';
    if (!isOwner && !isManager) {
      throw new ForbiddenException(
        'Seuls les rôles PROPRIETAIRE ou MANAGER peuvent valider/rejeter/corriger une évaluation CRAAP',
      );
    }
  }

  private async assertProjectItemExists(
    db: Db,
    projectId: string,
    processedItemId: string,
  ): Promise<ItemSource> {
    const item = await db.processedItem.findFirst({
      where: { id: processedItemId, project_id: projectId },
      select: {
        id: true,
        title: true,
        content_clean: true,
        content_excerpt: true,
        published_at: true,
        raw_item: { select: { hash: true } },
        project: { select: { monitoring_type: true } },
      },
    });
    if (!item) {
      throw new NotFoundException(
        `Document ${processedItemId} introuvable pour le projet ${projectId}`,
      );
    }
    const row = item as unknown as ItemSource & {
      raw_item?: { hash?: string | null } | null;
      project?: { monitoring_type?: string | null } | null;
    };
    return {
      id: row.id,
      title: row.title ?? null,
      content_clean: row.content_clean ?? null,
      content_excerpt: row.content_excerpt ?? null,
      published_at: row.published_at ?? null,
      document_hash: row.raw_item?.hash ?? null,
      monitoring_type: row.project?.monitoring_type ?? null,
    };
  }

  /**
   * C1.2 : même clé advisory que `QualificationService.persistInTransaction`.
   * Première instruction de la transaction, tenue jusqu'au commit.
   */
  private async lockQualificationWrite(
    tx: Tx,
    projectId: string,
    processedItemId: string,
  ): Promise<void> {
    const lockKey = `qualification:${projectId}:${processedItemId}`;
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS lock`;
  }

  /**
   * C1 : relit la qualification demandée et la tête courante P3 dans la
   * transaction. La fraîcheur est vérifiée par `assertQualificationFresh`
   * uniquement sur le chemin d'une création réelle (D2).
   */
  private async readQualificationContext(
    tx: Tx,
    projectId: string,
    processedItemId: string,
    qualificationId: string | null,
  ): Promise<Pick<EvaluationContext, 'qualification' | 'currentQualificationId'>> {
    const current = await tx.documentQualification.findFirst({
      where: {
        project_id: projectId,
        processed_item_id: processedItemId,
        superseded_by: { none: {} },
      },
      orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        decision: true,
        config_hash: true,
        config_version: true,
        evaluated_at: true,
      },
    });
    const currentQualificationId = (current?.id as string | undefined) ?? null;
    if (!qualificationId) {
      return { qualification: null, currentQualificationId };
    }

    const requested = await tx.documentQualification.findUnique({
      where: { id: qualificationId },
      select: {
        id: true,
        project_id: true,
        processed_item_id: true,
        decision: true,
        config_hash: true,
        config_version: true,
        evaluated_at: true,
      },
    });
    if (
      !requested ||
      requested.project_id !== projectId ||
      requested.processed_item_id !== processedItemId
    ) {
      throw new BadRequestException(
        'qualification_id ne correspond pas au projet/document',
      );
    }

    return {
      qualification: {
        id: requested.id,
        decision: requested.decision ?? null,
        config_hash: requested.config_hash ?? null,
        config_version: requested.config_version ?? null,
        evaluated_at: requested.evaluated_at ?? null,
      },
      currentQualificationId,
    };
  }

  /** C1 : refuse une qualification remplacée, sur le chemin de création réelle. */
  private assertQualificationFresh(
    qualificationId: string | null,
    currentQualificationId: string | null,
  ): void {
    if (!qualificationId) return;
    if (!currentQualificationId) {
      throw new ConflictException(
        "Qualification remplacée : aucune qualification courante pour ce document",
      );
    }
    if (currentQualificationId !== qualificationId) {
      throw new ConflictException(
        `Qualification ${qualificationId} remplacée par ${currentQualificationId} : réévaluation requise`,
      );
    }
  }

  private async buildEvaluationContext(
    tx: Tx,
    input: CraapEvaluationInput,
    referenceDate: Date,
  ): Promise<EvaluationContext> {
    const source = await this.assertProjectItemExists(
      tx,
      input.projectId,
      input.processedItemId,
    );
    const qualification = await this.readQualificationContext(
      tx,
      input.projectId,
      input.processedItemId,
      input.qualificationId ?? null,
    );
    return {
      source,
      profile: resolveCurrencyProfile(source.monitoring_type ?? null),
      referenceDate,
      ...qualification,
    };
  }

  /**
   * C3+D19 : empreinte serveur et snapshot d'auditabilité, calculés à partir
   * de la même `referenceDate` et des entrées lues dans la transaction.
   */
  private buildServerValues(
    input: CraapEvaluationInput,
    context: EvaluationContext,
    operationId: string | null,
  ): { inputFingerprint: string; configSnapshot: unknown } {
    const qualificationId = input.qualificationId ?? null;
    const qualification = qualificationId ? context.qualification : null;
    const publishedAt = context.source.published_at ?? null;
    const thresholdsHash = currencyThresholdsHash(context.profile);
    const temporalKey = deriveCurrencyTemporalKey({
      publishedAt,
      profile: context.profile,
      referenceDate: context.referenceDate,
    });
    const fingerprintInput = {
      projectId: input.projectId,
      processedItemId: input.processedItemId,
      documentHash: context.source.document_hash ?? null,
      publishedAt: publishedAt ? publishedAt.toISOString() : null,
      monitoringType: String(context.source.monitoring_type ?? 'DEFAULT'),
      currencyProfileName: context.profile.name,
      currencyProfileVersion: CURRENCY_PROFILES_VERSION,
      thresholdsHash,
      temporalKey,
      qualificationId: qualification?.id ?? null,
      qualificationDecision: qualification?.decision ?? null,
      qualificationConfigHash: qualification?.config_hash ?? null,
      qualificationConfigVersion: qualification?.config_version ?? null,
      qualificationEvaluatedAt: qualification?.evaluated_at
        ? qualification.evaluated_at.toISOString()
        : null,
      rulesetVersion: CRAAP_DETERMINISTIC_RULESET_VERSION,
      origin: input.origin,
      operationId,
    };
    const inputFingerprint = computeCraapInputFingerprint(fingerprintInput);
    const configSnapshot = buildCraapConfigSnapshot({
      ...fingerprintInput,
      profile: context.profile,
      fingerprint: inputFingerprint,
    });
    return { inputFingerprint, configSnapshot };
  }

  /**
   * Vérifie chaque citation contre le champ réellement présent dans le document.
   * - citation trouvée exactement => VERIFIED ;
   * - champ source absent/vide => SOURCE_UNAVAILABLE (jamais "vérifié") ;
   * - citation introuvable dans un contenu disponible => rejet (aucune preuve inventée) ;
   * - ancrage sans citation => NO_QUOTE.
   */
  private verifyAnchors(anchors: CraapAnchor[] | null, source: ItemSource, context: string): CraapAnchor[] | null {
    if (!anchors) return null;
    return anchors.map((anchor, index) => {
      if (!anchor.quote) {
        return { ...anchor, verified: false, verificationStatus: 'NO_QUOTE' };
      }
      const field = anchor.field as keyof ItemSource;
      const content = source[field];
      if (typeof content !== 'string' || content.trim().length === 0) {
        return { ...anchor, verified: false, verificationStatus: 'SOURCE_UNAVAILABLE' };
      }
      if (findExactQuote(content, anchor.quote) === null) {
        throw new BadRequestException(
          `Ancrage non vérifié (${context}[${index}]) : citation introuvable dans ${anchor.field}`,
        );
      }
      return { ...anchor, verified: true, verificationStatus: 'VERIFIED' };
    });
  }

  private applyAnchorVerification(input: CraapEvaluationInput, source: ItemSource): CraapEvaluationInput {
    const out = { ...input } as CraapEvaluationInput;
    for (const name of CRAAP_DIMENSIONS) {
      const dimension = input[name];
      out[name] = {
        ...dimension,
        anchors: this.verifyAnchors(dimension.anchors ?? null, source, name),
      };
    }
    return out;
  }

  private buildCorrectedInput(input: CraapReviewInput): CraapEvaluationInput {
    if (!input.correctedEvaluation) {
      throw new BadRequestException('correctedEvaluation est obligatoire pour une correction');
    }
    return {
      ...input.correctedEvaluation,
      projectId: input.projectId,
      processedItemId: input.processedItemId,
      qualificationId: input.correctedEvaluation.qualificationId ?? null,
      origin: 'HUMAN_CORRECTION',
    };
  }

  private buildEvaluationData(
    input: CraapEvaluationCandidate,
    createdByUserId: string,
  ): Prisma.CraapEvaluationUncheckedCreateInput {
    return {
      project_id: input.projectId,
      processed_item_id: input.processedItemId,
      qualification_id: input.qualificationId ?? null,
      currency_status: input.currency.status,
      currency_score: input.currency.score,
      currency_rationale: input.currency.rationale,
      currency_origin: input.currency.origin,
      currency_anchors: (input.currency.anchors ?? null) as unknown as Prisma.InputJsonValue,
      relevance_status: input.relevance.status,
      relevance_score: input.relevance.score,
      relevance_rationale: input.relevance.rationale,
      relevance_origin: input.relevance.origin,
      relevance_anchors: (input.relevance.anchors ?? null) as unknown as Prisma.InputJsonValue,
      authority_status: input.authority.status,
      authority_score: input.authority.score,
      authority_rationale: input.authority.rationale,
      authority_origin: input.authority.origin,
      authority_anchors: (input.authority.anchors ?? null) as unknown as Prisma.InputJsonValue,
      accuracy_status: input.accuracy.status,
      accuracy_score: input.accuracy.score,
      accuracy_rationale: input.accuracy.rationale,
      accuracy_origin: input.accuracy.origin,
      accuracy_anchors: (input.accuracy.anchors ?? null) as unknown as Prisma.InputJsonValue,
      purpose_status: input.purpose.status,
      purpose_score: input.purpose.score,
      purpose_rationale: input.purpose.rationale,
      purpose_origin: input.purpose.origin,
      purpose_anchors: (input.purpose.anchors ?? null) as unknown as Prisma.InputJsonValue,
      unknowns: input.unknowns ?? [],
      limitations: input.limitations ?? [],
      origin: input.origin,
      input_fingerprint: input.inputFingerprint,
      ruleset_version: input.rulesetVersion,
      prompt_version: input.promptVersion ?? null,
      model_used: input.modelUsed ?? null,
      llm_raw_response:
        input.llmRawResponse === undefined
          ? undefined
          : (input.llmRawResponse as Prisma.InputJsonValue),
      // D19(b)/N17 : snapshot serveur versionné, colonne additive.
      // La colonne historique `config_snapshot` n'est jamais réécrite.
      config_snapshot_v2: input.configSnapshot as Prisma.InputJsonValue,
      created_by_user_id: createdByUserId,
    };
  }

  async getEvaluation(projectId: string, evaluationId: string, actorUserId: string) {
    await this.assertProjectReadAccess(projectId, actorUserId);
    const evaluation = await this.prisma.craapEvaluation.findFirst({
      where: { id: evaluationId, project_id: projectId },
      include: {
        reviews: { orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!evaluation) {
      throw new NotFoundException(`Évaluation CRAAP ${evaluationId} introuvable`);
    }
    return evaluation;
  }

  async listEvaluations(projectId: string, processedItemId: string, actorUserId: string) {
    await this.assertProjectReadAccess(projectId, actorUserId);
    await this.assertProjectItemExists(this.prisma, projectId, processedItemId);
    return this.prisma.craapEvaluation.findMany({
      where: { project_id: projectId, processed_item_id: processedItemId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      include: {
        reviews: { orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
      },
    });
  }

  async getLatestEvaluation(projectId: string, processedItemId: string, actorUserId: string) {
    await this.assertProjectReadAccess(projectId, actorUserId);
    await this.assertProjectItemExists(this.prisma, projectId, processedItemId);
    const evaluation = await this.prisma.craapEvaluation.findFirst({
      where: { project_id: projectId, processed_item_id: processedItemId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      include: {
        reviews: { orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!evaluation) {
      throw new NotFoundException(
        `Aucune évaluation CRAAP pour le document ${processedItemId}`,
      );
    }
    return evaluation;
  }

  /**
   * P0.2 : liste paginée des documents du projet ayant au moins une
   * évaluation CRAAP.
   *
   * Un seul appel HTTP remplace les ~42 appels de l'ancien agrégat frontend
   * (liste des documents + latest + effective par document). La pagination,
   * le tri et les filtres sont exécutés par PostgreSQL (`LIMIT`/`OFFSET`),
   * avec exactement deux requêtes SQL par page, quelle que soit la taille de
   * la page : la page courante et les compteurs par état.
   *
   * `DISTINCT ON` donne la dernière évaluation et la dernière review de chaque
   * document en une passe, sans boucle ni requête par document.
   *
   * Les compteurs portent sur tous les documents évalués du projet (filtre de
   * type de veille inclus), avant le filtre d'état : l'interface affiche donc
   * les quatre totaux même quand un état est sélectionné.
   *
   * L'état exposé est volontairement limité au champ `state` de A9/C2 (action
   * de la dernière review, sinon NO_REVIEWS). La résolution complète de la
   * chaîne reste dans `getEffectiveEvaluation` / le détail.
   */
  async listProjectEvaluations(
    projectId: string,
    actorUserId: string,
    options: CraapProjectEvaluationListOptions = {},
  ): Promise<CraapProjectEvaluationListResult> {
    const actor = this.assertActor(actorUserId);
    const access = await this.orgAccess.assertProjectRead(projectId, actor);
    const project = access.project;
    const monitoringType = project.monitoring_type as MonitoringType;

    const requestedPage = options.page ?? 1;
    const requestedLimit = options.limit ?? 20;
    const page =
      Number.isInteger(requestedPage) && requestedPage >= 1 ? requestedPage : 1;
    const limit =
      Number.isInteger(requestedLimit) && requestedLimit >= 1
        ? Math.min(requestedLimit, 100)
        : 20;

    const emptyCounts = (): Record<CraapEffectiveStateValue, number> => ({
      NO_REVIEWS: 0,
      VALIDATED: 0,
      REJECTED: 0,
      CORRECTED: 0,
    });

    // Le type de veille est porté par le projet : un type différent ne peut
    // correspondre à aucun document, inutile d'interroger la base.
    if (options.monitoringType && options.monitoringType !== monitoringType) {
      return {
        data: [],
        total: 0,
        page,
        limit,
        totalPages: 0,
        counts: emptyCounts(),
        project_name: project.nom,
        monitoring_type: monitoringType,
      };
    }

    const offset = (page - 1) * limit;
    const stateFilter = options.state
      ? Prisma.sql`AND COALESCE(lr."action"::text, 'NO_REVIEWS') = ${options.state}`
      : Prisma.empty;

    // Même transaction et même instantané : la page et les compteurs restent
    // cohérents même si une review est créée pendant la lecture.
    const [pageRows, countRows] = await this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<CraapProjectEvaluationListRow[]>(
          Prisma.sql`
            WITH latest_evaluation AS (
              SELECT DISTINCT ON ("processed_item_id")
                "processed_item_id", "id", "created_at"
              FROM "CraapEvaluation"
              WHERE "project_id" = ${projectId}
              ORDER BY "processed_item_id", "created_at" DESC, "id" DESC
            ),
            last_review AS (
              SELECT DISTINCT ON ("processed_item_id")
                "processed_item_id", "action"::text AS "action"
              FROM "CraapEvaluationReview"
              WHERE "project_id" = ${projectId}
              ORDER BY "processed_item_id", "created_at" DESC, "id" DESC
            )
            SELECT d."id" AS "id",
                   d."title" AS "title",
                   d."source_name" AS "source_name",
                   d."published_at" AS "published_at",
                   le."id" AS "evaluation_id",
                   le."created_at" AS "evaluated_at",
                   COALESCE(lr."action", 'NO_REVIEWS') AS "effective_state"
            FROM latest_evaluation le
            JOIN "ProcessedItem" d
              ON d."id" = le."processed_item_id"
             AND d."project_id" = ${projectId}
            LEFT JOIN last_review lr
              ON lr."processed_item_id" = le."processed_item_id"
            WHERE TRUE ${stateFilter}
            ORDER BY le."created_at" DESC, le."id" DESC
            LIMIT ${limit} OFFSET ${offset}
          `,
        );
        const counts = await tx.$queryRaw<
          { effective_state: string; count: number }[]
        >(
          Prisma.sql`
            WITH latest_evaluation AS (
              SELECT DISTINCT ON ("processed_item_id")
                "processed_item_id"
              FROM "CraapEvaluation"
              WHERE "project_id" = ${projectId}
              ORDER BY "processed_item_id", "created_at" DESC, "id" DESC
            ),
            last_review AS (
              SELECT DISTINCT ON ("processed_item_id")
                "processed_item_id", "action"::text AS "action"
              FROM "CraapEvaluationReview"
              WHERE "project_id" = ${projectId}
              ORDER BY "processed_item_id", "created_at" DESC, "id" DESC
            )
            SELECT COALESCE(lr."action", 'NO_REVIEWS') AS "effective_state",
                   COUNT(*)::int AS "count"
            FROM latest_evaluation le
            JOIN "ProcessedItem" d
              ON d."id" = le."processed_item_id"
             AND d."project_id" = ${projectId}
            LEFT JOIN last_review lr
              ON lr."processed_item_id" = le."processed_item_id"
            GROUP BY 1
          `,
        );
        return [rows, counts] as const;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const counts = emptyCounts();
    let evaluatedDocuments = 0;
    for (const row of countRows) {
      if (row.effective_state in counts) {
        counts[row.effective_state as CraapEffectiveStateValue] += Number(row.count);
      }
      evaluatedDocuments += Number(row.count);
    }
    const total = options.state ? counts[options.state] : evaluatedDocuments;

    const data: CraapProjectEvaluationListRow[] = pageRows.map((row) => ({
      id: row.id,
      title: row.title,
      source_name: row.source_name,
      published_at: row.published_at,
      monitoring_type: monitoringType,
      evaluation_id: row.evaluation_id,
      evaluated_at: row.evaluated_at,
      effective_state: row.effective_state,
    }));

    return {
      data,
      // `total` = documents correspondant au filtre d'état, tous les compteurs
      // d'état restant calculés sur l'ensemble des documents évalués.
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      counts,
      project_name: project.nom,
      monitoring_type: monitoringType,
    };
  }

  /**
   * Crée une évaluation CRAAP (append-only). Idempotente par
   * (project_id, processed_item_id, input_fingerprint) et par payload :
   * même clé + même contenu => existant ; même clé + contenu différent => 409.
   */
  async createEvaluation(
    raw: unknown,
    actorUserId: string,
    // Renseigné uniquement par le serveur pour une proposition issue du LLM.
    llm?: { operationId: string },
  ): Promise<CreateCraapEvaluationResult> {
    const actor = this.assertActor(actorUserId);
    // N15 : l'origine est imposée par le serveur, jamais lue du payload.
    const input = normalizeCraapEvaluationInput(raw, {
      origin: llm ? 'PROPOSED_MIXED' : 'PROPOSED_RULE',
    });
    await this.assertProjectWriteAccess(input.projectId, actor);
    // Une seule date de référence pour le calcul et l'empreinte (N8b).
    const referenceDate = new Date();

    let candidate: CraapEvaluationCandidate | undefined;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // C1.2 : advisory lock en première instruction (ordre anti-deadlock).
        await this.lockQualificationWrite(tx, input.projectId, input.processedItemId);
        const context = await this.buildEvaluationContext(tx, input, referenceDate);
        const serverValues = this.buildServerValues(input, context, llm?.operationId ?? null);
        const comparable: CraapEvaluationCandidate = { ...input, ...serverValues };
        candidate = comparable;

        // D2 : idempotence avant toute opération à effet de rejet.
        const existing = await tx.craapEvaluation.findUnique({
          where: {
            project_id_processed_item_id_input_fingerprint: {
              project_id: comparable.projectId,
              processed_item_id: comparable.processedItemId,
              input_fingerprint: comparable.inputFingerprint,
            },
          },
        });
        if (existing) {
          if (!sameEvaluation(existing as EvaluationRow, comparable)) {
            this.conflictOnDuplicate('Conflit d\'idempotence CRAAP (payload différent pour la même empreinte)');
          }
          return { created: false, evaluation: existing };
        }

        const verified = this.applyAnchorVerification(input, context.source);
        const toPersist: CraapEvaluationCandidate = { ...verified, ...serverValues };
        candidate = toPersist;
        // C1.3 : contrôle de fraîcheur sur la création réelle uniquement.
        this.assertQualificationFresh(toPersist.qualificationId ?? null, context.currentQualificationId);

        const created = await tx.craapEvaluation.create({
          data: this.buildEvaluationData(toPersist, actor),
        });
        return { created: true, evaluation: created };
      });
    } catch (error) {
      if (isP2002(error) && candidate) {
        const raced = await this.prisma.craapEvaluation.findUnique({
          where: {
            project_id_processed_item_id_input_fingerprint: {
              project_id: candidate.projectId,
              processed_item_id: candidate.processedItemId,
              input_fingerprint: candidate.inputFingerprint,
            },
          },
        });
        if (!raced) {
          this.conflictOnDuplicate();
        }
        if (!sameEvaluation(raced as EvaluationRow, candidate)) {
          this.conflictOnDuplicate('Conflit d\'idempotence CRAAP (payload différent pour la même empreinte)');
        }
        return { created: false, evaluation: raced };
      }
      if (isP2003(error)) {
        throw new BadRequestException(
          'Référence CRAAP invalide (projet/document/qualification incohérent)',
        );
      }
      throw error;
    }
  }

  /**
   * Verrouille la ligne de l'évaluation ciblée pendant la transaction afin de
   * sérialiser les reviews concurrentes sur la même évaluation (A9/R3).
   * Le contrôle d'évaluation remplacée est ensuite relu après acquisition du
   * verrou, dans la même transaction.
   */
  private async lockEvaluationRow(
    tx: Tx,
    projectId: string,
    processedItemId: string,
    evaluationId: string,
  ): Promise<void> {
    await tx.$queryRaw`
      SELECT "id" FROM "CraapEvaluation"
      WHERE "id" = ${evaluationId}
        AND "project_id" = ${projectId}
        AND "processed_item_id" = ${processedItemId}
      FOR UPDATE
    `;
  }

  /**
   * Retourne l'identifiant de l'évaluation corrigée si une review CORRECTED
   * référence réellement `evaluationId` comme origine et pointe vers une
   * évaluation HUMAN_CORRECTION existante ; sinon null.
   * Aucune déduction sur un statut ou une supposition.
   */
  private async findReplacementTarget(
    db: Db,
    projectId: string,
    processedItemId: string,
    evaluationId: string,
  ): Promise<string | null> {
    const corrections =
      (await db.craapEvaluationReview.findMany({
        where: {
          project_id: projectId,
          processed_item_id: processedItemId,
          craap_evaluation_id: evaluationId,
          action: 'CORRECTED',
          corrected_evaluation_id: { not: null },
        },
        select: { corrected_evaluation_id: true },
      })) ?? [];
    for (const correction of corrections) {
      const correctedId = correction?.corrected_evaluation_id;
      if (!correctedId) continue;
      const corrected = await db.craapEvaluation.findFirst({
        where: {
          id: correctedId,
          project_id: projectId,
          processed_item_id: processedItemId,
          origin: 'HUMAN_CORRECTION',
        },
        select: { id: true },
      });
      if (corrected) return corrected.id as string;
    }
    return null;
  }

  private async assertNotReplaced(
    tx: Tx,
    projectId: string,
    processedItemId: string,
    evaluationId: string,
  ): Promise<void> {
    const replacementId = await this.findReplacementTarget(
      tx,
      projectId,
      processedItemId,
      evaluationId,
    );
    if (replacementId) {
      throw new ConflictException(
        `Évaluation CRAAP ${evaluationId} remplacée par la correction ${replacementId} : aucune nouvelle review n'est autorisée`,
      );
    }
  }

  /**
   * État effectif A9 en lecture seule (R1/R2/R6).
   * - reviews triées created_at ASC, id ASC, jamais modifiées ;
   * - dernière review = état effectif ;
   * - aucune écriture.
   */
  /**
   * C2 : résolution déterministe de la chaîne de corrections.
   *
   * - une arête `CORRECTED` par origin au plus est retenue : la dernière selon
   *   `(created_at ASC, id ASC)` ; les précédentes vont dans `supersededEdges` ;
   * - une arête retenue est classée VALIDE ou INVALIDE (MISSING, OUT_OF_SCOPE,
   *   BAD_ORIGIN), jamais écartée silencieusement ;
   * - la marche suit les arêtes valides jusqu'au terminal ; `INVALID_REFERENCE`
   *   est prioritaire sur `CYCLE` ;
   * - aucune écriture : historique append-only.
   */
  private async computeEffectiveEvaluation(
    db: Db,
    projectId: string,
    processedItemId: string,
  ): Promise<CraapEffectiveEvaluationResult> {
    const rawReviews =
      (await db.craapEvaluationReview.findMany({
        where: { project_id: projectId, processed_item_id: processedItemId },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      })) ?? [];

    const timeOf = (row: any): number => {
      const value = row?.created_at;
      const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
      return Number.isFinite(time) ? time : 0;
    };
    const reviews = [...rawReviews].sort((a: any, b: any) => {
      const diff = timeOf(a) - timeOf(b);
      if (diff !== 0) return diff;
      return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
    });

    if (reviews.length === 0) {
      return {
        state: 'NO_REVIEWS',
        reviews: [],
        latestReview: null,
        effectiveEvaluationId: null,
        effectiveEvaluation: null,
        originEvaluationId: null,
        correctedEvaluationId: null,
        resolutionIssue: null,
        resolutionDetail: null,
      };
    }

    const latestReview = reviews[reviews.length - 1] as Record<string, any>;
    const state = latestReview.action as CraapEffectiveStateValue;
    const originEvaluationId: string | null = latestReview.craap_evaluation_id ?? null;

    // Jeu d'évaluations du périmètre + cibles hors périmètre pour distinguer
    // MISSING de OUT_OF_SCOPE sans jamais écarter une arête.
    const inScopeRows =
      (await db.craapEvaluation.findMany({
        where: { project_id: projectId, processed_item_id: processedItemId },
        select: { id: true, project_id: true, processed_item_id: true, origin: true },
      })) ?? [];
    const inScope = new Map<string, Record<string, any>>(
      (inScopeRows as Record<string, any>[]).map((row) => [String(row.id), row]),
    );

    const correctionEdges = reviews.filter(
      (review: any) =>
        review.action === 'CORRECTED' &&
        typeof review.corrected_evaluation_id === 'string' &&
        review.corrected_evaluation_id.length > 0,
    );
    const missingTargetIds = [
      ...new Set(
        correctionEdges
          .map((review: any) => String(review.corrected_evaluation_id))
          .filter((id: string) => !inScope.has(id)),
      ),
    ];
    const elsewhereRows =
      missingTargetIds.length > 0 && typeof db.craapEvaluation.findMany === 'function'
        ? (await db.craapEvaluation.findMany({
            where: { id: { in: missingTargetIds } },
            select: { id: true, project_id: true, processed_item_id: true, origin: true },
          })) ?? []
        : [];
    const elsewhere = new Map<string, Record<string, any>>(
      (elsewhereRows as Record<string, any>[]).map((row) => [String(row.id), row]),
    );

    const classifyTarget = (
      targetId: string,
    ): 'MISSING' | 'OUT_OF_SCOPE' | 'BAD_ORIGIN' | null => {
      const inPérimètre = inScope.get(targetId);
      if (inPérimètre) {
        return inPérimètre.origin === 'HUMAN_CORRECTION' ? null : 'BAD_ORIGIN';
      }
      const other = elsewhere.get(targetId);
      if (!other) return 'MISSING';
      if (
        other.project_id !== projectId ||
        other.processed_item_id !== processedItemId
      ) {
        return 'OUT_OF_SCOPE';
      }
      return other.origin === 'HUMAN_CORRECTION' ? null : 'BAD_ORIGIN';
    };

    // D7 / N6a : une seule arête retenue par origin, exclusivité des maps.
    const byOrigin = new Map<string, any[]>();
    for (const review of correctionEdges) {
      const originId = String((review as any).craap_evaluation_id);
      const list = byOrigin.get(originId) ?? [];
      list.push(review);
      byOrigin.set(originId, list);
    }

    const validEdges = new Map<string, { targetId: string }>();
    const invalidEdges = new Map<
      string,
      { targetId: string; reason: 'MISSING' | 'OUT_OF_SCOPE' | 'BAD_ORIGIN' }
    >();
    const supersededEdges: CraapSupersededEdge[] = [];

    for (const [originId, list] of byOrigin) {
      const last = list[list.length - 1];
      for (const earlier of list.slice(0, -1)) {
        supersededEdges.push({
          originId,
          targetId: (earlier as any).corrected_evaluation_id ?? null,
          createdAt: (earlier as any).created_at ?? null,
        });
      }
      const targetId = String((last as any).corrected_evaluation_id);
      const reason = classifyTarget(targetId);
      if (reason === null) {
        validEdges.set(originId, { targetId });
      } else {
        invalidEdges.set(originId, { targetId, reason });
      }
    }

    let correctedEvaluationId: string | null = null;
    let start: string | null = null;
    if (state === 'VALIDATED') {
      start = originEvaluationId;
    } else if (state === 'CORRECTED') {
      correctedEvaluationId = latestReview.corrected_evaluation_id ?? null;
      // Le départ est l'origin de la dernière correction : la marche évalue
      // d'abord l'arête retenue de cet origin, invalide comprise (C2).
      start = originEvaluationId;
    }

    let resolutionIssue: 'CYCLE' | 'INVALID_REFERENCE' | null = null;
    let resolutionDetail: 'MISSING' | 'OUT_OF_SCOPE' | 'BAD_ORIGIN' | null = null;
    const visited = new Set<string>();
    let current: string | null = start;

    while (current) {
      const invalid = invalidEdges.get(current);
      if (invalid) {
        resolutionIssue = 'INVALID_REFERENCE';
        resolutionDetail = invalid.reason;
        current = null;
        break;
      }
      if (visited.has(current)) {
        resolutionIssue = 'CYCLE';
        current = null;
        break;
      }
      // Point de départ absent du périmètre fourni : jamais ignoré silencieusement.
      // L'origine n'est pas contrôlée ici : une évaluation VALIDATED peut être
      // PROPOSED_RULE, seule la présence et le périmètre comptent.
      if (!inScope.has(current)) {
        const other = elsewhere.get(current);
        resolutionIssue = 'INVALID_REFERENCE';
        resolutionDetail = other ? 'OUT_OF_SCOPE' : 'MISSING';
        current = null;
        break;
      }
      visited.add(current);
      const edge = validEdges.get(current);
      if (!edge) break;
      current = edge.targetId;
    }

    const effectiveEvaluationId = resolutionIssue === null ? current : null;

    let effectiveEvaluation: unknown = null;
    if (effectiveEvaluationId) {
      effectiveEvaluation = await db.craapEvaluation.findFirst({
        where: {
          id: effectiveEvaluationId,
          project_id: projectId,
          processed_item_id: processedItemId,
        },
      });
    }

    return {
      state,
      reviews,
      latestReview,
      effectiveEvaluationId,
      effectiveEvaluation,
      originEvaluationId,
      correctedEvaluationId,
      resolutionIssue,
      resolutionDetail,
      ...(supersededEdges.length > 0 ? { supersededEdges } : {}),
    };
  }

  async getEffectiveEvaluation(
    projectId: string,
    processedItemId: string,
    actorUserId: string,
  ): Promise<CraapEffectiveEvaluationResult> {
    await this.assertProjectReadAccess(projectId, actorUserId);
    await this.assertProjectItemExists(this.prisma, projectId, processedItemId);
    return this.computeEffectiveEvaluation(this.prisma, projectId, processedItemId);
  }

  async listReviews(projectId: string, craapEvaluationId: string, actorUserId: string) {
    await this.assertProjectReadAccess(projectId, actorUserId);
    const evaluation = await this.prisma.craapEvaluation.findFirst({
      where: { id: craapEvaluationId, project_id: projectId },
      select: { id: true },
    });
    if (!evaluation) {
      throw new NotFoundException(`Évaluation CRAAP ${craapEvaluationId} introuvable`);
    }
    return this.prisma.craapEvaluationReview.findMany({
      where: { project_id: projectId, craap_evaluation_id: craapEvaluationId },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
  }

  /**
   * Compare une review existante au payload normalisé. Retourne l'éventuelle
   * évaluation corrigée liée ; lève 409 si la clé a été réutilisée avec un
   * contenu différent.
   */
  private async compareExistingReview(
    db: Db,
    existing: EvaluationRow,
    input: CraapReviewInput,
    candidateCorrected?: CraapEvaluationInput,
  ): Promise<{ correctedEvaluation?: unknown }> {
    if (
      existing.project_id !== input.projectId ||
      existing.processed_item_id !== input.processedItemId
    ) {
      this.conflictOnDuplicate('Conflit d\'idempotence CRAAP (review hors périmètre)');
    }
    if ((existing.comment ?? null) !== (input.comment ?? null)) {
      this.conflictOnDuplicate('Conflit d\'idempotence CRAAP (commentaire différent pour la même clé)');
    }
    if (input.action === 'CORRECTED') {
      if (!existing.corrected_evaluation_id || !candidateCorrected) {
        this.conflictOnDuplicate();
      }
      const correctedEvaluation = await db.craapEvaluation.findUnique({
        where: { id: existing.corrected_evaluation_id as string },
      });
      if (!correctedEvaluation || !sameEvaluation(correctedEvaluation as EvaluationRow, candidateCorrected)) {
        this.conflictOnDuplicate('Conflit d\'idempotence CRAAP (correction différente pour la même clé)');
      }
      return { correctedEvaluation };
    }
    if (existing.corrected_evaluation_id) {
      this.conflictOnDuplicate('Conflit d\'idempotence CRAAP (review différente pour la même clé)');
    }
    return {};
  }

  /**
   * Crée une review humaine (append-only). Idempotente par
   * (craap_evaluation_id, reviewer_user_id, action, idempotency_key).
   * L'identité du reviewer vient du contexte authentifié, jamais du payload.
   * CORRECTED est atomique : tout P2002 annule la transaction complète.
   */
  async createReview(raw: unknown, actorUserId: string): Promise<CreateCraapReviewResult> {
    const actor = this.assertActor(actorUserId);
    const input = normalizeCraapReviewInput(raw);
    await this.assertReviewPermission(input.projectId, actor);
    const referenceDate = new Date();

    let candidateCorrected: CraapEvaluationInput | undefined;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // C1.2 : advisory lock en première instruction, avant le row lock.
        await this.lockQualificationWrite(tx, input.projectId, input.processedItemId);
        await this.assertProjectItemExists(tx, input.projectId, input.processedItemId);

        const evaluation = await tx.craapEvaluation.findFirst({
          where: {
            id: input.craapEvaluationId,
            project_id: input.projectId,
            processed_item_id: input.processedItemId,
          },
          select: { id: true, project_id: true, processed_item_id: true },
        });
        if (!evaluation) {
          throw new NotFoundException(
            'Évaluation CRAAP introuvable pour ce projet/document',
          );
        }

        // Sérialise les reviews concurrentes sur la même évaluation.
        await this.lockEvaluationRow(
          tx,
          input.projectId,
          input.processedItemId,
          input.craapEvaluationId,
        );

        if (input.action === 'CORRECTED') {
          // Aucune vérification à effet de rejet avant le lookup idempotent (D15).
          candidateCorrected = this.buildCorrectedInput(input);
        }

        const existing = await tx.craapEvaluationReview.findUnique({
          where: {
            craap_evaluation_id_reviewer_user_id_action_idempotency_key: {
              craap_evaluation_id: input.craapEvaluationId,
              reviewer_user_id: actor,
              action: input.action,
              idempotency_key: input.idempotencyKey,
            },
          },
        });
        if (existing) {
          const compared = await this.compareExistingReview(
            tx,
            existing as EvaluationRow,
            input,
            candidateCorrected,
          );
          return {
            created: false,
            review: existing,
            ...(compared.correctedEvaluation !== undefined
              ? { correctedEvaluation: compared.correctedEvaluation }
              : {}),
          };
        }

        // A9/R3-R4 : une évaluation remplacée n'accepte plus aucune nouvelle
        // review ; après CORRECTED, la validation doit viser l'évaluation
        // corrigée HUMAN_CORRECTION.
        await this.assertNotReplaced(
          tx,
          input.projectId,
          input.processedItemId,
          input.craapEvaluationId,
        );

        if (input.action === 'CORRECTED') {
          if (!candidateCorrected) {
            throw new BadRequestException('correctedEvaluation est obligatoire pour une correction');
          }

          const context = await this.buildEvaluationContext(
            tx,
            candidateCorrected,
            referenceDate,
          );
          // D19(a) : l'identité de l'opération est l'évaluation corrigée.
          const serverValues = this.buildServerValues(
            candidateCorrected,
            context,
            input.craapEvaluationId,
          );
          this.assertQualificationFresh(
            candidateCorrected.qualificationId ?? null,
            context.currentQualificationId,
          );
          const toPersist = {
            ...this.applyAnchorVerification(candidateCorrected, context.source),
            ...serverValues,
          } as CraapEvaluationCandidate;
          candidateCorrected = toPersist;

          const correctedFingerprint = toPersist.inputFingerprint;
          let correctedEvaluation = await tx.craapEvaluation.findUnique({
            where: {
              project_id_processed_item_id_input_fingerprint: {
                project_id: input.projectId,
                processed_item_id: input.processedItemId,
                input_fingerprint: correctedFingerprint,
              },
            },
          });

          if (correctedEvaluation && !sameEvaluation(correctedEvaluation as EvaluationRow, toPersist)) {
            this.conflictOnDuplicate('Conflit d\'idempotence CRAAP (évaluation corrigée au payload différent)');
          }

          if (!correctedEvaluation) {
            correctedEvaluation = await tx.craapEvaluation.create({
              data: this.buildEvaluationData(toPersist, actor),
            });
          }

          if (correctedEvaluation.id === input.craapEvaluationId) {
            throw new BadRequestException(
              "L'évaluation corrigée ne peut pas référencer la même évaluation",
            );
          }

          const review = await tx.craapEvaluationReview.create({
            data: {
              project_id: input.projectId,
              processed_item_id: input.processedItemId,
              craap_evaluation_id: input.craapEvaluationId,
              action: input.action,
              reviewer_user_id: actor,
              comment: input.comment ?? null,
              idempotency_key: input.idempotencyKey,
              corrected_evaluation_id: correctedEvaluation.id,
            },
          });

          return { created: true, review, correctedEvaluation };
        }

        const review = await tx.craapEvaluationReview.create({
          data: {
            project_id: input.projectId,
            processed_item_id: input.processedItemId,
            craap_evaluation_id: input.craapEvaluationId,
            action: input.action,
            reviewer_user_id: actor,
            comment: input.comment ?? null,
            idempotency_key: input.idempotencyKey,
            corrected_evaluation_id: null,
          },
        });
        return { created: true, review };
      });
    } catch (error) {
      if (isP2002(error)) {
        // La transaction a été annulée : aucune évaluation corrigée orpheline.
        const raced = await this.prisma.craapEvaluationReview.findUnique({
          where: {
            craap_evaluation_id_reviewer_user_id_action_idempotency_key: {
              craap_evaluation_id: input.craapEvaluationId,
              reviewer_user_id: actor,
              action: input.action,
              idempotency_key: input.idempotencyKey,
            },
          },
        });
        if (!raced) {
          this.conflictOnDuplicate();
        }
        const compared = await this.compareExistingReview(
          this.prisma,
          raced as EvaluationRow,
          input,
          candidateCorrected,
        );
        return {
          created: false,
          review: raced,
          ...(compared.correctedEvaluation !== undefined
            ? { correctedEvaluation: compared.correctedEvaluation }
            : {}),
        };
      }
      if (isP2003(error)) {
        throw new BadRequestException(
          'Référence CRAAP invalide (projet/document/évaluation incohérent)',
        );
      }
      throw error;
    }
  }

  /**
   * Erreur de conflit explicite quand une écriture viole l'unicité et qu'on
   * ne peut pas relire un existant identique (cas anormal ou payload différent).
   */
  private conflictOnDuplicate(message = "Conflit d'idempotence CRAAP"): never {
    throw new ConflictException(message);
  }
}
