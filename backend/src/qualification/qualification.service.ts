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
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { computeConfigHash, buildConfigSnapshot, buildEffectiveConfig } from './qualification-config';
import { qualifyDocument } from './qualification.engine';
import { computeDocumentFingerprint } from './document-fingerprint';
import {
  EffectiveQualificationConfig,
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
};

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
  constructor(private readonly prisma: PrismaService) {}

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
    return this.prisma.$transaction((tx) =>
      this.persistInTransaction(tx, prepared, trigger),
    );
  }

  /**
   * Charge la configuration, calcule le snapshot/hash, l'empreinte et le
   * résultat du moteur. Aucune écriture.
   */
  async prepare(
    projectId: string,
    item: ProcessedItemRow,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PreparedQualification> {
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

    const config = buildEffectiveConfig(project as never, keywords as never, perimeters as never, competitors as never);
    const configHash = computeConfigHash(config);
    const configSnapshot = buildConfigSnapshot(config);
    const document = toQualificationDocument(item);
    const fingerprint = computeDocumentFingerprint(document);

    const result = qualifyDocument({ projectId, document, config });

    return {
      projectId,
      processedItemId: item.id,
      config,
      configHash,
      configSnapshot,
      fingerprint,
      result,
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
      latestFingerprint === prepared.fingerprint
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

  private readFingerprint(matches: unknown): string | null {
    if (!matches || typeof matches !== 'object') return null;
    const meta = (matches as Record<string, unknown>).meta;
    if (!meta || typeof meta !== 'object') return null;
    const fingerprint = (meta as Record<string, unknown>).document_fingerprint;
    return typeof fingerprint === 'string' ? fingerprint : null;
  }
}
