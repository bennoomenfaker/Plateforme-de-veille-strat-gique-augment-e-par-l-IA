/**
 * Ingestion externe normalisée (CH-1, sans MCP).
 *
 * Point d'entrée unique des éléments poussés par des outils externes
 * (n8n/webhooks, adaptateur conversationnel type Hexabot, flux relais
 * type Feedly/Google Alerts poussés par un workflow) vers le pipeline
 * natif de VeilleAI.
 *
 * Règles architecturales (brief CH-1) :
 *  - aucun accès direct à PostgreSQL par les outils externes : tout passe
 *    par ce service, côté VeilleAI uniquement ;
 *  - normalisation obligatoire avant persistance : URL canonique,
 *    date de collecte (`fetched_at`), hash d'idempotence scopé à la source,
 *    métadonnées de traçabilité (provenance, canal, compte connecté) —
 *    exactement comme les items des connecteurs natifs RSS/WEB/API ;
 *  - déduplication par l'unicité `(project_id, hash)` déjà en schéma :
 *    un même élément repoussé n'est jamais persisté deux fois.
 */
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { OrgAccessService } from '../../common/org-access.service';
import {
  canonicalizeCollectionUrl,
  sha256Hex,
} from '../filters/advanced-query';
import { normalizeItemPublishedDate } from '../published-date';
import { sanitizeText, sanitizeUrl } from '../../common/sanitize-error';

/** Canaux d'ingestion externe reconnus (journalisation minimale). */
export type ExternalIngestionChannel =
  | 'WEBHOOK'
  | 'N8N'
  | 'HEXABOT'
  | 'FEEDLY_RELAY'
  | 'GOOGLE_ALERTS_RELAY';

export interface ExternalIngestionItemInput {
  /** URL canonique de l'article/élément (obligatoire, sert de base au hash). */
  url: string;
  title?: string | null;
  content?: string | null;
  summary?: string | null;
  author?: string | null;
  publisher?: string | null;
  published_at?: string | Date | null;
  language?: string | null;
  /** Identifiant stable chez l'émetteur (GUID RSS, id n8n…) : prime sur l'URL pour le hash. */
  external_id?: string | null;
  /** Métadonnées libres de l'émetteur, conservées telles quelles dans `metadata.external`. */
  metadata?: Record<string, any> | null;
}

export interface ExternalIngestionInput {
  channel: ExternalIngestionChannel;
  /** Source du plan de collecte qui recevra les éléments (scoping du hash). */
  sourceId: string;
  items: ExternalIngestionItemInput[];
  /** Compte connecté à l'origine de la pousse (traçabilité, jamais le secret). */
  connectedAccountId?: string | null;
  /** Identifiant de corrélation fourni par l'émetteur (journalisation). */
  correlationId?: string | null;
}

export interface ExternalIngestionResult {
  project_id: string;
  collection_plan_id: string;
  source_id: string;
  channel: ExternalIngestionChannel;
  received: number;
  created: number;
  duplicates: number;
  updated: number;
  failed: number;
  errors: string[];
}

/** Plafond de taille d'un lot poussé en une requête (protection ingestion). */
const MAX_ITEMS_PER_PUSH = 200;
/** Plafond de taille d'un contenu textuel par item (2 Mio, aligné API). */
const MAX_CONTENT_CHARS = 2 * 1024 * 1024;

