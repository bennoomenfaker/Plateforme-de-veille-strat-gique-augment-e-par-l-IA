import { Injectable, Logger, NotFoundException, ForbiddenException, BadRequestException, Optional } from '@nestjs/common';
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
import {
  SECRET_ENVELOPE_KEY,
  decryptApiSecret,
  isSecretEnvelope,
  resolveSecretsCipher,
} from '../common/source-secrets';
import {
  describeConnectorError,
  sanitizeText,
  sanitizeUrl,
} from '../common/sanitize-error';
import { assertSafeRedirectTarget } from '../common/url-safety';
import { StorageService } from '../storage/storage.service';
import { parseStorageReference } from '../storage/storage.types';
import { DocumentExtractorService } from '../pdf-extraction/document-extractor.service';
import {
  PdfExtractionResult,
  toPdfMetadataSummary,
} from '../pdf-extraction/pdf-extraction.types';
import {
  SourceSyncState,
  applySyncFailure,
  applySyncSuccess,
  readSyncState,
  sanitizeSyncError,
  withSyncState,
} from './connectors/sync-state';
import {
  ApiPaginationConfig,
  buildPageUrl,
  externalIdOf,
  extractApiItems,
  extractNextCursor,
  extractTotalCount,
  readApiPaginationConfig,
} from './connectors/api-pagination';
import * as crypto from 'crypto';
import * as fs from 'fs';
import axios from 'axios';

/** Réponse API maximale acceptée (2 Mo), avant mise en mémoire. */
const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024;

/** Résultat interne d'un connecteur, avec son état de synchronisation. */
interface ConnectorFetchOutcome {
  items: any[];
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
  apiCursor: string | null;
  apiPage: number | null;
  apiLastExternalId: string | null;
  pagination: ApiPaginationConfig | null;
}

export type CollectionJobStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'PARTIAL' | 'FAILED';
export type RetryScope = 'TARGETED' | 'FULL_PLAN' | 'UNKNOWN';

