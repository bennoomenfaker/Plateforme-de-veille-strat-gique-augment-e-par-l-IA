import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../../generated/prisma';
import { RssService } from './connectors/rss.service';
import { WebService } from './connectors/web.service';
import { PdfScraperService } from './connectors/pdf-scraper.service';
import {
  SourceRouter,
  normalizeRenderingMode,
} from './connectors/source-router.service';
import {
  CollectionKeywordTerm,
  KeywordFilter,
} from './filters/keyword.filter';
import {
  CollectionFilterRules,
  FilterEvaluationTrace,
  canonicalizeCollectionUrl,
  evaluateCollectionRules,
  sha256Hex,
} from './filters/advanced-query';
import {
  normalizeItemPublishedDate,
  publishedDateMetadata,
} from './published-date';
import { OrgAccessService } from '../common/org-access.service';
import { PoliteHttp } from '../common/http-politeness';
import { assertSafeRedirectTarget } from '../common/url-safety';
import { StorageService } from '../storage/storage.service';
import { parseStorageReference } from '../storage/storage.types';
import { DocumentExtractorService } from '../pdf-extraction/document-extractor.service';
import {
  PdfExtractionResult,
  toPdfMetadataSummary,
} from '../pdf-extraction/pdf-extraction.types';
import * as crypto from 'crypto';
import * as fs from 'fs';
import axios from 'axios';

/** Réponse API maximale acceptée (2 Mo), avant mise en mémoire. */
const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024;

@Injectable()
export class CollectionManager {
  private readonly logger = new Logger(CollectionManager.name);

  constructor(
    private prisma: PrismaService,
    private rssService: RssService,
    private webService: WebService,
    private pdfScraperService: PdfScraperService,
    private sourceRouter: SourceRouter,
    private keywordFilter: KeywordFilter,
    private orgAccess: OrgAccessService,
    private documentExtractor: DocumentExtractorService,
    private storage: StorageService,
    private polite: PoliteHttp,
  ) {}