@Injectable()
export class ExternalIngestionService {
  private readonly logger = new Logger(ExternalIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  /**
   * Ingère un lot d'éléments externes dans le pipeline natif.
   *
   * L'autorisation est vérifiée sur le projet du plan (lecture org pour un
   * webhook authentifié par compte connecté, écriture pour un déclenchement
   * utilisateur) via `OrgAccessService` — jamais d'écriture hors périmètre.
   */
  async ingest(
    input: ExternalIngestionInput,
    actor: { userId: string; requireWrite: boolean },
  ): Promise<ExternalIngestionResult> {
    if (!input?.sourceId) {
      throw new BadRequestException('sourceId requis pour l’ingestion externe');
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestException('items[] requis et non vide');
    }
    if (input.items.length > MAX_ITEMS_PER_PUSH) {
      throw new BadRequestException(
        `Lot trop volumineux : ${input.items.length} items (max ${MAX_ITEMS_PER_PUSH})`,
      );
    }

    const source = await this.prisma.collectionPlanSource.findUnique({
      where: { id: input.sourceId },
      include: {
        collection_plan: {
          include: {
            hypothesis: { include: { axis: { include: { objective: true } } } },
          },
        },
      },
    });
    if (!source) throw new NotFoundException('Source de collecte introuvable');

    // Le projet se résout via hypothèse → axe → objectif (même patron que
    // `CollectionManager.getPlanProjectId`) : aucun raccourci hors schéma.
    const projectId =
      source.collection_plan.hypothesis?.axis?.objective?.project_id;
    if (!projectId) throw new NotFoundException('Projet du plan introuvable');
    if (actor.requireWrite) {
      await this.orgAccess.assertProjectWrite(projectId, actor.userId);
    } else {
      await this.orgAccess.assertProjectRead(projectId, actor.userId);
    }

    const result: ExternalIngestionResult = {
      project_id: projectId,
      collection_plan_id: source.collection_plan_id,
      source_id: source.id,
      channel: input.channel,
      received: input.items.length,
      created: 0,
      duplicates: 0,
      updated: 0,
      failed: 0,
      errors: [],
    };

    const fetchedAt = new Date();
    for (const raw of input.items) {
      try {
        const outcome = await this.ingestOne(source, projectId, raw, input, fetchedAt);
        result[outcome] += 1;
      } catch (err) {
        result.failed += 1;
        result.errors.push(
          sanitizeText(err instanceof Error ? err.message : String(err)),
        );
      }
    }

    this.logger.log(
      `Ingestion externe ${input.channel} (source ${source.id}, projet ${projectId}) : ` +
        `${result.created} créé(s), ${result.duplicates} doublon(s), ` +
        `${result.updated} mis à jour, ${result.failed} échec(s)` +
        (input.correlationId ? ` [corr ${input.correlationId}]` : ''),
    );
    return result;
  }

  /**
   * Normalise et persiste un élément : c'est ici que la couche de
   * normalisation unique s'applique, avant toute entrée dans le pipeline.
   */
  private async ingestOne(
    source: any,
    projectId: string,
    raw: ExternalIngestionItemInput,
    input: ExternalIngestionInput,
    fetchedAt: Date,
  ): Promise<'created' | 'duplicates' | 'updated'> {
    const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
    if (!url) throw new BadRequestException('Item sans URL : rejeté par la normalisation');

    const canonicalUrl = canonicalizeCollectionUrl(url);
    const title = raw.title ? sanitizeText(String(raw.title)) : null;
    const content = raw.content ? String(raw.content).slice(0, MAX_CONTENT_CHARS) : null;
    const summary = raw.summary ? sanitizeText(String(raw.summary)) : null;
    const published = normalizeItemPublishedDate({
      publishedAt: raw.published_at ?? undefined,
    });

    // Hash d'occurrence scopé à la source, même patron que le manager natif :
    // l'identifiant stable de l'émetteur prime, sinon l'URL canonique.
    const occurrenceKey = raw.external_id?.trim()
      ? `ext:${raw.external_id.trim()}`
      : canonicalUrl;
    const scopedHash = crypto
      .createHash('sha256')
      .update(`${source.id}:${occurrenceKey}`)
      .digest('hex');
    const contentSha256 = content ? sha256Hex(content) : null;

    const itemMetadata: Record<string, any> = {
      ingestion: {
        channel: input.channel,
        source_id: source.id,
        connected_account_id: input.connectedAccountId ?? null,
        correlation_id: input.correlationId ?? null,
        received_at: fetchedAt.toISOString(),
        external_id: raw.external_id ?? null,
      },
      canonical_url: canonicalUrl,
      content_sha256: contentSha256,
      published_date: published.value ? published.value.toISOString() : null,
      ...(raw.author ? { author: sanitizeText(String(raw.author)) } : {}),
      ...(raw.publisher ? { publisher: sanitizeText(String(raw.publisher)) } : {}),
      ...(summary ? { summary } : {}),
      ...(raw.language ? { language: String(raw.language) } : {}),
      ...(raw.metadata && typeof raw.metadata === 'object'
        ? { external: raw.metadata }
        : {}),
    };

    const existing = await this.prisma.rawItem.findUnique({
      where: { project_id_hash: { project_id: projectId, hash: scopedHash } },
    });

    if (existing) {
      const previousSha =
        ((existing.metadata as Record<string, any> | null)?.content_sha256 as
          | string
          | null
          | undefined) ?? null;
      const contentChanged =
        contentSha256 !== null && previousSha !== null && previousSha !== contentSha256;
      if (!contentChanged) return 'duplicates';
      await this.prisma.rawItem.update({
        where: { id: existing.id },
        data: {
          title: title ?? existing.title,
          content_raw: content ?? existing.content_raw,
          published_at: published.value ?? existing.published_at,
          article_url: canonicalUrl,
          metadata: {
            ...((existing.metadata as Record<string, any> | null) ?? {}),
            ...itemMetadata,
            content_updated_at: fetchedAt.toISOString(),
            previous_content_sha256: previousSha,
          },
        } as any,
      });
      return 'updated';
    }

    await this.prisma.rawItem.create({
      data: {
        project_id: projectId,
        collection_plan_id: source.collection_plan_id,
        source_type: source.source_type,
        source_name: source.source_label,
        source_url: sanitizeUrl(source.source_url) || null,
        article_url: canonicalUrl,
        file_path: null,
        title,
        content_raw: content,
        published_at: published.value,
        fetched_at: fetchedAt,
        hash: scopedHash,
        metadata: itemMetadata,
      } as any,
    });
    return 'created';
  }
}
