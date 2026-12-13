/**
 * Types du moteur de qualification P3.3.
 *
 * Ce fichier ne dépend ni de Prisma ni de Nest : le moteur pur ne connaît que
 * ces structures. Le service fait la traduction depuis les lignes Prisma.
 */

export type KeywordGroupName = 'REQUIRED' | 'CONTEXT' | 'EXCLUDED';
export type MatchModeName = 'CONTAINS' | 'WORD' | 'EXACT';
export type PerimeterTypeName = 'GEOGRAPHIC' | 'SECTORAL';
export type QualificationDecisionName = 'KEEP' | 'REVIEW' | 'EXCLUDE';
export type GeoDecisionName = 'DIRECT' | 'INDIRECT' | 'OUT_OF_SCOPE' | 'UNKNOWN';
export type QualificationTriggerName = 'MANUAL' | 'RECONFIGURATION' | 'COLLECTION';

export type ReasonSeverity = 'INFO' | 'CONFIG' | 'DECISION';

export type ReasonCode =
  | 'REQUIRED_SATISFIED'
  | 'REQUIRED_MISSING'
  | 'NO_REQUIRED_CONFIGURED'
  | 'CONTEXT_ONLY'
  | 'EXCLUDED_PRESENT'
  | 'CONFLICT_REQUIRED_EXCLUDED'
  | 'EXCLUDE_DISABLED'
  | 'NEAR_DUPLICATE_SUSPECTED'
  | 'GEO_DIRECT'
  | 'GEO_UNKNOWN'
  | 'GEO_OUT_OF_SCOPE'
  | 'GEO_NOT_CONFIGURED'
  | 'GEO_DIRECT_OVERRIDES_EXCLUDE'
  | 'COMPETITOR_MATCH'
  | 'COMPETITORS_NOT_CONFIGURED'
  | 'PERIMETERS_NOT_CONFIGURED'
  | 'KEYWORDS_NOT_CONFIGURED'
  | 'NO_QUALIFICATION_CONFIGURATION'
  | 'LANGUAGE_MISMATCH'
  | 'LOW_RELEVANCE'
  | 'NO_SIGNAL';

export interface EffectiveKeyword {
  id: string;
  /** Libellé original (audit / affichage). */
  phrase: string;
  /** Phrase normalisée de base (identique à `normalized_phrase` stocké). */
  normalized: string;
  group: KeywordGroupName;
  weight: number;
  /** `'und'` = compatible avec toute langue. */
  language: string;
  /** Alias normalisés, triés, dédupliqués. */
  aliases: string[];
  matchMode: MatchModeName;
}

export interface EffectivePerimeter {
  id: string;
  name: string | null;
  type: PerimeterTypeName;
  value: string | null;
  /** `normalized_value` stocké, sinon normalisation de `name`/`value`. */
  normalizedValue: string | null;
  /** Alias normalisés, triés, dédupliqués. */
  aliases: string[];
  level: string | null;
  isoCode: string | null;
}

export interface EffectiveCompetitor {
  id: string;
  name: string;
  normalizedName: string;
  /** Alias normalisés, triés, dédupliqués. */
  aliases: string[];
  website: string | null;
}

export interface EffectiveQualificationConfig {
  schemaVersion: number;
  configVersion: number;
  engineVersion: number;
  autoExclude: boolean;
  gateCollection: boolean;
  keepPolicy: 'REQUIRED_GATE';
  strongSignalCompetitor: boolean;
  allowIndirectGeoKeep: boolean;
  accentInsensitive: boolean;
  weights: { keyword: number; geo: number; competitor: number };
  thresholds: { diagnosticRelevance: number };
  keywords: EffectiveKeyword[];
  perimeters: EffectivePerimeter[];
  /** Référentiel « hors périmètre » propre au projet (T-5.12). */
  geoReferenceTerms: string[];
  competitors: EffectiveCompetitor[];
  /** Configuration brute conservée pour le snapshot (audit). */
  rawConfig: unknown;
}

export interface QualificationDocument {
  processedItemId: string;
  title: string | null;
  contentClean: string | null;
  contentExcerpt: string | null;
  language: string | null;
  sourceType: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  articleUrl: string | null;
  publishedAt: Date | string | null;
}

export interface QualificationInput {
  projectId: string;
  document: QualificationDocument;
  config: EffectiveQualificationConfig;
  /**
   * T-4.5 — suspicion de quasi-doublon issue du pré-traitement.
   * `SUSPECTED` plafonne un `KEEP` à `REVIEW` (arbitrage métier du
   * 2026-12-12) : le doublon probable n'est pas supprimé, il est revu.
   */
  nearDuplicate?: NearDuplicateInfo | null;
}

export interface NearDuplicateInfo {
  status: 'NONE' | 'SUSPECTED';
  score: number | null;
  of_processed_item_id: string | null;
  method: string | null;
  version?: string | null;
}

export interface KeywordMatchProof {
  phrase: string;
  normalized: string;
  group: KeywordGroupName;
  mode: MatchModeName;
  field: 'title' | 'content';
  offset: number;
  snippet: string;
  weight: number;
}

export interface PerimeterMatchProof {
  name: string;
  normalized: string;
  type: PerimeterTypeName;
  field: 'title' | 'content';
  offset: number;
  snippet: string;
  matchedTerm: string;
}

export interface CompetitorMatchProof {
  name: string;
  normalized: string;
  field: 'title' | 'content' | 'host';
  offset: number;
  snippet: string;
  matchedTerm: string;
}

export interface QualificationMatches {
  keywords: KeywordMatchProof[];
  perimeters: PerimeterMatchProof[];
  competitors: CompetitorMatchProof[];
  meta: {
    engine_version: number;
    document_fingerprint: string;
    accent_insensitive: boolean;
    scanned_title: boolean;
    scanned_content: boolean;
    near_duplicate?: {
      status: 'NONE' | 'SUSPECTED';
      score: number | null;
      of_processed_item_id: string | null;
      method: string | null;
    } | null;
  };
}

export interface QualificationReason {
  code: ReasonCode;
  severity: ReasonSeverity;
  message: string;
  evidence?: Record<string, unknown>;
}

export interface QualificationSignals {
  requiredSatisfied: boolean;
  strongSignal: boolean;
  blockingConflict: boolean;
  excludedPresent: boolean;
  languageCompatible: boolean;
  nearDuplicateSuspected: boolean;
}

export interface QualificationResult {
  decision: QualificationDecisionName;
  wouldExclude: boolean;
  geoDecision: GeoDecisionName;
  relevanceScore: number;
  keywordScore: number;
  geoScore: number;
  competitorScore: number;
  foundRequired: string[];
  foundContext: string[];
  foundExcluded: string[];
  foundPerimeters: string[];
  foundCompetitors: string[];
  matches: QualificationMatches;
  reasons: QualificationReason[];
  signals: QualificationSignals;
}

/** Résultat de la persistance (service). */
export interface QualificationPersistResult {
  created: boolean;
  qualificationId: string;
  result: QualificationResult;
}
