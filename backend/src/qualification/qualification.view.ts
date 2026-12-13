/**
 * Projection HTTP des décisions de qualification (T-5.7).
 *
 * Le service renvoie des lignes Prisma ; ce module les transforme en vues
 * stables, sans `config_snapshot` brut par défaut. Les scores restent séparés :
 * la décision de filtrage n'est jamais fusionnée avec le QCV ni une conclusion.
 */
import { Prisma } from '../../generated/prisma';

/** Champs du document joints à chaque décision. */
export const DOCUMENT_SELECT = {
  id: true,
  title: true,
  source_type: true,
  source_name: true,
  source_url: true,
  article_url: true,
  published_at: true,
  language: true,
  word_count: true,
  content_excerpt: true,
} satisfies Prisma.ProcessedItemSelect;

type Row = Record<string, any>;

export interface QualificationDocumentView {
  id: string;
  title: string | null;
  source_type: string | null;
  source_name: string | null;
  source_url: string | null;
  article_url: string | null;
  published_at: Date | null;
  language: string | null;
  word_count: number | null;
  content_excerpt: string | null;
}

export interface QualificationView {
  id: string;
  project_id: string;
  processed_item_id: string;
  decision: 'KEEP' | 'REVIEW' | 'EXCLUDE';
  geo_decision: 'DIRECT' | 'INDIRECT' | 'OUT_OF_SCOPE' | 'UNKNOWN';
  relevance_score: number;
  keyword_score: number;
  geo_score: number;
  competitor_score: number;
  found_required: string[];
  found_context: string[];
  found_excluded: string[];
  found_perimeters: string[];
  found_competitors: string[];
  reasons: unknown;
  config_version: number;
  config_hash: string;
  trigger: 'MANUAL' | 'COLLECTION' | 'RECONFIGURATION';
  evaluated_at: Date;
  supersedes_id: string | null;
  document: QualificationDocumentView | null;
  /** Uniquement en mode `detail` : snippets, offsets et empreinte du document. */
  matches?: unknown;
}

export interface QualificationHistoryView {
  id: string;
  decision: 'KEEP' | 'REVIEW' | 'EXCLUDE';
  geo_decision: 'DIRECT' | 'INDIRECT' | 'OUT_OF_SCOPE' | 'UNKNOWN';
  trigger: 'MANUAL' | 'COLLECTION' | 'RECONFIGURATION';
  evaluated_at: Date;
  config_version: number;
  config_hash: string;
  supersedes_id: string | null;
  relevance_score: number;
}

function documentView(row: Row): QualificationDocumentView | null {
  const doc = row.processed_item;
  if (!doc) return null;
  return {
    id: doc.id,
    title: doc.title,
    source_type: doc.source_type,
    source_name: doc.source_name,
    source_url: doc.source_url,
    article_url: doc.article_url,
    published_at: doc.published_at,
    language: doc.language,
    word_count: doc.word_count,
    content_excerpt: doc.content_excerpt,
  };
}

export type QualificationViewMode = 'list' | 'detail';

/**
 * `list` : champs nécessaires au tableau et au motif principal.
 * `detail` : ajoute `matches` pour l'explication.
 * `config_snapshot` n'est **jamais** exposé : volume et données de config brutes.
 */
export function toQualificationView(
  row: Row,
  mode: QualificationViewMode = 'list',
): QualificationView {
  const view: QualificationView = {
    id: row.id,
    project_id: row.project_id,
    processed_item_id: row.processed_item_id,
    decision: row.decision,
    geo_decision: row.geo_decision,
    relevance_score: row.relevance_score,
    keyword_score: row.keyword_score,
    geo_score: row.geo_score,
    competitor_score: row.competitor_score,
    found_required: row.found_required ?? [],
    found_context: row.found_context ?? [],
    found_excluded: row.found_excluded ?? [],
    found_perimeters: row.found_perimeters ?? [],
    found_competitors: row.found_competitors ?? [],
    reasons: row.reasons,
    config_version: row.config_version,
    config_hash: row.config_hash,
    trigger: row.trigger,
    evaluated_at: row.evaluated_at,
    supersedes_id: row.supersedes_id,
    document: documentView(row),
  };

  if (mode === 'detail') {
    view.matches = row.matches;
  }

  return view;
}

/** Entrée d'historique compacte (pas de matches ni de raisons volumineuses). */
export function toHistoryView(row: Row): QualificationHistoryView {
  return {
    id: row.id,
    decision: row.decision,
    geo_decision: row.geo_decision,
    trigger: row.trigger,
    evaluated_at: row.evaluated_at,
    config_version: row.config_version,
    config_hash: row.config_hash,
    supersedes_id: row.supersedes_id,
    relevance_score: row.relevance_score,
  };
}
