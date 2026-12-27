/**
 * Service de persistance de la qualification (P3.3).
 *
 * Seul composant autorisé à écrire dans `DocumentQualification`, en append-only.
 * Le moteur pur (`qualification.engine.ts`) ne fait aucune I/O.
 *
 * Garanties (plan §10.3) :
 *  - appartenance au projet vérifiée (`where { id, project_id }`) ;
 *  - idempotence par `config_hash` + `document_fingerprint` ;
 *  - historique conservé via `supersedes_id` (aucun update/delete) ;
 *  - anti-course par verrou consultatif transactionnel pris avant la lecture.
 */
import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { computeConfigHash, buildConfigSnapshot, buildEffectiveConfig } from './qualification-config';
import { qualifyDocument } from './qualification.engine';
import { CraapPipelineBridgeService } from './craap/craap-pipeline-bridge.service';
import { computeDocumentFingerprint } from './document-fingerprint';
import {
  DOCUMENT_SELECT,
  toHistoryView,
  toQualificationView,
} from './qualification.view';
import {
  EffectiveQualificationConfig,
  NearDuplicateInfo,
  QualificationDocument,
  QualificationPersistResult,
  QualificationResult,
  QualificationTriggerName,
} from './qualification.types';

export interface PreparedQualification {
  projectId: string;
  processedItemId: string;
  config: EffectiveQualificationConfig;
  configHash: string;
  configSnapshot: Record<string, unknown>;
  fingerprint: string;
  result: QualificationResult;
  /** Statut de quasi-doublon au moment du calcul (T-4.5). */
  nearDuplicateStatus: 'NONE' | 'SUSPECTED';
}

/** Configuration effective d'un projet + empreintes, chargée une seule fois. */
export interface ProjectQualificationConfig {
  config: EffectiveQualificationConfig;
  configHash: string;
  configSnapshot: Record<string, unknown>;
}

/** Filtres de lecture de la liste des qualifications courantes. */
export interface QualificationListQuery {
  decision?: string;
  geo_decision?: string;
  search?: string;
  page?: number;
  limit?: number;
}

/** Bornes de re-qualification en lot (aucune file asynchrone : T-7.1/T-7.3). */
export interface QualificationRunOptions {
  limit?: number;
  onlyStale?: boolean;
}

type ProcessedItemRow = {
  id: string;
  project_id: string;
  title: string | null;
  content_clean: string | null;
  content_excerpt: string | null;
  language: string | null;
  source_type: string | null;
  source_name: string | null;
  source_url: string | null;
  article_url: string | null;
  published_at: Date | null;
  /** `metadata.duplicate` est écrit par le pré-traitement (T-4.5). */
  metadata?: unknown;
};

/**
 * Lit `ProcessedItem.metadata.duplicate` sans faire confiance à sa forme.
 * Absent ou illisible ⇒ `NONE` (aucun effet sur la décision).
 */
export function readNearDuplicate(metadata: unknown): NearDuplicateInfo {
  const none: NearDuplicateInfo = {
    status: 'NONE',
    score: null,
    of_processed_item_id: null,
    method: null,
    version: null,
  };
  if (!metadata || typeof metadata !== 'object') return none;
  const duplicate = (metadata as Record<string, unknown>).duplicate;
  if (!duplicate || typeof duplicate !== 'object') return none;
  const raw = duplicate as Record<string, unknown>;
  return {
    status: raw.status === 'SUSPECTED' ? 'SUSPECTED' : 'NONE',
    score: typeof raw.score === 'number' ? raw.score : null,
    of_processed_item_id:
      typeof raw.of_processed_item_id === 'string'
        ? raw.of_processed_item_id
        : null,
    method: typeof raw.method === 'string' ? raw.method : null,
    version: typeof raw.version === 'string' ? raw.version : null,
  };
}

function toQualificationDocument(row: ProcessedItemRow): QualificationDocument {
  return {
    processedItemId: row.id,
    title: row.title,
    contentClean: row.content_clean,
    contentExcerpt: row.content_excerpt,
    language: row.language,
    sourceType: row.source_type,
    sourceName: row.source_name,
    sourceUrl: row.source_url,
    articleUrl: row.article_url,
    publishedAt: row.published_at,
  };
}

@Injectable()
export class QualificationService {
  private readonly logger = new Logger(QualificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly craapBridge?: CraapPipelineBridgeService,
  ) {}