  // Legacy ETL
  async startCollection(projectId: string, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { sources: true },
    });
    if (!project) throw new NotFoundException('Projet introuvable');
    await this.orgAccess.assertProjectWrite(project.id, userId);

    let totalCollected = 0;
    let duplicates = 0;
    let failed = 0;
    for (const source of project.sources) {
      if (!source.url) continue;
      const rawItems = await this.rssService.fetch(source.url);
      const filteredItems = this.keywordFilter.filter(
        rawItems,
        project.keywords,
      );
      for (const item of filteredItems) {
        // A-legacy-min : le hash legacy est préfixé par l'identifiant du projet,
        // exactement comme dans `EtlService`, pour qu'un projet ne réutilise
        // jamais la ligne d'un autre projet.
        const contentHash = this.scopeLegacyHash(project.id, item.contentHash);
        const published = normalizeItemPublishedDate(item);
        const { publishedAtRaw: _publishedAtRaw, ...legacyItem } = item;
        try {
          await this.prisma.rawData.upsert({
            where: { contentHash },
            update: {},
            create: {
              ...legacyItem,
              // RawData.publishedAt est non nul (schéma historique) : on
              // conserve ce fallback uniquement pour cette table legacy, en
              // gardant la date brute dans metadata.published_date.
              publishedAt: published.value ?? new Date(),
              metadata: { published_date: publishedDateMetadata(published) },
              contentHash,
              projectId: project.id,
              sourceId: source.id,
            },
          });
          totalCollected++;
        } catch (err) {
          if (this.isContentHashUniqueError(err)) {
            duplicates++;
          } else {
            failed++;
            this.logger.error(
              `Echec stockage RawData (projet ${project.id}, source ${source.id}): ${err.message}`,
            );
          }
        }
      }
    }
    return { collected: totalCollected, duplicates, failed };
  }

  //  Collecte via CollectionPlan
  async runCollectionPlan(
    planId: string,
    userId: string,
    triggerType: 'MANUAL' | 'SCHEDULED' = 'MANUAL',
  ) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        sources: true,
        keywords: true,
        hypothesis: {
          include: {
            hypothesis_perimeters: { include: { perimeter: true } },
            axis: {
              include: {
                objective: {
                  include: {
                    project: {
                      include: {
                        perimeters: true,
                        qualification_keywords: {
                          where: { is_active: true },
                        },
                        organisation: { include: { members: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!plan) throw new NotFoundException('Plan de collecte introuvable');

    const project = plan.hypothesis.axis.objective.project;

    await this.orgAccess.assertProjectWrite(project.id, userId);

    // Budget navigateur commun à tout le run : le mode BROWSER ne doit jamais
    // être ouvert page après page sans plafond.
    this.sourceRouter.startRun();

    //  Créer le job en PENDING d'abord
    const job = await this.prisma.collectionJob.create({
      data: {
        collection_plan_id: planId,
        status: 'PENDING',
        trigger_type: triggerType, //  trigger_type dynamique
      },
    });

    await this.prisma.collectionJob.update({
      where: { id: job.id },
      data: {
        status: 'RUNNING',
        started_at: new Date(),
        logs: {
          progress: { totalSources: plan.sources.length, processedSources: 0, currentSource: null },
          collected: 0,
          duplicates: 0,
          failed: 0,
          sources: [],
        },
      },
    });

    // Préparer keywords (plan + périmètres + objectifs + groupes projet).
    const contextTerms = this.buildContextKeywords(plan, project);
    const projectKeywords = Array.isArray(project.qualification_keywords)
      ? project.qualification_keywords
      : [];
    const planIncludeTerms: CollectionKeywordTerm[] = plan.keywords
      .filter(
        (k) => k.keyword_type === 'INCLUDE' || k.keyword_type === 'PRINCIPAL',
      )
      .map((k) => ({ phrase: k.keyword }));
    const projectIncludeTerms: CollectionKeywordTerm[] = projectKeywords
      .filter(
        (k: any) => k.group === 'REQUIRED' || k.group === 'CONTEXT',
      )
      .map((k: any) => ({
        phrase: k.phrase,
        aliases: k.aliases || [],
        matchMode: k.match_mode,
      }));
    const includeKeywordTerms: CollectionKeywordTerm[] = [
      ...planIncludeTerms,
      ...contextTerms.map((phrase) => ({ phrase })),
      ...projectIncludeTerms,
    ].filter((k) => k.phrase && String(k.phrase).trim());

    const planExcludeTerms: CollectionKeywordTerm[] = plan.keywords
      .filter((k) => k.keyword_type === 'EXCLUDE')
      .map((k) => ({ phrase: k.keyword }));
    const projectExcludeTerms: CollectionKeywordTerm[] = projectKeywords
      .filter((k: any) => k.group === 'EXCLUDED')
      .map((k: any) => ({
        phrase: k.phrase,
        aliases: k.aliases || [],
        matchMode: k.match_mode,
      }));
    const excludeKeywordTerms = [
      ...planExcludeTerms,
      ...projectExcludeTerms,
    ].filter((k) => k.phrase && String(k.phrase).trim());

    let collected = 0;
    let duplicates = 0;
    let failed = 0;
    const logs: any[] = [];

    try {
      for (const source of plan.sources) {
        const sourceLog: any = {
          source: source.source_label,
          type: source.source_type,
          url: source.source_url,
          items: 0,
          errors: 0,
        };

        let rawItems: any[] = [];
        let provenance: any = null;
        const sourceType = source.source_type?.toUpperCase();

        // ── Connecteurs selon source_type ──
        try {
          if (sourceType === 'RSS') {
            rawItems = await this.rssService.fetch(source.source_url);
          } else if (sourceType === 'WEB') {
            const routed = await this.sourceRouter.fetchWebSource(
              source.source_url,
              normalizeRenderingMode(
                (source.metadata as Record<string, any> | null)?.renderingMode,
              ),
            );
            rawItems = routed.items;
            provenance = routed.provenance;
          } else if (sourceType === 'PDF') {
            rawItems = await this.pdfScraperService.fetchPdfLinks(
              source.source_url,
            );
          } else if (sourceType === 'UPLOAD' || sourceType === 'DOCUMENT') {
            this.logger.log(
              `Source ${sourceType} ignorée dans le run automatique (ajout manuel / upload)`,
            );
            logs.push(sourceLog);
            continue;
          } else if (sourceType === 'API') {
            rawItems = await this.fetchApiSource(source);
          } else {
            this.logger.warn(
              `Type source inconnu: ${source.source_type} — ignoré`,
            );
            logs.push(sourceLog);
            continue;
          }
        } catch (connectorErr) {
          this.logger.warn(
            `Erreur connecteur ${sourceType}, retry dans 3s... : ${connectorErr.message}`,
          );
          await this.sleep(3000);
          try {
            if (sourceType === 'RSS') {
              rawItems = await this.rssService.fetch(source.source_url);
            } else if (sourceType === 'WEB') {
              const routed = await this.sourceRouter.fetchWebSource(
                source.source_url,
                normalizeRenderingMode(
                  (source.metadata as Record<string, any> | null)?.renderingMode,
                ),
              );
              rawItems = routed.items;
              provenance = routed.provenance;
            } else if (sourceType === 'PDF') {
              rawItems = await this.pdfScraperService.fetchPdfLinks(
                source.source_url,
              );
            } else if (sourceType === 'API') {
              rawItems = await this.fetchApiSource(source);
            }
          } catch (retryErr) {
            this.logger.error(
              `Echec retry source ${source.source_label}: ${retryErr.message}`,
            );
            sourceLog.errors++;
            logs.push(sourceLog);
            continue;
          }
        }

        const rawConfig = (project.qualification_config as Record<string, any> | null) ?? {};
        const planRules = (rawConfig.collection_plan_rules?.[planId] ?? null) as CollectionFilterRules | null;
        const hasAdvancedRules = Boolean(
          planRules &&
            (planRules.query?.trim() ||
              planRules.required?.length ||
              planRules.alternatives?.length ||
              planRules.context?.length ||
              planRules.priority?.length ||
              planRules.exactPhrases?.length ||
              planRules.synonyms?.length ||
              planRules.exclusions?.length ||
              planRules.fields?.length ||
              Object.values(planRules.enabledGroups ?? {}).some(
                (enabled) => typeof enabled === 'boolean',
              ) ||
              planRules.languages?.length ||
              planRules.dateFrom ||
              planRules.dateTo ||
              planRules.documentTypes?.length ||
              planRules.allowedDomains?.length ||
              planRules.blockedDomains?.length ||
              planRules.authors?.length ||
              planRules.publishers?.length ||
              planRules.geographies?.length),
        );

        const traceByItem = new WeakMap<object, FilterEvaluationTrace>();
        const filterSummary = {
          mode: hasAdvancedRules ? 'advanced' : 'legacy',
          rules_version: hasAdvancedRules && planRules ? (planRules.version ?? 1) : null,
          total_fetched: rawItems.length,
          keep: 0,
          review: 0,
          reject: 0,
          rejected_sample: [] as Array<{
            title: string | null;
            url: string | null;
            reasons: string[];
            rules: string[];
          }>,
        };

        let filtered: any[];
        if (hasAdvancedRules && planRules) {
          filtered = [];
          for (const candidate of rawItems) {
            const trace = evaluateCollectionRules(
              {
                title: candidate.title,
                summary: candidate.summary ?? candidate.description ?? null,
                content: candidate.content,
                url: candidate.url,
                source_name: source.source_label,
                source_type: sourceType,
                language: candidate.language ?? null,
                document_type: candidate.documentType ?? null,
                author: candidate.author ?? null,
                publisher: candidate.publisher ?? null,
                geography: candidate.geography ?? null,
                publishedAt: candidate.publishedAt ?? null,
              },
              planRules,
            );
            traceByItem.set(candidate, trace);
            if (trace.decision === 'KEEP') {
              filterSummary.keep++;
              filtered.push(candidate);
            } else if (trace.decision === 'REVIEW') {
              // Ne jamais perdre silencieusement un item REVIEW.
              filterSummary.review++;
              filtered.push(candidate);
            } else {
              filterSummary.reject++;
              if (filterSummary.rejected_sample.length < 30) {
                filterSummary.rejected_sample.push({
                  title: candidate.title || null,
                  url: candidate.url || null,
                  reasons: trace.reasons,
                  rules: trace.rulesTriggered,
                });
              }
            }
          }
          sourceLog.filtering = filterSummary;
        } else {
          filtered =
            includeKeywordTerms.length > 0
              ? this.keywordFilter.filterInclude(rawItems, includeKeywordTerms)
              : rawItems;

          if (excludeKeywordTerms.length > 0) {
            filtered = this.keywordFilter.filterExclude(
              filtered,
              excludeKeywordTerms,
            );
          }
          filterSummary.keep = filtered.length;
          filterSummary.reject = Math.max(0, rawItems.length - filtered.length);
          sourceLog.filtering = filterSummary;
        }

        // Stocker les items
        for (const item of filtered) {
          let filePath: string | null = null;
          try {
            if (sourceType === 'PDF' && item.isPdf && item.url) {
              const filename = `${crypto.randomUUID()}.pdf`;
              filePath = await this.pdfScraperService.downloadPdf(
                item.url,
                filename,
                {
                  organisationId: project.organisation_id ?? null,
                  projectId: project.id,
                },
              );
              // Un lien PDF refusé (type, taille, signature, réseau) ne doit
              // jamais être compté comme un document collecté : aucun RawItem
              // n'est créé et l'échec reste visible dans les compteurs.
              if (!filePath) {
                failed++;
                sourceLog.errors++;
                this.logger.warn(
                  `[Collecte] PDF non téléchargé (${item.url}) : item ignoré`,
                );
                continue;
              }
            }

            // Un PDF collecté est immédiatement converti en texte, avec le
            // même extracteur que l'upload manuel. Un échec d'extraction ne
            // supprime pas le fichier original.
            const extraction = filePath
              ? await this.extractQuietly(filePath)
              : null;

            const published = normalizeItemPublishedDate(item);
            const rawContentText =
              (extraction?.status === 'DONE' ? extraction.text : null) ||
              item.content ||
              null;
            const filterTrace = traceByItem.get(item) ?? null;
            const canonicalUrl = canonicalizeCollectionUrl(item.url || source.source_url);
            const contentSha256 = rawContentText ? sha256Hex(rawContentText) : null;

            await this.prisma.rawItem.create({
              data: {
                project_id: project.id,
                collection_plan_id: planId,
                source_type: sourceType,
                source_name: source.source_label,
                source_url: source.source_url,
                article_url: item.url || null,
                file_path: filePath,
                title: item.title || null,
                content_raw: rawContentText,
                published_at: published.value,
                hash: this.sourceScopedCollectionHash(source.id, item.contentHash),
                metadata: {
                  collection_job_id: job.id,
                  feedTitle: item.feedTitle || null,
                  isPdf: item.isPdf || false,
                  source_item_hash: item.contentHash,
                  published_date: publishedDateMetadata(published),
                  canonical_url: canonicalUrl,
                  content_sha256: contentSha256,
                  ...(item.author ? { author: item.author } : {}),
                  ...(item.publisher ? { publisher: item.publisher } : {}),
                  ...(item.summary ? { summary: item.summary } : {}),
                  ...(item.language ? { language: item.language } : {}),
                  ...(item.guid ? { guid: item.guid } : {}),
                  ...(Array.isArray(item.categories) && item.categories.length
                    ? { categories: item.categories }
                    : {}),
                  ...(filterTrace ? { filter_trace: filterTrace } : {}),
                  // Traçabilité page HTML d'origine → PDF découvert, sans
                  // changer le schéma : `source_url` reste la page source et
                  // `article_url` l'URL du PDF, ces champs explicites évitent
                  // toute ambiguïté pour les consommateurs aval.
                  ...(sourceType === 'PDF' && item.isPdf
                    ? {
                        source_kind: 'pdf_link',
                        discovered_from_page_url: source.source_url,
                        pdf_url: item.url || null,
                      }
                    : {}),
                  // Provenance de collecte : HTTP ou BROWSER, avec le motif.
                  ...(provenance ? { provenance } : {}),
                  ...(extraction && filePath
                    ? { pdf: toPdfMetadataSummary(extraction, filePath) }
                    : {}),
                } as any,
              },
            });
            collected++;
            sourceLog.items++;
          } catch (err) {
            // Le hash est scopé à la source : seul P2002 sur (project_id, hash)
            // est un doublon de cette occurrence. Toute autre erreur reste visible.
            if (this.isProjectHashUniqueError(err)) {
              duplicates++;
            } else {
              failed++;
              sourceLog.errors++;
              this.logger.error(
                `Echec stockage item (plan ${planId}, source ${source.source_label}): ${err.message}`,
              );
            }
            await this.removeStoredQuietly(filePath);
          }
        }

        logs.push(sourceLog);
        this.logger.log(
          `Source ${source.source_label}: ${sourceLog.items} items collectes`,
        );

        // Mettre à jour la progression en temps réel
        await this.prisma.collectionJob.update({
          where: { id: job.id },
          data: {
            logs: {
              progress: { totalSources: plan.sources.length, processedSources: logs.length, currentSource: source.source_label },
              collected,
              duplicates,
              failed,
              sources: logs,
            },
          },
        });
      }

      // Mettre à jour le job DONE
      await this.prisma.collectionJob.update({
        where: { id: job.id },
        data: {
          status: 'DONE',
          finished_at: new Date(),
          logs: { collected, duplicates, failed, sources: logs },
        },
      });

      // Calculer next_run_at
      const nextRun = this.calculateNextRun(plan.frequency);
      await this.prisma.collectionPlan.update({
        where: { id: planId },
        data: {
          last_run_at: new Date(),
          next_run_at: nextRun,
        },
      });

      this.logger.log(
        `Plan ${planId} termine: ${collected} collectes, ${duplicates} doublons, ${failed} echecs`,
      );

      return {
        message: 'Collecte terminee',
        job_id: job.id,
        collected,
        duplicates,
        failed,
      };
    } catch (err) {
      await this.prisma.collectionJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          finished_at: new Date(),
          logs: { error: err.message },
        },
      });
      throw err;
    }
  }

  async getJobById(jobId: string) {
    return this.prisma.collectionJob.findUnique({
      where: { id: jobId },
    });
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

  /** Résout le projet d'un job de collecte via son plan. */
  async getJobProjectId(jobId: string): Promise<string> {
    const job = await this.prisma.collectionJob.findUnique({
      where: { id: jobId },
      select: { collection_plan_id: true },
    });
    if (!job) throw new NotFoundException('Job de collecte introuvable');
    return this.getPlanProjectId(job.collection_plan_id);
  }

  async getJobsByPlan(planId: string) {
    return this.prisma.collectionJob.findMany({
      where: { collection_plan_id: planId },
      orderBy: { created_at: 'desc' },
    });
  }

  async getRawItemsByPlan(planId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.rawItem.findMany({
        where: { collection_plan_id: planId },
        orderBy: { fetched_at: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.rawItem.count({ where: { collection_plan_id: planId } }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getRawItemsByProject(projectId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.rawItem.findMany({
        where: { project_id: projectId },
        orderBy: { fetched_at: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.rawItem.count({ where: { project_id: projectId } }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  private calculateNextRun(frequency: string): Date {
    const next = new Date();
    switch (frequency?.toUpperCase()) {
      case 'DAILY':
        next.setDate(next.getDate() + 1);
        break;
      case 'WEEKLY':
        next.setDate(next.getDate() + 7);
        break;
      case 'MONTHLY':
        next.setMonth(next.getMonth() + 1);
        break;
      default:
        next.setDate(next.getDate() + 1);
    }
    return next;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Vrai uniquement pour une violation de l'unicité `(project_id, hash)` de
   * `RawItem`. Une violation d'une autre contrainte unique (ou une cible
   * inconnue) n'est **jamais** un doublon documentaire : elle reste un échec
   * visible, pour ne pas masquer une panne.
   */
  private isProjectHashUniqueError(err: unknown): boolean {
    return this.isUniqueViolationOf(err, ['project_id', 'hash']);
  }

  /**
   * Rend idempotente une occurrence dans sa source sans supprimer la même
   * publication récupérée par une autre source du projet.
   */
  private sourceScopedCollectionHash(sourceId: string, itemHash: string): string {
    return crypto
      .createHash('sha256')
      .update(`${sourceId}:${itemHash}`)
      .digest('hex');
  }

  /**
   * Vrai uniquement pour une violation de `RawData.contentHash` (hash legacy
   * déjà scopé projet). Même exigence de précision que ci-dessus.
   */
  private isContentHashUniqueError(err: unknown): boolean {
    return this.isUniqueViolationOf(err, ['contentHash']);
  }

  private isUniqueViolationOf(err: unknown, fields: string[]): boolean {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (err.code !== 'P2002') return false;
    const target = (err.meta as { target?: unknown } | undefined)?.target;
    if (target == null) return false;
    const targets = Array.isArray(target) ? target.map(String) : [String(target)];
    return fields.every((field) =>
      targets.some((value) => value.includes(field)),
    );
  }

  /**
   * A-legacy-min : scope le hash legacy au projet sans modifier le schéma
   * `RawData.contentHash`. Cohérent avec le préfixage déjà fait par
   * `EtlService` (`${projectId}_${lien}`).
   */
  private scopeLegacyHash(projectId: string, rawHash: string): string {
    return crypto
      .createHash('sha256')
      .update(`${projectId}_${rawHash}`)
      .digest('hex');
  }

  private removeFileQuietly(filePath: string) {
    try {
      if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Fichier déjà absent : rien à faire.
    }
  }

  /**
   * Extraction tolérante : le document est enregistré même si le texte est
   * illisible (PDF corrompu, protégé, sans couche texte). Le statut est stocké
   * dans `metadata.pdf` et le pipeline décide ensuite d'exclure ou non.
   */
  private async extractQuietly(reference: string): Promise<PdfExtractionResult> {
    try {
      return await this.documentExtractor.extract(reference);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`[Collecte] Extraction impossible (${reference}) : ${message}`);
      return {
        status: 'FAILED',
        reason: 'extraction_failed',
        text: '',
        totalPages: 0,
        extractedPages: 0,
        emptyPages: [],
        totalCharacters: 0,
        truncated: false,
        ocrRequired: false,
        pages: [],
        sha256: null,
        durationMs: 0,
        extractor: 'none',
        extractorVersion: '0',
        limits: this.documentExtractor.limits,
      };
    }
  }

  /**
   * Supprime un document stocké après un échec d'enregistrement en base.
   * Les références MinIO passent par le stockage ; les chemins locaux
   * historiques restent inchangés.
   */
  private async removeStoredQuietly(reference: string | null): Promise<void> {
    if (!reference) return;
    try {
      const parsed = parseStorageReference(reference);
      if (parsed.provider === 'minio') {
        await this.storage.delete(parsed.key).catch(() => undefined);
        return;
      }
    } catch {
      return;
    }
    this.removeFileQuietly(reference);
  }

  private buildContextKeywords(plan: any, project: any): string[] {
    const terms: string[] = [];

    if (project.keywords?.length) {
      terms.push(...project.keywords);
    }

    for (const p of project.perimeters || []) {
      if (p.value) terms.push(p.value);
      if (p.name) terms.push(p.name);
    }

    for (const hp of plan.hypothesis?.hypothesis_perimeters || []) {
      if (hp.perimeter?.value) terms.push(hp.perimeter.value);
      if (hp.perimeter?.name) terms.push(hp.perimeter.name);
    }

    const objective = plan.hypothesis?.axis?.objective;
    if (objective?.content) {
      objective.content
        .split(/\s+/)
        .filter((w: string) => w.length > 4)
        .slice(0, 5)
        .forEach((w: string) => terms.push(w));
    }

    return terms.filter(Boolean);
  }

  private async fetchApiSource(source: any): Promise<any[]> {
    const meta = (source.metadata as Record<string, any>) || {};
    const method = (meta.api_method || 'GET').toUpperCase();
    const headers: Record<string, string> =
      typeof meta.api_headers === 'object' && meta.api_headers
        ? meta.api_headers
        : {};

    if (meta.api_key) {
      headers.Authorization = headers.Authorization || `Bearer ${meta.api_key}`;
    }

    // Une source API reste une sortie réseau comme les autres : même
    // validation SSRF, même robots.txt, même cadence et mêmes agents que le
    // connecteur HTTP. Les redirections sont revalidées une par une.
    const response = await this.polite.run(source.source_url, () =>
      axios.request({
        url: source.source_url,
        method,
        headers,
        timeout: 30000,
        maxContentLength: MAX_API_RESPONSE_BYTES,
        maxBodyLength: MAX_API_RESPONSE_BYTES,
        httpAgent: this.polite.httpAgent(),
        httpsAgent: this.polite.httpsAgent(),
        maxRedirects: 5,
        beforeRedirect: (options) =>
          assertSafeRedirectTarget(options as any),
      }),
    );

    const payload = response.data;
    const items = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.items)
        ? payload.items
        : Array.isArray(payload?.data)
          ? payload.data
          : [payload];

    return items.map((item: any, index: number) => {
      const title =
        item.title || item.name || item.headline || `API item ${index + 1}`;
      const content =
        item.content ||
        item.description ||
        item.summary ||
        JSON.stringify(item);
      const url = item.url || item.link || source.source_url;
      const contentHash = crypto
        .createHash('sha256')
        .update(`${title}${content}${url}`)
        .digest('hex');

      const published = normalizeItemPublishedDate({
        publishedAt: item.publishedAt ?? item.pubDate ?? item.published_at ?? item.date,
      });
      return {
        title,
        content,
        url,
        contentHash,
        publishedAt: published.value,
        publishedAtRaw: published.raw,
      };
    });
  }
}