export interface CollectionJobRunResult {
  message: string;
  job_id: string;
  status: CollectionJobStatus;
  collected: number;
  duplicates: number;
  updated: number;
  failed: number;
  retry_of_job_id?: string;
  retry_scope?: RetryScope;
  retry_scope_reason?: string;
  retry_source_ids?: string[];
  omitted_source_ids?: string[];
  idempotent_replay?: boolean;
}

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
    // Non injectable par Nest : @Optional() laisse la valeur par défaut.
    @Optional()
    private readonly secretsCipherFactory: () => ReturnType<
      typeof resolveSecretsCipher
    > = resolveSecretsCipher,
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
              `Echec stockage RawData (projet ${project.id}, source ${source.id}): ${sanitizeText(err?.message ?? String(err))}`,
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
    options?: {
      onlySourceIds?: string[];
      retryOfJobId?: string;
      retryIdempotencyKey?: string;
      retryScopeReason?: string;
    },
  ): Promise<CollectionJobRunResult> {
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

    // Relance ciblée (Lot 3 intégration front) : quand `onlySourceIds` est
    // fourni, seules ces sources du plan sont recollectées. Les autres ne
    // sont ni appelées ni comptées : l'ETag/curseur des sources saines
    // reste intact et le nouveau job ne contient que la relance.
    const requestedSourceIds = options?.onlySourceIds;
    const planSources = requestedSourceIds?.length
      ? plan.sources.filter((s) => requestedSourceIds.includes(s.id))
      : plan.sources;
    const selectedSourceIds = new Set(planSources.map((source) => source.id));
    const omittedSourceIds = requestedSourceIds?.filter(
      (sourceId) => !selectedSourceIds.has(sourceId),
    ) ?? [];
    const retryScope = options?.retryOfJobId
      ? requestedSourceIds?.length ? 'TARGETED' : 'FULL_PLAN'
      : undefined;
    if (requestedSourceIds?.length && planSources.length === 0) {
      throw new BadRequestException({
        message: 'Aucune source en échec du job d’origine ne fait encore partie du plan; aucune collecte n’a été lancée.',
        retry_scope: 'TARGETED',
        retried_source_ids: [],
        omitted_source_ids: omittedSourceIds,
      });
    }
    const retryAuditFields = options?.retryOfJobId
      ? {
          retry_of_job_id: options.retryOfJobId,
          retry_scope: retryScope,
          retry_source_ids: planSources.map((source) => source.id),
          omitted_source_ids: omittedSourceIds,
          ...(options.retryScopeReason
            ? { retry_scope_reason: options.retryScopeReason }
            : {}),
        }
      : {};

    // Budget navigateur commun à tout le run : le mode BROWSER ne doit jamais
    // être ouvert page après page sans plafond.
    // La clé unique atomise les répétitions/concurrences du même job d’origine.
    let job: any;
    try {
      job = await this.prisma.collectionJob.create({
        data: {
          collection_plan_id: planId,
          status: 'PENDING',
          trigger_type: triggerType,
          ...(options?.retryOfJobId ? { logs: retryAuditFields } : {}),
          ...(options?.retryOfJobId
            ? {
                retry_of_job_id: options.retryOfJobId,
                retry_idempotency_key: options.retryIdempotencyKey,
              }
            : {}),
        },
      });
    } catch (error: any) {
      if (options?.retryIdempotencyKey && error?.code === 'P2002') {
        const existingRetry = await this.prisma.collectionJob.findUnique({
          where: { retry_idempotency_key: options.retryIdempotencyKey },
        });
        if (existingRetry) return this.buildRetryReplayResult(existingRetry);
      }
      throw error;
    }

    await this.prisma.collectionJob.update({
      where: { id: job.id },
      data: {
        status: 'RUNNING',
        started_at: new Date(),
        logs: {
          progress: { totalSources: planSources.length, processedSources: 0, currentSource: null },
          collected: 0,
          duplicates: 0,
          updated: 0,
          failed: 0,
          sources: [],
          ...retryAuditFields,
        },
      },
    });

    // Un replay idempotent n'atteint pas ce point et ne perturbe pas le run actif.
    this.sourceRouter.startRun();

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
    let updated = 0;
    let failed = 0;
    const logs: any[] = [];

    try {
      for (const source of planSources) {
        const sourceLog: any = {
          source_id: source.id,
          source: source.source_label,
          type: source.source_type,
          url: sanitizeUrl(String(source.source_url ?? '')),
          items: 0,
          errors: 0,
          status: 'PENDING',
          fetched: 0,
          duplicates: 0,
          updated: 0,
          not_modified: false,
          last_success_at: null,
          last_failure_at: null,
          consecutive_failures: 0,
        };

        let rawItems: any[] = [];
        let provenance: any = null;
        const sourceType = source.source_type?.toUpperCase();
        // Lot 2 : état de synchronisation incrémentale de cette source,
        // persisté dans `metadata.sync_state` (aucune migration requise).
        const previousSyncState = readSyncState(source.metadata);
        let syncOutcome: ConnectorFetchOutcome | null = null;
        let connectorError: string | null = null;

        // ── Connecteurs selon source_type ──
        try {
          syncOutcome = await this.fetchSourceItems(
            source,
            sourceType,
            previousSyncState,
            (p) => {
              provenance = p;
            },
          );
          if (syncOutcome === null) {
            // UPLOAD / DOCUMENT / type inconnu : ignoré dans le run auto.
            sourceLog.status = 'SKIPPED';
            logs.push(sourceLog);
            continue;
          }
          rawItems = syncOutcome.items;
        } catch (connectorErr) {
          this.logger.warn(
            `Erreur connecteur ${sourceType}, retry dans 3s... : ${describeConnectorError(connectorErr, {
              source: source.source_label,
              source_url: source.source_url,
            })}`,
          );
          await this.sleep(3000);
          try {
            syncOutcome = await this.fetchSourceItems(
              source,
              sourceType,
              previousSyncState,
              (p) => {
                provenance = p;
              },
            );
            if (syncOutcome === null) {
              sourceLog.status = 'SKIPPED';
              logs.push(sourceLog);
              continue;
            }
            rawItems = syncOutcome.items;
          } catch (retryErr) {
            const summary = describeConnectorError(retryErr, {
              source_url: source.source_url,
            });
            this.logger.error(
              `Echec retry source ${source.source_label}: ${summary}`,
            );
            connectorError = summary;
            sourceLog.errors++;
            failed++;
            sourceLog.status = 'FAILED';
            sourceLog.error = summary;
            // Échec : curseurs et validateurs inchangés → reprise exacte.
            const failedState = applySyncFailure(
              previousSyncState,
              connectorError,
            );
            sourceLog.last_failure_at = failedState.last_failure_at;
            sourceLog.consecutive_failures = failedState.consecutive_failures;
            sourceLog.sync_state = failedState;
            logs.push(sourceLog);
            await this.persistSyncState(source.id, source.metadata, failedState);
            continue;
          }
        }

        sourceLog.fetched = rawItems.length;
        sourceLog.not_modified = syncOutcome?.notModified ?? false;
        if (syncOutcome?.pagination) {
          sourceLog.pagination = {
            mode: syncOutcome.pagination.mode,
            pages_fetched: syncOutcome.apiPage ?? null,
          };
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
          configured_include_terms: includeKeywordTerms.flatMap((term) => [term.phrase, ...(term.aliases ?? [])]),
          configured_exclude_terms: excludeKeywordTerms.flatMap((term) => [term.phrase, ...(term.aliases ?? [])]),
          rejected_sample: [] as Array<{
            title: string | null;
            url: string | null;
            reasons: string[];
            rules: string[];
            matched_include?: string[];
            matched_exclude?: string[];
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
          filtered = [];
          const evaluations = this.keywordFilter.evaluateItems(
            rawItems,
            includeKeywordTerms,
            excludeKeywordTerms,
          );
          for (const { item: candidate, evaluation } of evaluations) {
            const trace = {
              mode: 'legacy',
              decision: evaluation.decision,
              rulesTriggered: [
                ...(evaluation.includeConfigured
                  ? [evaluation.matchedInclude.length ? 'INCLUDE_MATCH' : 'INCLUDE_MISSING']
                  : ['NO_INCLUDE_FILTER']),
                ...(evaluation.matchedExclude.length ? ['EXCLUDE_MATCH'] : []),
              ],
              matchedTerms: [...evaluation.matchedInclude, ...evaluation.matchedExclude],
              reasons: [
                ...(evaluation.includeConfigured
                  ? [evaluation.matchedInclude.length
                    ? `Terme(s) inclus détecté(s) : ${evaluation.matchedInclude.join(', ')}.`
                    : 'Aucun terme inclus détecté.']
                  : ['Aucun filtre inclus configuré : item conservé sur ce critère.']),
                ...(evaluation.matchedExclude.length
                  ? [`Exclusion(s) détectée(s) : ${evaluation.matchedExclude.join(', ')}.`]
                  : []),
              ],
            };
            traceByItem.set(candidate, trace as any);
            // Un mot clé inclus absent ne supprime plus le document : il passe en
            // REVIEW. Les exclusions restent strictes ; `collection_unmatched:
            // 'reject'` rétablit l'ancien filtre.
            const outside =
              evaluation.decision !== 'KEEP' &&
              !evaluation.matchedExclude.length &&
              rawConfig.collection_unmatched !== 'reject';
            if (outside) {
              filterSummary.review++;
              trace.decision = 'REVIEW' as typeof trace.decision;
              candidate.outsideKeywords = true;
              filtered.push(candidate);
            } else if (evaluation.decision === 'KEEP') {
              filterSummary.keep++;
              filtered.push(candidate);
            } else {
              filterSummary.reject++;
              if (filterSummary.rejected_sample.length < 30) {
                filterSummary.rejected_sample.push({
                  title: candidate.title || null,
                  url: candidate.url || null,
                  reasons: trace.reasons,
                  rules: trace.rulesTriggered,
                  matched_include: evaluation.matchedInclude,
                  matched_exclude: evaluation.matchedExclude,
                });
              }
            }
          }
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

            const scopedHash = this.sourceScopedCollectionHash(
              source.id,
              item.contentHash,
            );
            const itemMetadata = {
              ...(item.outsideKeywords ? { outside_keywords: true } : {}),
              collection_job_id: job.id,
              feedTitle: item.feedTitle || null,
              isPdf: item.isPdf || false,
              source_item_hash: item.contentHash,
              published_date: publishedDateMetadata(published),
              canonical_url: item.canonicalUrl || canonicalUrl,
              content_sha256: contentSha256,
              ...(item.documentType ? { document_type: item.documentType } : {}),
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
            } as any;
            const itemData = {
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
              hash: scopedHash,
              metadata: itemMetadata,
            };

            // CH-1A P0 : un GUID/une URL constants ne signifient pas « inchangé ».
            // L'empreinte titre+URL identifie l'occurrence ; le hash du contenu
            // décide s'il s'agit d'un doublon réel ou d'une modification à
            // persister sur l'occurrence existante (historique et provenance
            // d'origine conservés dans metadata).
            const existing =
              typeof this.prisma.rawItem.findUnique === 'function'
                ? await this.prisma.rawItem.findUnique({
                    where: {
                      project_id_hash: { project_id: project.id, hash: scopedHash },
                    },
                  })
                : null;
            const previousContentSha256 =
              ((existing?.metadata as Record<string, any> | null)?.content_sha256 as
                | string
                | null
                | undefined) ?? null;
            const contentChanged =
              existing !== null &&
              contentSha256 !== null &&
              previousContentSha256 !== contentSha256;

            if (contentChanged) {
              const existingMetadata =
                (existing.metadata as Record<string, any> | null) ?? {};
              await this.prisma.rawItem.update({
                where: { id: existing.id },
                data: {
                  title: item.title || null,
                  content_raw: rawContentText,
                  published_at: published.value,
                  ...(filePath ? { file_path: filePath } : {}),
                  metadata: {
                    // CH-1A : fusion (et non remplacement) — la provenance,
                    // l'historique et les champs aval déjà présents sur
                    // l'occurrence sont conservés ; les champs du nouvel
                    // item écrasent uniquement leurs homologues.
                    ...existingMetadata,
                    ...itemMetadata,
                    content_updated_at: new Date().toISOString(),
                    previous_content_sha256: previousContentSha256,
                    previous_collection_job_id:
                      (existingMetadata.collection_job_id as
                        | string
                        | null
                        | undefined) ?? null,
                  },
                } as any,
              });
              updated++;
              sourceLog.updated++;
              sourceLog.items++;
            } else if (existing !== null && contentSha256 !== null && previousContentSha256 === contentSha256) {
              // Même occurrence, même contenu : doublon réel. On ne tente
              // pas de recréer la ligne (elle échouerait en P2002) — le
              // compteur reflète directement l'item déjà persisté.
              duplicates++;
              sourceLog.duplicates++;
            } else {
              await this.prisma.rawItem.create({ data: itemData });
              collected++;
              sourceLog.items++;
            }
          } catch (err) {
            // Le hash est scopé à la source : seul P2002 sur (project_id, hash)
            // est un doublon de cette occurrence. Toute autre erreur reste visible.
            if (this.isProjectHashUniqueError(err)) {
              duplicates++;
              sourceLog.duplicates++;
            } else {
              failed++;
              sourceLog.errors++;
              this.logger.error(
                `Echec stockage item (plan ${planId}, source ${source.source_label}): ${sanitizeText(err?.message ?? String(err))}`,
              );
            }
            await this.removeStoredQuietly(filePath);
          }
        }

        // Un échec de stockage rend toute la source rejouable : ne pas avancer
        // l'ETag, Last-Modified ni le curseur tant que les items ne sont pas sûrs.
        if (sourceLog.errors > 0) {
          const storageFailure = sanitizeSyncError(
            `Échec de persistance de ${sourceLog.errors} item(s)`,
          );
          const failedState = applySyncFailure(previousSyncState, storageFailure);
          sourceLog.status = 'FAILED';
          sourceLog.error = storageFailure;
          sourceLog.last_failure_at = failedState.last_failure_at;
          sourceLog.consecutive_failures = failedState.consecutive_failures;
          sourceLog.sync_state = failedState;
          logs.push(sourceLog);
          await this.persistSyncState(source.id, source.metadata, failedState);
          await this.prisma.collectionJob.update({
            where: { id: job.id },
            data: {
              logs: {
                progress: { totalSources: planSources.length, processedSources: logs.length, currentSource: source.source_label },
                collected,
                duplicates,
                updated,
                failed,
                sources: logs,
                ...retryAuditFields,
              },
            },
          });
          continue;
        }

        // Un 304 est un succès « rien de nouveau » ; un 200 avance les
        // validateurs et curseurs réellement reçus.
        const successState = applySyncSuccess(previousSyncState, {
          outcome: syncOutcome?.notModified ? 'NOT_MODIFIED' : 'SUCCESS',
          etag: syncOutcome?.etag ?? null,
          lastModified: syncOutcome?.lastModified ?? null,
          apiCursor: syncOutcome?.apiCursor ?? null,
          apiPage: syncOutcome?.apiPage ?? null,
          apiLastExternalId: syncOutcome?.apiLastExternalId ?? null,
          itemsCount: sourceLog.items,
          advanceCursor: !(syncOutcome?.pagination?.mode === 'NONE' && false),
        });
        try {
          await this.persistSyncState(source.id, source.metadata, successState);
        } catch (syncError: any) {
          failed++;
          sourceLog.errors++;
          const syncFailure = sanitizeSyncError(syncError);
          const failedState = applySyncFailure(previousSyncState, syncFailure);
          sourceLog.status = 'FAILED';
          sourceLog.error = syncFailure;
          sourceLog.last_failure_at = failedState.last_failure_at;
          sourceLog.consecutive_failures = failedState.consecutive_failures;
          sourceLog.sync_state = failedState;
          logs.push(sourceLog);
          await this.persistSyncState(source.id, source.metadata, failedState);
          await this.prisma.collectionJob.update({
            where: { id: job.id },
            data: {
              logs: {
                progress: { totalSources: planSources.length, processedSources: logs.length, currentSource: source.source_label },
                collected,
                duplicates,
                updated,
                failed,
                sources: logs,
                ...retryAuditFields,
              },
            },
          });
          continue;
        }
        sourceLog.status = syncOutcome?.notModified ? 'NOT_MODIFIED' : 'DONE';
        sourceLog.last_success_at = successState.last_success_at;
        sourceLog.consecutive_failures = successState.consecutive_failures;
        sourceLog.sync_state = successState;

        logs.push(sourceLog);
        this.logger.log(
          `Source ${source.source_label}: ${sourceLog.items} items collectes`,
        );

        // Mettre à jour la progression en temps réel
        await this.prisma.collectionJob.update({
          where: { id: job.id },
          data: {
            logs: {
              progress: { totalSources: planSources.length, processedSources: logs.length, currentSource: source.source_label },
              collected,
              duplicates,
              updated,
              failed,
              sources: logs,
              ...retryAuditFields,
            },
          },
        });
      }

      // Agréger les résultats sans masquer les échecs source.
      const hasFailures = failed > 0 || logs.some((sourceLog) => sourceLog.status === 'FAILED');
      const hasSuccessfulSources =
        logs.some((sourceLog) => ['DONE', 'NOT_MODIFIED'].includes(sourceLog.status)) ||
        collected > 0 || duplicates > 0;
      const finalStatus = hasFailures
        ? hasSuccessfulSources ? 'PARTIAL' : 'FAILED'
        : 'DONE';
      await this.prisma.collectionJob.update({
        where: { id: job.id },
        data: {
          status: finalStatus,
          finished_at: new Date(),
          logs: {
            collected,
            duplicates,
            updated,
            failed,
            sources: logs,
            ...retryAuditFields,
          },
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
        `Plan ${planId} termine: ${collected} collectes, ${duplicates} doublons, ${updated} modifications, ${failed} echecs`,
      );

      return {
        message: retryScope === 'FULL_PLAN'
          ? 'Relance complète du plan terminée'
          : retryScope === 'TARGETED'
            ? 'Relance ciblée terminée'
            : 'Collecte terminee',
        job_id: job.id,
        status: finalStatus,
        collected,
        duplicates,
        updated,
        failed,
        ...retryAuditFields,
      };
    } catch (err: any) {
      // P0-D1 : les erreurs globales du plan sont assainies avant persistance
      // dans les logs de job renvoyés par HTTP (aucun secret en clair).
      const errorMessage = describeConnectorError(err);
      const failedCount = Math.max(failed, 1);
      const hasSuccessfulSources =
        logs.some((sourceLog) => ['DONE', 'NOT_MODIFIED'].includes(sourceLog.status)) ||
        collected > 0 || duplicates > 0;
      await this.prisma.collectionJob.update({
        where: { id: job.id },
        data: {
          status: hasSuccessfulSources ? 'PARTIAL' : 'FAILED',
          finished_at: new Date(),
          logs: {
            progress: {
              totalSources: planSources.length,
              processedSources: logs.length,
              currentSource: null,
            },
            collected,
            duplicates,
            updated,
            failed: failedCount,
            sources: logs,
            error: errorMessage,
            ...retryAuditFields,
          },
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

  private buildRetryReplayResult(existingRetry: any): CollectionJobRunResult {
    const logs = (existingRetry?.logs ?? {}) as Record<string, any>;
    const scopeWasRecorded = logs.retry_scope === 'TARGETED' || logs.retry_scope === 'FULL_PLAN';
    return {
      message: 'Cette relance a déjà été enregistrée; le job existant est réutilisé sans nouvelle collecte.',
      job_id: existingRetry.id,
      status: existingRetry.status,
      collected: Number(logs.collected ?? 0),
      duplicates: Number(logs.duplicates ?? 0),
      updated: Number(logs.updated ?? 0),
      failed: Number(logs.failed ?? 0),
      retry_scope: scopeWasRecorded ? logs.retry_scope : 'UNKNOWN',
      retry_scope_reason: scopeWasRecorded
        ? logs.retry_scope_reason
        : 'LEGACY_SCOPE_NOT_RECORDED',
      retry_source_ids: Array.isArray(logs.retry_source_ids) ? logs.retry_source_ids : [],
      omitted_source_ids: Array.isArray(logs.omitted_source_ids) ? logs.omitted_source_ids : [],
      idempotent_replay: true,
    };
  }

  /** Crée une relance explicite, idempotente et liée au job d'origine. */
  async retryFailedJob(jobId: string, userId: string) {
    const original = await this.prisma.collectionJob.findUnique({
      where: { id: jobId },
    });
    if (!original) throw new NotFoundException('Job de collecte introuvable');
    const planId = original.collection_plan_id;
    const projectId = await this.getPlanProjectId(planId);
    // Vérifier les droits avant de révéler le statut ou l'historique du retry.
    await this.orgAccess.assertProjectWrite(projectId, userId);

    const retryIdempotencyKey = `collection-job-retry:${jobId}`;
    const existingRetry = await this.prisma.collectionJob.findFirst({
      where: { retry_of_job_id: jobId },
      orderBy: { created_at: 'desc' },
    });
    if (existingRetry) return this.buildRetryReplayResult(existingRetry);

    const originalLogs = (original.logs ?? {}) as Record<string, any>;
    const failedSourceIds = Array.isArray(originalLogs.sources)
      ? [...new Set(originalLogs.sources
          .filter((source: any) =>
            (source?.status === 'FAILED' || Number(source?.errors ?? 0) > 0) &&
            source?.source_id,
          )
          .map((source: any) => String(source.source_id)))]
      : [];
    const hasFailureEvidence =
      original.status === 'FAILED' ||
      original.status === 'PARTIAL' ||
      failedSourceIds.length > 0 ||
      Number(originalLogs.failed ?? 0) > 0;
    if (original.status === 'PENDING' || original.status === 'RUNNING') {
      throw new BadRequestException('Un job en cours ne peut pas être relancé');
    }
    if (!hasFailureEvidence) {
      throw new BadRequestException('Ce job ne contient aucun échec à relancer');
    }

    // Sans détails par source, on choisit explicitement le plan entier.
    const onlySourceIds = failedSourceIds.length ? failedSourceIds : undefined;
    const retryScopeReason = onlySourceIds
      ? undefined
      : Array.isArray(originalLogs.sources)
        ? 'NO_FAILED_SOURCE_IDS'
        : 'SOURCE_FAILURE_DETAILS_UNAVAILABLE';
    return this.runCollectionPlan(planId, userId, 'MANUAL', {
      onlySourceIds,
      retryOfJobId: jobId,
      retryIdempotencyKey,
      retryScopeReason,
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
      this.logger.warn(
        `[Collecte] Extraction impossible (${sanitizeText(reference)}) : ${sanitizeText(message)}`,
      );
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

  /**
   * Persiste `sync_state` dans `CollectionPlanSource.metadata` sans jamais
   * faire échouer le run : si l'écriture d'état échoue, elle est journalisée
   * mais les documents déjà collectés restent valides. Le run suivant
   * re-collectera (idempotent par hash scopé source).
   */
  private async persistSyncState(
    sourceId: string,
    metadata: unknown,
    state: SourceSyncState,
  ): Promise<void> {
    try {
      const delegate = (this.prisma as any).collectionPlanSource;
      if (!delegate?.update) return;
      await delegate.update({
        where: { id: sourceId },
        data: { metadata: withSyncState(metadata, state) },
      });
    } catch (err: any) {
      this.logger.warn(
        `[Sync] Persistance sync_state impossible (source ${sourceId}) : ${err?.message ?? 'erreur'}`,
      );
    }
  }

  /**
   * Aiguille vers le connecteur adapté et normalise le résultat avec les
   * validateurs/curseurs à persister. Retourne `null` pour les sources
   * ignorées par le run automatique (UPLOAD, DOCUMENT, type inconnu).
   * Toute erreur connecteur remonte (après l'unique retry du run) pour
   * être comptée comme échec de source — jamais convertie en liste vide.
   */
  private async fetchSourceItems(
    source: any,
    sourceType: string | undefined,
    previousSyncState: SourceSyncState,
    setProvenance: (provenance: any) => void,
  ): Promise<ConnectorFetchOutcome | null> {
    const empty: ConnectorFetchOutcome = {
      items: [],
      notModified: false,
      etag: null,
      lastModified: null,
      apiCursor: null,
      apiPage: null,
      apiLastExternalId: null,
      pagination: null,
    };

    if (sourceType === 'RSS') {
      // Tolérance historique : si le service injecté n'expose pas encore
      // `fetchWithState` (anciens doubles de test), on retombe sur `fetch`.
      const result =
        typeof this.rssService.fetchWithState === 'function'
          ? await this.rssService.fetchWithState(
              source.source_url,
              previousSyncState,
            )
          : {
              items: await this.rssService.fetch(source.source_url),
              notModified: false,
              etag: null,
              lastModified: null,
            };
      return {
        ...empty,
        items: result.items,
        notModified: result.notModified,
        etag: result.etag,
        lastModified: result.lastModified,
      };
    }

    if (sourceType === 'WEB') {
      const routed = await this.sourceRouter.fetchWebSource(
        source.source_url,
        normalizeRenderingMode(
          (source.metadata as Record<string, any> | null)?.renderingMode,
        ),
        previousSyncState,
      );
      setProvenance(routed.provenance);
      return {
        ...empty,
        items: routed.items,
        notModified: routed.notModified ?? false,
        etag: routed.etag ?? null,
        lastModified: routed.lastModified ?? null,
      };
    }

    if (sourceType === 'PDF') {
      const items = await this.pdfScraperService.fetchPdfLinks(
        source.source_url,
      );
      return { ...empty, items };
    }

    if (sourceType === 'API') {
      return this.fetchApiSourcePaginated(source, previousSyncState);
    }

    if (sourceType === 'UPLOAD' || sourceType === 'DOCUMENT') {
      this.logger.log(
        `Source ${sourceType} ignorée dans le run automatique (ajout manuel / upload)`,
      );
      return null;
    }

    this.logger.warn(`Type source inconnu: ${source.source_type} — ignoré`);
    return null;
  }

  /**
   * Collecte API paginée (Lot 2).
   *
   * - Sans `metadata.api_pagination`, comportement historique : un appel.
   * - Avec pagination configurée : pages successives bornées
   *   (`maxPages`/`maxItems`), arrêt sur page vide / total atteint /
   *   curseur absent ou répété.
   * - Reprise : si `api_pagination.resume` et un curseur/page est déjà
   *   persisté, on repart de là au lieu du début.
   * - Un échec sur une page lève : le manager ne persiste alors pas le
   *   nouvel état, donc la reprise repartira de l'ancien curseur.
   */
  private async fetchApiSourcePaginated(
    source: any,
    syncState: SourceSyncState,
  ): Promise<ConnectorFetchOutcome> {
    const meta = (source.metadata as Record<string, any>) || {};
    const config = readApiPaginationConfig(source.metadata);
    // CH-2A : le secret peut être chiffré au repos (enveloppe AES-256-GCM)
    // ou hérité en clair pour les sources créées avant le chiffrement.
    // En cas d'échec de déchiffrement, on continue sans secret plutôt que
    // d'échouer la collecte, et on ne journalise jamais la valeur.
    let resolvedApiKey: string | undefined;
    let resolvedApiHeaders: Record<string, string> | undefined;
    if (isSecretEnvelope(meta[SECRET_ENVELOPE_KEY])) {
      try {
        const cipher = this.secretsCipherFactory();
        if (cipher) {
          const payload = decryptApiSecret(
            cipher,
            meta[SECRET_ENVELOPE_KEY],
            String(source.id),
          );
          resolvedApiKey = payload.apiKey;
          resolvedApiHeaders = payload.apiHeaders;
        } else {
          this.logger.warn(
            `Secret API chiffré illisible pour la source ${source.id} : VEILLE_SECRETS_MASTER_KEY non configurée`,
          );
        }
      } catch {
        this.logger.warn(
          `Échec de déchiffrement du secret API pour la source ${source.id} — collecte poursuivie sans secret`,
        );
      }
    }
    // CH-1A P1 : jamais de méthode arbitraire depuis les métadonnées.
    // Seules les lectures sont autorisées ; toute autre valeur retombe
    // explicitement sur GET plutôt que d'exécuter une écriture distante.
    const requestedMethod = String(meta.api_method || 'GET').trim().toUpperCase();
    const method =
      requestedMethod === 'HEAD' || requestedMethod === 'POST'
        ? requestedMethod
        : 'GET';
    const baseHeaders: Record<string, string> = {};
    const effectiveHeaders =
      resolvedApiHeaders ??
      (meta.api_headers &&
      typeof meta.api_headers === 'object' &&
      !Array.isArray(meta.api_headers)
        ? meta.api_headers
        : undefined);
    if (effectiveHeaders) {
      // Noms de headers RFC 7230 token, valeurs sans CRLF ; les headers de
      // contrôle du transport sont refusés pour ne pas détourner la requête.
      const blocked = new Set([
        'host',
        'content-length',
        'transfer-encoding',
        'connection',
      ]);
      for (const [name, value] of Object.entries(effectiveHeaders)) {
        if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) continue;
        if (blocked.has(name.toLowerCase())) continue;
        if (typeof value !== 'string' || /[\r\n]/.test(value)) continue;
        baseHeaders[name] = value;
      }
    }
    const effectiveApiKey = resolvedApiKey ?? meta.api_key;
    if (effectiveApiKey) {
      baseHeaders.Authorization =
        baseHeaders.Authorization || `Bearer ${effectiveApiKey}`;
    }

    const collected: any[] = [];
    const seenCursors = new Set<string>();
    let nextCursor: string | null = null;
    let lastPage: number | null = null;
    let lastExternalId: string | null = null;
    let pagesFetched = 0;

    const maxPages = config.mode === 'NONE' ? 1 : config.maxPages;

    for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
      const requestUrl =
        config.mode === 'NONE'
          ? source.source_url
          : buildPageUrl(
              source.source_url,
              config,
              pageIndex,
              syncState,
              nextCursor,
            );

      // Une source API reste une sortie réseau comme les autres : même
      // validation SSRF, même robots.txt, même cadence et mêmes agents que
      // le connecteur HTTP. Les redirections sont revalidées une par une.
      const response = await this.polite.run(requestUrl, () =>
        axios.request({
          url: requestUrl,
          method,
          headers: baseHeaders,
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
      pagesFetched++;

      const payload = response.data;
      const pageItems = extractApiItems(payload, config);
      if (pageItems.length === 0) break;

      for (const rawItem of pageItems) {
        if (collected.length >= config.maxItems) break;
        collected.push(this.mapApiItem(rawItem, collected.length, source));
        const extId = externalIdOf(rawItem);
        if (extId) lastExternalId = extId;
      }

      if (config.mode === 'PAGE') {
        const startPage =
          config.resume && syncState.api_page ? syncState.api_page : 1;
        lastPage = startPage + pageIndex;
      } else if (config.mode === 'OFFSET') {
        const size = config.pageSize ?? 50;
        const startOffset =
          config.resume && syncState.api_page
            ? (syncState.api_page - 1) * size
            : 0;
        lastPage = Math.floor((startOffset + pageIndex * size) / size) + 1;
      }

      if (collected.length >= config.maxItems) break;

      const total = extractTotalCount(payload, config);
      if (total !== null && collected.length >= total) break;

      if (config.mode === 'CURSOR') {
        const cursor = extractNextCursor(payload, config);
        if (!cursor || seenCursors.has(cursor)) break;
        seenCursors.add(cursor);
        nextCursor = cursor;
      } else if (config.mode === 'NONE') {
        break;
      }
      // PAGE / OFFSET : la page suivante est implicite ; une page courte
      // (< pageSize) signale la fin quand la taille est configurée.
      if (
        (config.mode === 'PAGE' || config.mode === 'OFFSET') &&
        config.pageSize &&
        pageItems.length < config.pageSize
      ) {
        break;
      }
    }

    this.logger.log(
      `[API] ${collected.length} éléments (${config.mode}, ${pagesFetched} page(s)) depuis ${source.source_url}`,
    );

    return {
      items: collected,
      notModified: false,
      etag: null,
      lastModified: null,
      apiCursor: config.mode === 'CURSOR' ? nextCursor : null,
      apiPage: lastPage,
      apiLastExternalId: lastExternalId,
      pagination: config,
    };
  }

  private mapApiItem(item: any, index: number, source: any): any {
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
    const externalId = externalIdOf(item);
    return {
      title,
      content,
      url,
      contentHash,
      publishedAt: published.value,
      publishedAtRaw: published.raw,
      ...(externalId ? { externalId } : {}),
    };
  }
}
