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
import * as cheerio from 'cheerio';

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

  // ─── Traiter un item ──────────────────────────────────────────────────────
  private async processOneItem(rawItem: any): Promise<{
    status: 'done' | 'skipped' | 'failed';
    reason?: string;
  }> {
    // Vérifier si déjà traité
    const existing = await this.prisma.processedItem.findUnique({
      where: { raw_item_id: rawItem.id },
    });
    if (existing) return { status: 'skipped', reason: 'already_processed' };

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
        await this.prisma.processedItem.create({
          data: {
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
            processing_status: 'SKIPPED',
            error_message: `content_quality:${quality.status}`,
            // Pas de métadonnées pour un document totalement vide : le motif
            // reste lisible dans `error_message`, sans bruit inutile.
            ...(quality.status === 'EMPTY'
              ? {}
              : { metadata: baseMetadata as any }),
          },
        });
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

      const created = await this.prisma.processedItem.create({
        data: {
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
          processing_status: 'DONE',
          metadata: baseMetadata as any,
        },
      });

      // T-5.11 — qualification automatique APRÈS persistance réussie uniquement.
      // Ne lève jamais : un échec de qualification ne doit pas perdre le document
      // déjà traité (voir `qualifyPersistedItem`).
      await this.qualifyPersistedItem(
        rawItem.project_id,
        created.id,
        baseMetadata,
      );

      return { status: 'done' };
    } catch (err) {
      this.logger.error(`Erreur processing item ${rawItem.id}: ${err.message}`);
      try {
        await this.prisma.processedItem.create({
          data: {
            raw_item_id: rawItem.id,
            project_id: rawItem.project_id,
            collection_plan_id: rawItem.collection_plan_id ?? null,
            title: rawItem.title,
            source_type: rawItem.source_type,
            processing_status: 'FAILED',
            error_message: err.message?.slice(0, 255),
          },
        });
      } catch {}
      return { status: 'failed', reason: err.message };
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

  // ─── Traiter tous les raw_items d'un projet ───────────────────────────────
  async processProject(projectId: string): Promise<{
    processed: number;
    skipped: number;
    failed: number;
    total: number;
  }> {
    this.logger.log(`[Processing] Démarrage projet ${projectId}`);

    const job = await this.prisma.processingJob.create({
      data: {
        project_id: projectId,
        status: 'RUNNING',
        trigger_type: 'MANUAL',
        started_at: new Date(),
      },
    });

    // ✅ Syntaxe correcte pour "pas encore traité"
    const rawItems = await this.prisma.rawItem.findMany({
      where: {
        project_id: projectId,
        processed_item: { is: null },
      },
      take: 200,
    });

    this.logger.log(`[Processing] ${rawItems.length} items à traiter`);

    let processed = 0,
      skipped = 0,
      failed = 0;
    for (const item of rawItems) {
      const result = await this.processOneItem(item);
      if (result.status === 'done') processed++;
      else if (result.status === 'skipped') skipped++;
      else failed++;
    }

    await this.prisma.processingJob.update({
      where: { id: job.id },
      data: {
        status:
          failed === rawItems.length && rawItems.length > 0 ? 'FAILED' : 'DONE',
        finished_at: new Date(),
        total: rawItems.length,
        processed,
        skipped,
        failed,
      },
    });

    this.logger.log(
      `[Processing] Terminé: ${processed} traités, ${skipped} ignorés, ${failed} erreurs`,
    );
    return { processed, skipped, failed, total: rawItems.length };
  }

  // ─── Traiter les raw_items d'un plan ─────────────────────────────────────
  /**
   * Traite un lot borné de `RawItem` d'un plan. Crée désormais un
   * `ProcessingJob` traçable, comme `processProject`, afin que la chaîne
   * `collecte → processing → qualification` soit observable même quand le
   * traitement est déclenché par le scheduler ou l'API « par plan ».
   *
   * Le lot est volontairement borné à 100 : un tick de rattrapage ne doit
   * jamais monopoliser le process. Une relance reprend les items non traités.
   */
  async processByPlan(
    planId: string,
    triggerType = 'MANUAL',
  ): Promise<{
    processed: number;
    skipped: number;
    failed: number;
    total: number;
  }> {
    const job = await this.prisma.processingJob.create({
      data: {
        plan_id: planId,
        status: 'RUNNING',
        trigger_type: triggerType,
        started_at: new Date(),
      },
    });

    try {
      const rawItems = await this.prisma.rawItem.findMany({
        where: {
          collection_plan_id: planId,
          processed_item: { is: null },
        },
        take: 100,
      });

      let processed = 0,
        skipped = 0,
        failed = 0;
      for (const item of rawItems) {
        const result = await this.processOneItem(item);
        if (result.status === 'done') processed++;
        else if (result.status === 'skipped') skipped++;
        else failed++;
      }

      await this.prisma.processingJob.update({
        where: { id: job.id },
        data: {
          status:
            failed === rawItems.length && rawItems.length > 0 ? 'FAILED' : 'DONE',
          finished_at: new Date(),
          total: rawItems.length,
          processed,
          skipped,
          failed,
        },
      });

      return { processed, skipped, failed, total: rawItems.length };
    } catch (error) {
      await this.prisma.processingJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          finished_at: new Date(),
          error: String(error instanceof Error ? error.message : error).slice(0, 500),
        },
      });
      throw error;
    }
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
  async getStats(projectId: string) {
    const [totalRaw, totalProcessed, byLanguage, bySourceType] =
      await Promise.all([
        this.prisma.rawItem.count({ where: { project_id: projectId } }),
        this.prisma.processedItem.count({
          where: { project_id: projectId, processing_status: 'DONE' },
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

    const pending = totalRaw - totalProcessed;
    const completionRate =
      totalRaw > 0 ? Math.round((totalProcessed / totalRaw) * 100) : 0;

    return {
      total_raw: totalRaw,
      total_processed: totalProcessed,
      pending: Math.max(0, pending),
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