  /** A1 : relie la qualification manuelle/requalification au pont CRAAP (non bloquant). */
  private async triggerCraapAfterQualification(projectId: string, processedItemId: string): Promise<void> {
    if (!this.craapBridge) return;
    try {
      await this.craapBridge.evaluateAfterQualification(projectId, processedItemId);
    } catch (error) {
      this.logger.warn(
        `[CRAAP] évaluation post-qualification ignorée pour ${processedItemId} : ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Qualifie un document pour un projet.
   * Lève `NotFoundException` si le document n'appartient pas au projet.
   */
  async qualifyDocument(
    projectId: string,
    processedItemId: string,
    trigger: QualificationTriggerName = 'MANUAL',
  ): Promise<QualificationPersistResult> {
    const item = await this.prisma.processedItem.findFirst({
      where: { id: processedItemId, project_id: projectId },
    });
    if (!item) {
      throw new NotFoundException(
        `Document ${processedItemId} introuvable pour le projet ${projectId}`,
      );
    }

    const prepared = await this.prepare(projectId, item as unknown as ProcessedItemRow);
    const outcome = await this.prisma.$transaction((tx) =>
      this.persistInTransaction(tx, prepared, trigger),
    );
    if (outcome.created) {
      await this.triggerCraapAfterQualification(projectId, processedItemId);
    }
    return outcome;
  }

  /**
   * Charge la configuration, calcule le snapshot/hash, l'empreinte et le
   * résultat du moteur. Aucune écriture.
   */
  async prepare(
    projectId: string,
    item: ProcessedItemRow,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    preloaded?: ProjectQualificationConfig,
  ): Promise<PreparedQualification> {
    const bundle =
      preloaded ?? (await this.loadProjectConfig(projectId, client));

    const document = toQualificationDocument(item);
    const fingerprint = computeDocumentFingerprint(document);
    const nearDuplicate = readNearDuplicate(item.metadata);

    const result = qualifyDocument({
      projectId,
      document,
      config: bundle.config,
      nearDuplicate,
    });

    return {
      projectId,
      processedItemId: item.id,
      config: bundle.config,
      configHash: bundle.configHash,
      configSnapshot: bundle.configSnapshot,
      fingerprint,
      result,
      nearDuplicateStatus: nearDuplicate.status,
    };
  }

  /**
   * Charge la configuration effective du projet (mots-clés, périmètres,
   * concurrents, réglages). Lecture seule, réutilisable pour qualifier un lot
   * sans relire la configuration à chaque document.
   */
  async loadProjectConfig(
    projectId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<ProjectQualificationConfig> {
    const project = await client.project.findUnique({
      where: { id: projectId },
      select: { qualification_config: true, qualification_config_version: true },
    });
    if (!project) {
      throw new NotFoundException(`Projet ${projectId} introuvable`);
    }

    const [keywords, perimeters, competitors] = await Promise.all([
      client.projectKeyword.findMany({
        where: { project_id: projectId, is_active: true },
      }),
      client.projectPerimeter.findMany({
        where: { project_id: projectId, is_active: true },
      }),
      client.competitor.findMany({
        where: { project_id: projectId, is_active: true },
      }),
    ]);

    const config = buildEffectiveConfig(
      project as never,
      keywords as never,
      perimeters as never,
      competitors as never,
    );

    return {
      config,
      configHash: computeConfigHash(config),
      configSnapshot: buildConfigSnapshot(config),
    };
  }

  /**
   * Persistance append-only dans une transaction. Exposé pour le test de
   * rollback (sous-cas 8f) ; l'appel nominal passe par `qualifyDocument`.
   */
  async persistInTransaction(
    tx: Prisma.TransactionClient,
    prepared: PreparedQualification,
    trigger: QualificationTriggerName = 'MANUAL',
  ): Promise<QualificationPersistResult> {
    const lockKey = `qualification:${prepared.projectId}:${prepared.processedItemId}`;
    // Première instruction de la transaction, tenue jusqu'au commit.
    // La sous-requête évite que Prisma ne désérialise la colonne `void` renvoyée
    // par `pg_advisory_xact_lock`.
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS lock`;

    const latest = await tx.documentQualification.findFirst({
      where: {
        project_id: prepared.projectId,
        processed_item_id: prepared.processedItemId,
      },
      orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
    });

    const latestFingerprint = this.readFingerprint(latest?.matches);
    if (
      latest &&
      latest.config_hash === prepared.configHash &&
      latestFingerprint === prepared.fingerprint &&
      this.readNearDuplicateStatus(latest.matches) === prepared.nearDuplicateStatus
    ) {
      return {
        created: false,
        qualificationId: latest.id,
        result: prepared.result,
      };
    }

    const created = await tx.documentQualification.create({
      data: {
        project_id: prepared.projectId,
        processed_item_id: prepared.processedItemId,
        decision: prepared.result.decision,
        geo_decision: prepared.result.geoDecision,
        relevance_score: prepared.result.relevanceScore,
        keyword_score: prepared.result.keywordScore,
        geo_score: prepared.result.geoScore,
        competitor_score: prepared.result.competitorScore,
        found_required: prepared.result.foundRequired,
        found_context: prepared.result.foundContext,
        found_excluded: prepared.result.foundExcluded,
        found_perimeters: prepared.result.foundPerimeters,
        found_competitors: prepared.result.foundCompetitors,
        matches: prepared.result.matches as unknown as Prisma.InputJsonValue,
        reasons: prepared.result.reasons as unknown as Prisma.InputJsonValue,
        config_version: prepared.config.configVersion,
        config_hash: prepared.configHash,
        config_snapshot: prepared.configSnapshot as Prisma.InputJsonValue,
        trigger: trigger as never,
        supersedes_id: latest?.id ?? null,
      },
    });

    return {
      created: true,
      qualificationId: created.id,
      result: prepared.result,
    };
  }

  // ─── Lectures (T-5.7) ──────────────────────────────────────────────────────
  // Aucune écriture ici : la consultation ne modifie jamais une décision.

  /** Liste paginée des décisions **courantes** (tête de chaîne d'historique). */
  async list(projectId: string, query: QualificationListQuery = {}) {
    const page = Math.max(1, Math.floor(Number(query.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(query.limit) || 20)));

    const where: Prisma.DocumentQualificationWhereInput = {
      project_id: projectId,
      // `none` = aucune ligne ne supersède celle-ci → décision courante.
      superseded_by: { none: {} },
    };
    if (query.decision) where.decision = query.decision as never;
    if (query.geo_decision) where.geo_decision = query.geo_decision as never;

    const search = query.search?.trim();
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
        include: { processed_item: { select: DOCUMENT_SELECT } },
      }),
      this.prisma.documentQualification.count({ where }),
    ]);

    return {
      data: rows.map((row) => toQualificationView(row, 'list')),
      total,
      page,
      limit,
      pages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  /** Compteurs par décision + couverture (qualifiés / traités). */
  async summary(projectId: string) {
    const currentWhere: Prisma.DocumentQualificationWhereInput = {
      project_id: projectId,
      superseded_by: { none: {} },
    };

    const [grouped, totalProcessed, totalQualified] = await Promise.all([
      this.prisma.documentQualification.groupBy({
        by: ['decision'],
        where: currentWhere,
        _count: { _all: true },
      }),
      this.prisma.processedItem.count({ where: { project_id: projectId } }),
      this.prisma.documentQualification.count({ where: currentWhere }),
    ]);

    const counts: Record<'KEEP' | 'REVIEW' | 'EXCLUDE', number> = {
      KEEP: 0,
      REVIEW: 0,
      EXCLUDE: 0,
    };
    for (const group of grouped) {
      counts[group.decision] = group._count._all;
    }

    return {
      total_processed: totalProcessed,
      total_qualified: totalQualified,
      unqualified: Math.max(0, totalProcessed - totalQualified),
      coverage:
        totalProcessed === 0 ? 0 : totalQualified / totalProcessed,
      counts,
    };
  }

  /** Détail d'une décision + chaîne d'historique complète du document. */
  async findById(projectId: string, qualificationId: string) {
    const row = await this.prisma.documentQualification.findFirst({
      where: { id: qualificationId, project_id: projectId },
      include: { processed_item: { select: DOCUMENT_SELECT } },
    });
    if (!row) {
      throw new NotFoundException(
        `Qualification ${qualificationId} introuvable pour le projet ${projectId}`,
      );
    }

    const history = await this.prisma.documentQualification.findMany({
      where: {
        project_id: projectId,
        processed_item_id: row.processed_item_id,
      },
      orderBy: [{ evaluated_at: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        decision: true,
        geo_decision: true,
        trigger: true,
        evaluated_at: true,
        config_version: true,
        config_hash: true,
        supersedes_id: true,
        relevance_score: true,
      },
    });
    const current = await this.prisma.documentQualification.findFirst({
      where: {
        project_id: projectId,
        processed_item_id: row.processed_item_id,
        superseded_by: { none: {} },
      },
      select: { id: true },
    });

    return {
      qualification: toQualificationView(row, 'detail'),
      history: history.map(toHistoryView),
      history_count: history.length,
      is_current: current?.id === row.id,
    };
  }

  /** Dernière décision courante d'un document (404 si jamais qualifié). */
  async findLatestForItem(projectId: string, processedItemId: string) {
    const row = await this.prisma.documentQualification.findFirst({
      where: {
        project_id: projectId,
        processed_item_id: processedItemId,
        superseded_by: { none: {} },
      },
      include: { processed_item: { select: DOCUMENT_SELECT } },
    });
    if (!row) {
      throw new NotFoundException(
        `Aucune qualification pour le document ${processedItemId} du projet ${projectId}`,
      );
    }
    return toQualificationView(row, 'detail');
  }

  /**
   * Re-qualification bornée et séquentielle d'un projet.
   * `onlyStale` ne retient que les documents non qualifiés ou dont la
   * configuration/le contenu a changé. Aucune file : T-7.1/T-7.3 hors périmètre.
   */
  async runProject(
    projectId: string,
    options: QualificationRunOptions = {},
  ): Promise<{
    project_id: string;
    scanned: number;
    selected: number;
    created: number;
    unchanged: number;
    failed: number;
    errors: Array<{ processed_item_id: string; message: string }>;
    trigger: QualificationTriggerName;
  }> {
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(options.limit) || 50)),
    );
    const onlyStale = options.onlyStale !== false;
    const bundle = await this.loadProjectConfig(projectId);

    // On scanne un peu plus large que la limite pour trouver des documents
    // obsolètes sans parcourir toute la table.
    const scanLimit = onlyStale ? Math.max(limit * 5, 200) : limit;
    const candidates = await this.prisma.processedItem.findMany({
      where: { project_id: projectId },
      orderBy: [{ processed_at: 'desc' }, { id: 'desc' }],
      take: scanLimit,
      include: {
        qualifications: {
          orderBy: [{ evaluated_at: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
    });

    const selected = candidates
      .filter((item) => {
        if (!onlyStale) return true;
        const latest = item.qualifications[0];
        if (!latest) return true;
        if (latest.config_hash !== bundle.configHash) return true;
        const fingerprint = computeDocumentFingerprint(
          toQualificationDocument(item as unknown as ProcessedItemRow),
        );
        if (this.readFingerprint(latest.matches) !== fingerprint) return true;
        // Le statut de quasi-doublon peut apparaître après une première
        // qualification : il fait partie de l'état décisionnel, donc il rend
        // la décision obsolète même si le contenu n'a pas changé.
        const nearDuplicateStatus = readNearDuplicate(item.metadata).status;
        return this.readNearDuplicateStatus(latest.matches) !== nearDuplicateStatus;
      })
      .slice(0, limit);

    const trigger: QualificationTriggerName = onlyStale
      ? 'RECONFIGURATION'
      : 'MANUAL';

    let created = 0;
    let unchanged = 0;
    let failed = 0;
    const errors: Array<{ processed_item_id: string; message: string }> = [];

    for (const item of selected) {
      try {
        const prepared = await this.prepare(
          projectId,
          item as unknown as ProcessedItemRow,
          this.prisma,
          bundle,
        );
        const result = await this.prisma.$transaction((tx) =>
          this.persistInTransaction(tx, prepared, trigger),
        );
        if (result.created) {
          created += 1;
          await this.triggerCraapAfterQualification(projectId, item.id);
        } else {
          unchanged += 1;
        }
      } catch (error) {
        failed += 1;
        errors.push({
          processed_item_id: item.id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      project_id: projectId,
      scanned: candidates.length,
      selected: selected.length,
      created,
      unchanged,
      failed,
      errors,
      trigger,
    };
  }

  private readFingerprint(matches: unknown): string | null {
    if (!matches || typeof matches !== 'object') return null;
    const meta = (matches as Record<string, unknown>).meta;
    if (!meta || typeof meta !== 'object') return null;
    const fingerprint = (meta as Record<string, unknown>).document_fingerprint;
    return typeof fingerprint === 'string' ? fingerprint : null;
  }

  /** Statut de quasi-doublon persisté dans `matches.meta.near_duplicate`. */
  private readNearDuplicateStatus(matches: unknown): 'NONE' | 'SUSPECTED' {
    if (!matches || typeof matches !== 'object') return 'NONE';
    const meta = (matches as Record<string, unknown>).meta;
    if (!meta || typeof meta !== 'object') return 'NONE';
    const duplicate = (meta as Record<string, unknown>).near_duplicate;
    if (!duplicate || typeof duplicate !== 'object') return 'NONE';
    return (duplicate as Record<string, unknown>).status === 'SUSPECTED'
      ? 'SUSPECTED'
      : 'NONE';
  }
}
