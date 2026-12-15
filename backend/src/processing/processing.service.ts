import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { QualificationService } from '../qualification/qualification.service';
import {
  getDocumentParagraphs,
  locateQuoteInParagraphs,
  segmentParagraphs,
} from '../common/paragraph-index';
import { assessContentQuality } from './content-quality';
import { detectAdvertisement } from './advertisement';
import { findNearDuplicate } from './near-duplicate';
import {
  ProcessingOutcome,
  ProcessingRetryState,
  computeProcessingOutcome,
  getMaxRetryAttempts,
  getJobStaleMinutes,
  getRetryAttempts,
} from './processing.config';
import * as cheerio from 'cheerio';

export interface ProcessingRunResult {
  processed: number;
  skipped: number;
  failed: number;
  total: number;
  /** `DONE`, `PARTIAL`, `FAILED`, ou `SKIPPED` si aucun job n'a été lancé. */
  outcome: ProcessingOutcome | 'SKIPPED';
}

@Injectable()
export class ProcessingService {
  private readonly logger = new Logger(ProcessingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly qualificationService: QualificationService,
  ) {}

  // ─── Nettoyage HTML ───────────────────────────────────────────────────────
  /**
   * T-5.10 — le nettoyage préserve les frontières de blocs (`<p>`, `<br>`,
   * titres, listes…) sous forme de retours à la ligne. Sans cela, tous les
   * paragraphes étaient fusionnés en un seul bloc et ne pouvaient plus être
   * indexés avec des offsets utiles.
   *
   * Le texte est seulement compacté ligne par ligne (espaces) : aucun caractère
   * de contenu n'est supprimé au-delà des balises déjà retirées. Les documents
   * déjà traités restent lisibles : leur segmentation est recalculée à la volée.
   */
  private cleanHtml(raw: string): string {
    if (!raw) return '';
    try {
      const $ = cheerio.load(raw);
      $('script, style, nav, footer, header, aside, iframe, noscript').remove();
      $('br').replaceWith('\n');
      $(
        'p, div, li, h1, h2, h3, h4, h5, h6, section, article, blockquote, tr, table, ul, ol',
      ).each((_index, element) => {
        $(element).append('\n\n');
      });
      let text = $('body').text();
      if (!text || text.trim().length < 50) {
        text = $.root().text();
      }
      return this.normalizeBlockText(text);
    } catch {
      return this.normalizeBlockText(
        raw
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/(p|div|li|h[1-6]|section|article|blockquote)>/gi, '\n\n')
          .replace(/<[^>]+>/g, ' '),
      );
    }
  }

  /**
   * Nettoyage d'un contenu déjà textuel (PDF, DOCX, TXT).
   *
   * Le texte extrait n'est pas du HTML : le passer dans cheerio abîmerait les
   * `<` et les `&`. La normalisation est la même que pour le web
   * (`normalizeBlockText`), donc les offsets calculés à l'extraction restent
   * valables après nettoyage.
   */
  private cleanPlainText(raw: string): string {
    if (!raw) return '';
    const looksLikeHtml = /<\/?[a-zA-Z!][^>]*>/.test(raw);
    return looksLikeHtml ? this.cleanHtml(raw) : this.normalizeBlockText(raw);
  }

  /** Compacte chaque ligne sans perdre les frontières de paragraphes. */
  private normalizeBlockText(value: string): string {
    return value
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // ─── Détection langue ─────────────────────────────────────────────────────
  private detectLanguage(text: string): string {
    if (!text || text.length < 20) return 'und';
    try {
      const sample = text.toLowerCase().slice(0, 500);
      const arabicChars = (sample.match(/[\u0600-\u06FF]/g) || []).length;
      if (arabicChars > sample.length * 0.2) return 'ar';

      const patterns: Record<string, RegExp> = {
        fr: /\b(le|la|les|de|du|des|et|est|un|une|pour|dans|avec|sur|par|au|aux|qui|que|pas|plus|bien|tout|mais|comme|sont|cette|ces|nous|vous|ils|très)\b/g,
        en: /\b(the|is|are|was|were|have|has|had|will|would|could|should|and|or|but|in|on|at|to|for|of|with|by|from|this|that|these|those|it|he|she|we|they)\b/g,
        es: /\b(el|la|los|las|de|del|en|con|por|para|que|es|son|un|una|como|pero|más|muy|todo|también|se|su|al|lo)\b/g,
        de: /\b(der|die|das|den|dem|des|ein|eine|und|ist|sind|war|haben|werden|ich|sie|er|wir|mit|für|auf|von|zu)\b/g,
      };

      let maxCount = 0;
      let detectedLang = 'und';
      for (const [lang, pattern] of Object.entries(patterns)) {
        const matches = sample.match(pattern);
        const count = matches ? matches.length : 0;
        if (count > maxCount) {
          maxCount = count;
          detectedLang = lang;
        }
      }
      return maxCount >= 3 ? detectedLang : 'und';
    } catch {
      return 'und';
    }
  }

  // ─── Extraire extrait ─────────────────────────────────────────────────────
  private extractExcerpt(text: string, maxLength = 500): string {
    if (!text) return '';
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length <= maxLength) return clean;
    const truncated = clean.slice(0, maxLength);
    const lastDot = Math.max(
      truncated.lastIndexOf('. '),
      truncated.lastIndexOf('! '),
      truncated.lastIndexOf('? '),
    );
    if (lastDot > maxLength * 0.6) return truncated.slice(0, lastDot + 1);
    return truncated + '...';
  }

  // ─── Verrous, réservation et heartbeat (Lot 1.1) ─────────────────────────
  private emptyRunResult(): ProcessingRunResult {
    return { processed: 0, skipped: 0, failed: 0, total: 0, outcome: 'SKIPPED' };
  }

  /**
   * Réconcilie les jobs `RUNNING` réellement abandonnés (heartbeat absent ou
   * trop ancien). Le heartbeat est stocké dans `ProcessingJob.logs.heartbeat_at`
   * (aucune migration). Un job actif avec heartbeat récent n'est jamais touché.
   *
   * Si `scope` est fourni, la libération est limitée au projet/plan concerné.
   */
  async reconcileAbandonedJobs(scope?: {
    projectId?: string;
    planId?: string;
  }): Promise<{ jobs: number; items: number }> {
    const staleBefore = new Date(
      Date.now() - getJobStaleMinutes() * 60 * 1000,
    );
    const projectId = scope?.projectId ?? null;
    const planId = scope?.planId ?? null;

    const jobs = await this.prisma.$executeRaw`
      UPDATE "ProcessingJob"
      SET status = 'FAILED',
          finished_at = NOW(),
          error = 'stale_job_abandoned'
      WHERE status = 'RUNNING'
        AND (
          (${projectId}::text IS NULL AND ${planId}::text IS NULL)
          OR (${projectId}::text IS NOT NULL AND project_id = ${projectId})
          OR (${planId}::text IS NOT NULL AND plan_id = ${planId})
        )
        AND COALESCE(
          (logs->>'heartbeat_at')::timestamptz,
          started_at,
          created_at
        ) < ${staleBefore}
    `;

    const items = await this.prisma.$executeRaw`
      UPDATE "ProcessedItem"
      SET processing_status = 'FAILED',
          error_message = 'stale_claim_abandoned'
      WHERE processing_status = 'RUNNING'
        AND processed_at < ${staleBefore}
        AND (${projectId}::text IS NULL OR project_id = ${projectId})
        AND (${planId}::text IS NULL OR collection_plan_id = ${planId})
    `;

    if (jobs > 0 || items > 0) {
      this.logger.warn(
        `[Processing] Réconciliation : ${jobs} job(s) et ${items} réservation(s) abandonnés marqués FAILED`,
      );
    }
    return { jobs, items };
  }

  /**
   * Vérifie qu'aucun job `RUNNING` récent n'existe pour ce plan/projet.
   * Utilisé dans la transaction qui détient le verrou consultatif PostgreSQL.
   */
  private async hasRecentRunningJob(
    db: any,
    scope: { planId?: string; projectId?: string },
  ): Promise<boolean> {
    const scoped: Array<Record<string, string>> = [];
    if (scope.planId) scoped.push({ plan_id: scope.planId });
    if (scope.projectId) scoped.push({ project_id: scope.projectId });
    if (scoped.length === 0) return false;

    const running = await db.processingJob.findFirst({
      where: { status: 'RUNNING', OR: scoped },
      select: { id: true },
    });
    return Boolean(running);
  }

  /**
   * Crée le job de façon atomique entre instances : verrou consultatif
   * PostgreSQL (`pg_advisory_xact_lock`) dans une transaction courte, qui
   * couvre la réconciliation ciblée, le contrôle `RUNNING` et la création.
   * Le verrou est libéré automatiquement à la fin de la transaction.
   */
  private async createJobIfIdle(params: {
    projectId: string;
    planId?: string;
    triggerType: string;
    total: number;
  }): Promise<{ id: string } | null> {
    const { projectId, planId, triggerType, total } = params;
    const nowIso = new Date().toISOString();
    try {
      return await this.prisma.$transaction(async (tx: any) => {
        await tx.$queryRaw`
          SELECT 1 AS locked FROM (
            SELECT pg_advisory_xact_lock(
              hashtextextended(${`processing:project:${projectId}`}, 0)
            )
          ) AS _lock
        `;
        await this.reconcileAbandonedJobsWith(tx, {
          projectId,
          planId,
        });
        if (
          await this.hasRecentRunningJob(tx, {
            projectId,
            planId,
          })
        ) {
          return null;
        }
        const job = await tx.processingJob.create({
          data: {
            plan_id: planId ?? null,
            project_id: projectId ?? null,
            status: 'RUNNING',
            trigger_type: triggerType,
            started_at: new Date(),
            total,
            logs: { heartbeat_at: nowIso } as any,
          },
          select: { id: true },
        });
        return { id: job.id };
      }, { maxWait: 10_000, timeout: 10_000 });
    } catch (error) {
      this.logger.error(
        `[Processing] Création de job impossible (projet ${projectId}, plan ${planId ?? '-'}): ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /** Variante interne de la réconciliation utilisable dans une transaction. */
  private async reconcileAbandonedJobsWith(
    db: any,
    scope: { projectId?: string; planId?: string },
  ): Promise<void> {
    const staleBefore = new Date(
      Date.now() - getJobStaleMinutes() * 60 * 1000,
    );
    const projectId = scope.projectId ?? null;
    const planId = scope.planId ?? null;
    await db.$executeRaw`
      UPDATE "ProcessingJob"
      SET status = 'FAILED',
          finished_at = NOW(),
          error = 'stale_job_abandoned'
      WHERE status = 'RUNNING'
        AND (
          (${projectId}::text IS NULL AND ${planId}::text IS NULL)
          OR (${projectId}::text IS NOT NULL AND project_id = ${projectId})
          OR (${planId}::text IS NOT NULL AND plan_id = ${planId})
        )
        AND COALESCE(
          (logs->>'heartbeat_at')::timestamptz,
          started_at,
          created_at
        ) < ${staleBefore}
    `;
    await db.$executeRaw`
      UPDATE "ProcessedItem"
      SET processing_status = 'FAILED',
          error_message = 'stale_claim_abandoned'
      WHERE processing_status = 'RUNNING'
        AND processed_at < ${staleBefore}
        AND (${projectId}::text IS NULL OR project_id = ${projectId})
        AND (${planId}::text IS NULL OR collection_plan_id = ${planId})
    `;
  }

  /** Réconciliation ciblée avant la sélection des éléments candidats. */
  private async reconcileBeforeSelect(scope: {
    projectId?: string;
    planId?: string;
  }): Promise<void> {
    try {
      await this.reconcileAbandonedJobsWith(this.prisma, scope);
    } catch (error) {
      this.logger.warn(
        `[Processing] Réconciliation ciblée impossible : ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Sélectionne un lot borné d'éléments candidats. La sélection n'est pas une
   * réservation : chaque élément est ensuite réservé atomiquement
   * (`claimItem`) avant traitement.
   */
  private async selectEligibleRawItems(
    scope: { project_id?: string; collection_plan_id?: string },
    take: number,
  ) {
    const items = await this.prisma.rawItem.findMany({
      where: {
        ...scope,
        OR: [
          { processed_item: { is: null } },
          { processed_item: { processing_status: 'FAILED' } },
        ],
      },
      include: { processed_item: true },
      orderBy: { created_at: 'asc' },
      take,
    });
    const maxAttempts = getMaxRetryAttempts();
    return items.filter((item) => {
      const existing = (item as any).processed_item;
      if (!existing) return true;
      if (existing.processing_status !== 'FAILED') return false;
      return getRetryAttempts(existing.metadata) < maxAttempts;
    });
  }

  /**
   * Réserve atomiquement un document à un seul exécutant.
   *
   * - Document neuf : `INSERT` d'un `ProcessedItem RUNNING` ; l'unicité de
   *   `raw_item_id` sert de réservation (un seul gagnant en cas de course).
   * - `FAILED` : `UPDATE ... WHERE attempts < plafond RETURNING` atomique ;
   *   le compteur est incrémenté dans la même opération que la réservation.
   */
  private async claimItem(
    rawItem: any,
  ): Promise<{ id: string; metadata: any; attempts: number } | null> {
    const maxAttempts = getMaxRetryAttempts();
    const existing = await this.prisma.processedItem.findUnique({
      where: { raw_item_id: rawItem.id },
      select: { id: true, processing_status: true, metadata: true },
    });

    if (!existing) {
      const nowIso = new Date().toISOString();
      const metadata = {
        processing_retry: {
          attempts: 1,
          max_attempts: maxAttempts,
          exhausted: false,
          last_error: '',
          last_attempt_at: nowIso,
        },
      };
      try {
        const created = await this.prisma.processedItem.create({
          data: {
            raw_item_id: rawItem.id,
            project_id: rawItem.project_id,
            collection_plan_id: rawItem.collection_plan_id ?? null,
            title: rawItem.title,
            source_type: rawItem.source_type,
            processing_status: 'RUNNING',
            metadata: metadata as any,
          },
          select: { id: true },
        });
        return { id: created.id, metadata, attempts: 1 };
      } catch (error: any) {
        if (error?.code === 'P2002') return null;
        throw error;
      }
    }

    if (existing.processing_status !== 'FAILED') return null;

    const claimed = await this.prisma.$queryRaw<
      Array<{ id: string; metadata: any }>
    >`
      UPDATE "ProcessedItem"
      SET processing_status = 'RUNNING',
          processed_at = NOW(),
          metadata = jsonb_set(
            COALESCE(metadata, '{}'::jsonb),
            '{processing_retry}',
            jsonb_build_object(
              'attempts', COALESCE((metadata->'processing_retry'->>'attempts')::int, 0) + 1,
              'max_attempts', ${maxAttempts}::int,
              'exhausted', (COALESCE((metadata->'processing_retry'->>'attempts')::int, 0) + 1) >= ${maxAttempts}::int,
              'last_error', COALESCE(metadata->'processing_retry'->>'last_error', ''),
              'last_attempt_at', ${new Date().toISOString()}::text
            ),
            true
          )
      WHERE id = ${existing.id}
        AND processing_status = 'FAILED'
        AND COALESCE((metadata->'processing_retry'->>'attempts')::int, 0) < ${maxAttempts}::int
      RETURNING id, metadata
    `;
    if (claimed.length !== 1) return null;
    const metadata = claimed[0].metadata;
    const attempts =
      (metadata?.processing_retry?.attempts as number | undefined) ?? 1;
    return { id: claimed[0].id, metadata, attempts };
  }

  // ─── Traiter un item réservé ──────────────────────────────────────────────
  private async processClaimedItem(
    rawItem: any,
    claimed: { id: string; metadata: any; attempts: number },
  ): Promise<{
    status: 'done' | 'skipped' | 'failed';
    reason?: string;
  }> {
    const maxAttempts = getMaxRetryAttempts();

    try {
      const rawContent = rawItem.content_raw || '';
      const contentClean = this.cleanPlainText(rawContent);
      const pdfInfo =
        (rawItem.metadata as Record<string, any> | null)?.pdf ?? null;

      // T-4.4 — classification avant persistance. Un contenu vide, réduit à son
      // titre, trop court, de navigation ou issu d'une page d'erreur ne doit pas
      // être qualifié comme un document exploitable. Il est conservé (aucune
      // suppression) avec le statut `SKIPPED` et un motif explicite.
      const quality = assessContentQuality({
        title: rawItem.title,
        body: contentClean,
        hasFile: Boolean(rawItem.file_path),
        pdf: pdfInfo,
      });

      // Utiliser le texte le plus long entre le corps et le titre (cas RSS
      // snippet). Ne jamais jeter un corps court au profit d'un titre plus court.
      const effectiveContent =
        contentClean.length >= (rawItem.title || '').length
          ? contentClean
          : rawItem.title || contentClean;
      const language = this.detectLanguage(effectiveContent);
      const wordCount = effectiveContent
        ? effectiveContent.split(/\s+/).filter(Boolean).length
        : 0;
      const charCount = effectiveContent ? effectiveContent.length : 0;
      const excerpt = this.extractExcerpt(effectiveContent);

      // T-5.10 — index de paragraphes calculé sur le contenu réellement stocké
      // (troncature incluse) pour que les offsets restent valides.
      const storedContent = effectiveContent.slice(0, 50000);
      const paragraphIndex = segmentParagraphs(storedContent);

      // T-6.2 — la publicité est un motif de bruit mesuré, jamais un motif de
      // suppression automatique.
      const advertisement = detectAdvertisement(
        rawItem.title,
        effectiveContent,
      );

      const baseMetadata: Record<string, unknown> = {
        content_quality: quality,
        advertisement,
      };
      if (paragraphIndex) baseMetadata.paragraphs = paragraphIndex;
      // Troncature de traitement : les offsets de pagination restent ceux du
      // texte original (`metadata.pdf.pages`), jamais recalculés ici.
      if (rawItem.file_path) {
        baseMetadata.source_char_count = effectiveContent.length;
        baseMetadata.truncated_in_processed = effectiveContent.length > 50000;
      }

      if (quality.excludedFromQualification) {
        const skippedData = {
          raw_item_id: rawItem.id,
          project_id: rawItem.project_id,
          collection_plan_id: rawItem.collection_plan_id,
          title: rawItem.title,
          // Le contenu est conservé pour l'audit, même s'il est inexploitable.
          content_clean: storedContent || null,
          content_excerpt: excerpt || null,
          language,
          word_count: wordCount,
          char_count: charCount,
          source_type: rawItem.source_type,
          source_name: rawItem.source_name,
          source_url: rawItem.source_url,
          article_url: rawItem.article_url,
          published_at: rawItem.published_at,
          processing_status: 'SKIPPED' as const,
          error_message: `content_quality:${quality.status}`,
          // Pas de métadonnées pour un document totalement vide : le motif
          // reste lisible dans `error_message`, sans bruit inutile.
          metadata:
            quality.status === 'EMPTY' ? null : (baseMetadata as any),
        };
        const updated = await this.prisma.processedItem.updateMany({
          where: { id: claimed.id, processing_status: 'RUNNING' },
          data: skippedData,
        });
        if (updated.count === 0) {
          this.logger.warn(
            `[Processing] Réservation perdue pour ${rawItem.id} avant finalisation SKIPPED.`,
          );
          return { status: 'skipped', reason: 'claim_lost' };
        }
        this.logger.warn(
          `[Processing] Document ${rawItem.id} ignoré (${quality.status}) : ` +
            `${quality.reasons.join(', ') || 'sans motif'}`,
        );
        return { status: 'skipped', reason: `content_quality:${quality.status}` };
      }

      // T-4.5 — suspicion de quasi-doublon, stockée sans suppression ni
      // requalification. La comparaison reste bornée aux 500 documents récents
      // du même projet.
      const duplicate = await this.detectNearDuplicate(rawItem.project_id, {
        title: rawItem.title,
        contentClean: storedContent,
      });
      baseMetadata.duplicate = duplicate;

      const doneData = {
        raw_item_id: rawItem.id,
        project_id: rawItem.project_id,
        collection_plan_id: rawItem.collection_plan_id,
        title: rawItem.title,
        content_clean: storedContent,
        content_excerpt: excerpt,
        language,
        word_count: wordCount,
        char_count: charCount,
        source_type: rawItem.source_type,
        source_name: rawItem.source_name,
        source_url: rawItem.source_url,
        article_url: rawItem.article_url,
        published_at: rawItem.published_at,
        processing_status: 'DONE' as const,
        error_message: null,
        metadata: baseMetadata as any,
      };
      const updated = await this.prisma.processedItem.updateMany({
        where: { id: claimed.id, processing_status: 'RUNNING' },
        data: doneData,
      });
      if (updated.count === 0) {
        this.logger.warn(
          `[Processing] Réservation perdue pour ${rawItem.id} avant finalisation DONE.`,
        );
        return { status: 'skipped', reason: 'claim_lost' };
      }

      // T-5.11 — qualification automatique APRÈS persistance réussie uniquement.
      // Ne lève jamais : un échec de qualification ne doit pas perdre le document
      // déjà traité (voir `qualifyPersistedItem`).
      await this.qualifyPersistedItem(
        rawItem.project_id,
        claimed.id,
        baseMetadata,
      );

      return { status: 'done' };
    } catch (err: any) {
      const message = err?.message ? String(err.message) : String(err);
      this.logger.error(`Erreur processing item ${rawItem.id}: ${message}`);
      try {
        // Le compteur a déjà été incrémenté lors de la réservation atomique.
        const attempts = claimed.attempts;
        const retry: ProcessingRetryState = {
          attempts,
          max_attempts: maxAttempts,
          exhausted: attempts >= maxAttempts,
          last_error: message.slice(0, 255),
          last_attempt_at: new Date().toISOString(),
        };
        const previousMetadata =
          claimed.metadata && typeof claimed.metadata === 'object'
            ? (claimed.metadata as Record<string, unknown>)
            : {};
        const failedData = {
          error_message: message.slice(0, 255),
          processing_status: 'FAILED' as const,
          metadata: { ...previousMetadata, processing_retry: retry } as any,
        };
        // Mise à jour conditionnelle : n'écrase jamais un état terminal obtenu
        // par une autre exécution (notamment `DONE`).
        const updated = await this.prisma.processedItem.updateMany({
          where: { id: claimed.id, processing_status: 'RUNNING' },
          data: failedData,
        });
        if (updated.count === 0) {
          this.logger.warn(
            `[Processing] Échec ignoré pour ${rawItem.id} : la réservation n'est plus active.`,
          );
          return { status: 'skipped', reason: 'claim_lost' };
        }
      } catch (persistError) {
        this.logger.error(
          `[Processing] Impossible de tracer l'échec du document ${rawItem.id}: ` +
            `${persistError instanceof Error ? persistError.message : String(persistError)}`,
        );
      }
      return { status: 'failed', reason: message };
    }
  }

  /**
   * T-4.5 — compare le document candidat aux documents récents du même projet.
   * Retourne une suspicion motivée, jamais une suppression.
   */
  private async detectNearDuplicate(
    projectId: string,
    candidate: { title?: string | null; contentClean?: string | null },
  ) {
    try {
      const recent = await this.prisma.processedItem.findMany({
        where: { project_id: projectId, processing_status: 'DONE' },
        orderBy: { processed_at: 'desc' },
        take: 500,
        select: {
          id: true,
          title: true,
          content_clean: true,
          content_excerpt: true,
        },
      });

      return findNearDuplicate(
        {
          id: '__candidate__',
          title: candidate.title,
          contentClean: candidate.contentClean,
        },
        recent.map((row) => ({
          id: row.id,
          title: row.title,
          contentClean: row.content_clean,
          contentExcerpt: row.content_excerpt,
        })),
      );
    } catch (error) {
      // La comparaison est un enrichissement : son échec ne doit jamais faire
      // perdre le document ni bloquer la qualification.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `[T-4.5] Comparaison de doublons impossible (projet ${projectId}) : ${message}`,
      );
      return findNearDuplicate(
        { id: '__candidate__', title: null, contentClean: null },
        [],
      );
    }
  }

  /**
   * T-5.11 — qualification automatique d'un `ProcessedItem` persisté.
   *
   * - Réutilise le moteur T-5.6 via `QualificationService.qualifyDocument`
   *   (aucune règle de qualification n'est dupliquée ici).
   * - Utilise la configuration **du projet du document** (jamais une config
   *   globale) : `qualifyDocument` vérifie `{ id, project_id }` et charge la
   *   configuration effective du projet.
   * - Trigger `COLLECTION` : distingue la décision automatique d'une décision
   *   `MANUAL` ou `RECONFIGURATION` dans l'historique.
   * - Idempotent : `persistInTransaction` ne crée une nouvelle décision que si
   *   `config_hash` ou l'empreinte du document a changé ; un appel répété sur un
   *   document identique ne produit aucun doublon.
   * - **Ne lève jamais** : la qualification est un enrichissement post-traitement.
   *   En cas d'échec, le `ProcessedItem` reste intact, l'échec est tracé dans
   *   `metadata.qualification` (sans contenu sensible) et la qualification peut
   *   être rejouée via l'API T-5.7.
   */
  private async qualifyPersistedItem(
    projectId: string,
    processedItemId: string,
    baseMetadata?: Record<string, unknown>,
  ): Promise<void> {
    try {
      const outcome = await this.qualificationService.qualifyDocument(
        projectId,
        processedItemId,
        'COLLECTION',
      );
      await this.recordQualificationMetadata(processedItemId, baseMetadata, {
        status: 'DONE',
        decision: outcome.result.decision,
        created: outcome.created,
        trigger: 'COLLECTION',
        evaluated_at: new Date().toISOString(),
        version: 't5.11-v1',
      });
      this.logger.log(
        `[Qualification] ${processedItemId} (projet ${projectId}) → ` +
          `${outcome.result.decision}${outcome.created ? '' : ' (inchangé)'}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const errorCode = error instanceof Error ? error.name : 'UnknownError';
      await this.recordQualificationMetadata(processedItemId, baseMetadata, {
        status: 'FAILED',
        error_code: errorCode,
        // Message borné, sans saut de ligne : aucun contenu du document.
        message: message.replace(/\s+/g, ' ').trim().slice(0, 200),
        attempted_at: new Date().toISOString(),
        version: 't5.11-v1',
      });
      // Contexte utile, sans secret : étape, projet, document.
      this.logger.error(
        `[Qualification] Échec pour le document ${processedItemId} ` +
          `(projet ${projectId}, étape PROCESSING→QUALIFICATION, code ${errorCode}) : ${message}`,
      );
    }
  }

  /**
   * Trace l'état de qualification dans `ProcessedItem.metadata.qualification`.
   * Best-effort : un échec de traçabilité ne doit pas faire échouer le pipeline.
   */
  private async recordQualificationMetadata(
    processedItemId: string,
    baseMetadata: Record<string, unknown> | undefined,
    qualification: Record<string, unknown>,
  ): Promise<void> {
    try {
      const metadata = { ...(baseMetadata || {}), qualification };
      await this.prisma.processedItem.update({
        where: { id: processedItemId },
        data: { metadata: metadata as any },
      });
    } catch (traceError) {
      const message = traceError instanceof Error ? traceError.message : String(traceError);
      this.logger.warn(
        `[Qualification] Impossible de tracer l'état du document ${processedItemId}: ${message}`,
      );
    }
  }

  /**
   * Met à jour le heartbeat du job uniquement s'il est encore `RUNNING`.
   * Retourne `false` si le job a déjà été terminé/réconcilié par ailleurs.
   */
  private async touchHeartbeat(
    jobId: string,
    logs: Record<string, any>,
  ): Promise<boolean> {
    const heartbeatAt = new Date().toISOString();
    const updated = await this.prisma.processingJob.updateMany({
      where: { id: jobId, status: 'RUNNING' },
      data: { logs: { ...logs, heartbeat_at: heartbeatAt } as any },
    });
    if (updated.count === 1) {
      logs.heartbeat_at = heartbeatAt;
      return true;
    }
    return false;
  }

  /** Marque un job en échec sans jamais écraser un état terminal. */
  private async markJobFailed(jobId: string, error: unknown): Promise<void> {
    try {
      await this.prisma.processingJob.updateMany({
        where: { id: jobId, status: 'RUNNING' },
        data: {
          status: 'FAILED',
          finished_at: new Date(),
          error: String(error instanceof Error ? error.message : error).slice(
            0,
            500,
          ),
        },
      });
    } catch (updateError) {
      this.logger.error(
        `[Processing] Impossible de marquer le job ${jobId} FAILED: ` +
          `${updateError instanceof Error ? updateError.message : String(updateError)}`,
      );
    }
  }

  /**
   * Exécute un lot déjà sélectionné. Chaque élément est réservé atomiquement
   * avant traitement ; le heartbeat est actualisé après chaque élément. La
   * finalisation du job est conditionnelle (`status = RUNNING`).
   */
  private async runBatch(
    jobId: string,
    rawItems: any[],
  ): Promise<ProcessingRunResult> {
    const logs: Record<string, any> = {
      heartbeat_at: new Date().toISOString(),
    };
    let processed = 0;
    let skipped = 0;
    let failed = 0;
    let aborted = false;

    for (const item of rawItems) {
      if (!(await this.touchHeartbeat(jobId, logs))) {
        this.logger.warn(
          `[Processing] Job ${jobId} n'est plus RUNNING : arrêt du lot.`,
        );
        aborted = true;
        break;
      }

      let claimed: { id: string; metadata: any; attempts: number } | null;
      try {
        claimed = await this.claimItem(item);
      } catch (error) {
        this.logger.error(
          `[Processing] Réservation impossible pour ${item.id}: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
        failed += 1;
        continue;
      }
      if (!claimed) {
        skipped += 1;
        continue;
      }

      const result = await this.processClaimedItem(item, claimed);
      if (result.status === 'done') processed += 1;
      else if (result.status === 'skipped') skipped += 1;
      else failed += 1;

      if (!(await this.touchHeartbeat(jobId, logs))) {
        this.logger.warn(
          `[Processing] Job ${jobId} réconcilié pendant le lot : arrêt après ${processed + skipped + failed} élément(s).`,
        );
        aborted = true;
        break;
      }
    }

    const total = processed + skipped + failed;
    const outcome = computeProcessingOutcome(total, processed, skipped, failed);

    if (!aborted) {
      // Mise à jour conditionnelle : n'écrase jamais un job déjà terminé.
      const terminal = await this.prisma.processingJob.updateMany({
        where: { id: jobId, status: 'RUNNING' },
        data: {
          // L'enum `ProcessingStatus` ne contient pas `PARTIAL` : un lot partiel
          // reste `DONE` mais `logs.outcome` et `error` portent l'état réel.
          status: outcome === 'FAILED' ? 'FAILED' : 'DONE',
          finished_at: new Date(),
          total,
          processed,
          skipped,
          failed,
          error:
            outcome === 'PARTIAL'
              ? `PARTIAL: ${failed}/${total} élément(s) en échec`.slice(0, 500)
              : null,
          logs: { ...logs, outcome } as any,
        },
      });
      if (terminal.count === 0) {
        this.logger.warn(
          `[Processing] Job ${jobId} déjà terminé : résultat non réécrit.`,
        );
      }
    }

    return { processed, skipped, failed, total, outcome };
  }

  private async runWithJob(params: {
    projectId: string;
    planId?: string;
    triggerType: string;
    rawItems: any[];
  }): Promise<ProcessingRunResult> {
    const job = await this.createJobIfIdle({
      projectId: params.projectId,
      planId: params.planId,
      triggerType: params.triggerType,
      total: params.rawItems.length,
    });
    if (!job) {
      this.logger.warn(
        `[Processing] Traitement déjà en cours pour le projet ${params.projectId}` +
          `${params.planId ? ` / plan ${params.planId}` : ''} : lancement ignoré`,
      );
      return this.emptyRunResult();
    }

    try {
      const result = await this.runBatch(job.id, params.rawItems);
      this.logger.log(
        `[Processing] Terminé (${result.outcome}): ${result.processed} traités, ` +
          `${result.skipped} ignorés, ${result.failed} erreurs`,
      );
      return result;
    } catch (error) {
      await this.markJobFailed(job.id, error);
      throw error;
    }
  }

  // ─── Traiter tous les raw_items d'un projet ───────────────────────────────
  async processProject(projectId: string): Promise<ProcessingRunResult> {
    this.logger.log(`[Processing] Démarrage projet ${projectId}`);

    await this.reconcileBeforeSelect({ projectId });
    const rawItems = await this.selectEligibleRawItems(
      { project_id: projectId },
      200,
    );
    if (rawItems.length === 0) {
      this.logger.debug(
        `[Processing] Aucun élément à traiter pour le projet ${projectId}`,
      );
      return this.emptyRunResult();
    }

    return this.runWithJob({
      projectId,
      triggerType: 'MANUAL',
      rawItems,
    });
  }

  // ─── Traiter les raw_items d'un plan ─────────────────────────────────────
  /**
   * Traite un lot borné de `RawItem` d'un plan. Crée un `ProcessingJob`
   * traçable uniquement s'il reste des éléments éligibles. Le verrou de
   * création est en base (verrou consultatif PostgreSQL) et chaque document est
   * réservé atomiquement avant traitement.
   *
   * Le lot est volontairement borné à 100 : un tick de rattrapage ne doit
   * jamais monopoliser le process. Une relance reprend les items non traités.
   */
  async processByPlan(
    planId: string,
    triggerType = 'MANUAL',
  ): Promise<ProcessingRunResult> {
    await this.reconcileBeforeSelect({ planId });
    const rawItems = await this.selectEligibleRawItems(
      { collection_plan_id: planId },
      100,
    );
    if (rawItems.length === 0) {
      this.logger.debug(
        `[Processing] Aucun élément à traiter pour le plan ${planId}`,
      );
      return this.emptyRunResult();
    }

    const projectIds = Array.from(
      new Set(rawItems.map((item) => item.project_id as string)),
    );
    return this.runWithJob({
      projectId: projectIds[0],
      planId,
      triggerType,
      rawItems,
    });
  }

  // ─── Récupérer processed items d'un projet ───────────────────────────────
  async getByProject(
    projectId: string,
    page = 1,
    limit = 20,
    language?: string,
    sourceType?: string,
  ) {
    const skip = (page - 1) * limit;
    const where: any = { project_id: projectId };
    if (language) where.language = language;
    if (sourceType) where.source_type = sourceType;

    const [data, total] = await Promise.all([
      this.prisma.processedItem.findMany({
        where,
        orderBy: { processed_at: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          title: true,
          content_excerpt: true,
          language: true,
          word_count: true,
          char_count: true,
          source_type: true,
          source_name: true,
          source_url: true,
          article_url: true,
          published_at: true,
          processed_at: true,
          processing_status: true,
        },
      }),
      this.prisma.processedItem.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // ─── Récupérer processed items d'un plan ─────────────────────────────────
  async getByPlan(planId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where = { collection_plan_id: planId };

    const [data, total] = await Promise.all([
      this.prisma.processedItem.findMany({
        where,
        orderBy: { processed_at: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.processedItem.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // ─── Statistiques projet ──────────────────────────────────────────────────
  /**
   * Distingue les éléments réellement en attente (sans `ProcessedItem`) des
   * `DONE`/`SKIPPED`/`FAILED` déjà persistés. Avant le Lot 1, `SKIPPED` et
   * `FAILED` étaient comptés à tort comme « en attente ».
   */
  async getStats(projectId: string) {
    const [
      totalRaw,
      pending,
      done,
      skipped,
      failed,
      byLanguage,
      bySourceType,
    ] = await Promise.all([
      this.prisma.rawItem.count({ where: { project_id: projectId } }),
      this.prisma.rawItem.count({
        where: { project_id: projectId, processed_item: { is: null } },
      }),
      this.prisma.processedItem.count({
        where: { project_id: projectId, processing_status: 'DONE' },
      }),
      this.prisma.processedItem.count({
        where: { project_id: projectId, processing_status: 'SKIPPED' },
      }),
      this.prisma.processedItem.count({
        where: { project_id: projectId, processing_status: 'FAILED' },
      }),
      this.prisma.processedItem.groupBy({
        by: ['language'],
        where: { project_id: projectId, processing_status: 'DONE' },
        _count: { language: true },
        orderBy: { _count: { language: 'desc' } },
      }),
      this.prisma.processedItem.groupBy({
        by: ['source_type'],
        where: { project_id: projectId },
        _count: { source_type: true },
      }),
    ]);

    const completionRate =
      totalRaw > 0 ? Math.round((done / totalRaw) * 100) : 0;

    return {
      total_raw: totalRaw,
      pending,
      done,
      skipped,
      failed,
      // Conservé pour les clients existants : `total_processed` = DONE.
      total_processed: done,
      completion_rate: completionRate,
      by_language: byLanguage.map((l) => ({
        language: l.language,
        count: l._count.language,
      })),
      by_source_type: bySourceType.map((s) => ({
        source_type: s.source_type,
        count: s._count.source_type,
      })),
    };
  }

  // ─── Détail d'un item ─────────────────────────────────────────────────────
  async getById(id: string) {
    return this.prisma.processedItem.findUnique({
      where: { id },
      include: { raw_item: true },
    });
  }

  /**
   * T-5.10 — paragraphes d'un document avec offsets absolus.
   *
   * L'index stocké (`metadata.paragraphs`) est utilisé s'il correspond encore
   * au contenu (longueur + hash) ; sinon il est recalculé sans réécrire le
   * document. Les documents déjà traités restent donc exploitables.
   */
  async getParagraphs(id: string) {
    const item = await this.prisma.processedItem.findUnique({
      where: { id },
      select: {
        id: true,
        project_id: true,
        content_clean: true,
        content_excerpt: true,
        metadata: true,
      },
    });
    if (!item) throw new NotFoundException('Élément traité introuvable');

    const content = item.content_clean || item.content_excerpt || '';
    const { index, computed, stale } = getDocumentParagraphs(
      content,
      item.metadata,
    );

    return {
      processed_item_id: item.id,
      project_id: item.project_id,
      segmentation_version: index?.version ?? null,
      source_char_count: index?.sourceCharCount ?? 0,
      source_hash: index?.sourceHash ?? null,
      computed,
      stale,
      paragraphs: (index?.paragraphs ?? []).map((paragraph) => ({
        ...paragraph,
        text: content.slice(paragraph.charStart, paragraph.charEnd),
      })),
    };
  }

  /**
   * T-5.10 — retrouve le paragraphe qui contient une citation exacte.
   *
   * La citation est vérifiée mot pour mot (`findQuoteRange`) : une citation
   * inventée ou reformulée renvoie `verified=false` et aucun paragraphe.
   */
  async locateQuote(id: string, quote: string) {
    if (!quote || quote.trim().length < 15) {
      throw new BadRequestException(
        'La citation doit contenir au moins 15 caractères.',
      );
    }

    const item = await this.prisma.processedItem.findUnique({
      where: { id },
      select: {
        id: true,
        project_id: true,
        content_clean: true,
        content_excerpt: true,
        metadata: true,
      },
    });
    if (!item) throw new NotFoundException('Élément traité introuvable');

    const content = item.content_clean || item.content_excerpt || '';
    const { index, computed, stale } = getDocumentParagraphs(
      content,
      item.metadata,
    );
    const location = index
      ? locateQuoteInParagraphs(content, quote, index.paragraphs)
      : null;

    return {
      processed_item_id: item.id,
      project_id: item.project_id,
      verified: location !== null,
      computed,
      stale,
      ...(location
        ? {
            ...location,
            quote: content.slice(location.charStart, location.charEnd),
          }
        : { quote: null }),
    };
  }

  /** Résout le projet d'un plan via hypothèse → axe → objectif. */
  async getPlanProjectId(planId: string): Promise<string> {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        hypothesis: { include: { axis: { include: { objective: true } } } },
      },
    });
    if (!plan) throw new NotFoundException('Plan de collecte introuvable');
    const projectId = plan.hypothesis?.axis?.objective?.project_id;
    if (!projectId) throw new NotFoundException('Projet du plan introuvable');
    return projectId;
  }

  /** Résout le projet d'un item traité (contrôle d'accès par identifiant). */
  async getProcessedItemProjectId(id: string): Promise<string> {
    const item = await this.prisma.processedItem.findUnique({
      where: { id },
      select: { project_id: true },
    });
    if (!item) throw new NotFoundException('Élément traité introuvable');
    return item.project_id;
  }
}
