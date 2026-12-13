/**
 * Construction de la configuration effective (défauts + validation) et du
 * snapshot / payload de hash.
 *
 * Source unique : `ProjectKeyword`, `ProjectPerimeter`, `Competitor` et
 * `Project.qualification_config`. Aucun accès Prisma ici.
 */
import { canonicalizeUrl, normalizeForMatch } from '../common/text-normalize';
import { sha256Canonical } from './config-canonicalizer';
import {
  canonicalGeoReferenceTerms,
  parseGeoReferenceTerms,
} from './geo-reference';
import {
  EffectiveCompetitor,
  EffectiveKeyword,
  EffectivePerimeter,
  EffectiveQualificationConfig,
  KeywordGroupName,
  MatchModeName,
  PerimeterTypeName,
} from './qualification.types';

/** Version du moteur : à incrémenter à chaque changement de règle. */
// v2 (T-5.12) : référentiel « hors périmètre » configurable par projet.
export const ENGINE_VERSION = 3;
export const CONFIG_SCHEMA_VERSION = 2;

export const DEFAULT_WEIGHTS = { keyword: 0.5, geo: 0.2, competitor: 0.3 };
export const DEFAULT_DIAGNOSTIC_RELEVANCE = 0.35;

export interface ProjectConfigRow {
  qualification_config?: unknown;
  qualification_config_version?: number | null;
}

export interface KeywordRow {
  id: string;
  phrase?: string | null;
  normalized_phrase?: string | null;
  group?: KeywordGroupName | string | null;
  weight?: number | null;
  language?: string | null;
  aliases?: string[] | null;
  match_mode?: MatchModeName | string | null;
  is_active?: boolean | null;
}

export interface PerimeterRow {
  id: string;
  name?: string | null;
  type?: PerimeterTypeName | string | null;
  value?: string | null;
  normalized_value?: string | null;
  aliases?: string[] | null;
  level?: string | null;
  iso_code?: string | null;
  is_active?: boolean | null;
}

export interface CompetitorRow {
  id: string;
  name?: string | null;
  normalized_name?: string | null;
  aliases?: string[] | null;
  website?: string | null;
  is_active?: boolean | null;
}

function clamp01(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function toNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readBoolean(
  source: Record<string, unknown>,
  snake: string,
  camel: string,
  fallback: boolean,
): boolean {
  if (typeof source[snake] === 'boolean') return source[snake] as boolean;
  if (typeof source[camel] === 'boolean') return source[camel] as boolean;
  return fallback;
}

function readObject(source: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = source[key];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeAliases(aliases: string[] | null | undefined): string[] {
  const unique = new Set<string>();
  for (const alias of aliases ?? []) {
    const normalized = normalizeForMatch(alias);
    if (normalized) unique.add(normalized);
  }
  return Array.from(unique).sort();
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function buildEffectiveConfig(
  project: ProjectConfigRow,
  keywordRows: KeywordRow[],
  perimeterRows: PerimeterRow[],
  competitorRows: CompetitorRow[],
): EffectiveQualificationConfig {
  const raw =
    project?.qualification_config &&
    typeof project.qualification_config === 'object' &&
    !Array.isArray(project.qualification_config)
      ? (project.qualification_config as Record<string, unknown>)
      : {};

  const rawWeights = readObject(raw, 'weights');
  const rawThresholds = readObject(raw, 'thresholds');

  const weights = {
    keyword: clamp01(
      toNumber(rawWeights.keyword, DEFAULT_WEIGHTS.keyword),
      DEFAULT_WEIGHTS.keyword,
    ),
    geo: clamp01(toNumber(rawWeights.geo, DEFAULT_WEIGHTS.geo), DEFAULT_WEIGHTS.geo),
    competitor: clamp01(
      toNumber(rawWeights.competitor, DEFAULT_WEIGHTS.competitor),
      DEFAULT_WEIGHTS.competitor,
    ),
  };
  if (weights.keyword + weights.geo + weights.competitor <= 0) {
    weights.keyword = DEFAULT_WEIGHTS.keyword;
    weights.geo = DEFAULT_WEIGHTS.geo;
    weights.competitor = DEFAULT_WEIGHTS.competitor;
  }

  const diagnosticRaw =
    rawThresholds.diagnostic_relevance ?? rawThresholds.diagnosticRelevance;

  const thresholds = {
    diagnosticRelevance: clamp01(
      toNumber(diagnosticRaw, DEFAULT_DIAGNOSTIC_RELEVANCE),
      DEFAULT_DIAGNOSTIC_RELEVANCE,
    ),
  };

  const keywords: EffectiveKeyword[] = (keywordRows ?? [])
    .filter((row) => row && row.is_active !== false)
    .map((row) => {
      const phrase = (row.phrase ?? '').toString();
      const normalized = normalizeForMatch(row.normalized_phrase ?? phrase);
      const group = (row.group ?? 'CONTEXT') as KeywordGroupName;
      const matchMode = (row.match_mode ?? 'WORD') as MatchModeName;
      const language = normalizeForMatch(row.language ?? 'und') || 'und';
      return {
        id: row.id,
        phrase,
        normalized,
        group,
        weight: Math.max(0, toNumber(row.weight, 1)),
        language,
        aliases: normalizeAliases(row.aliases),
        matchMode,
      };
    })
    .filter((row) => row.normalized.length > 0)
    .sort(
      (a, b) =>
        compare(a.group, b.group) ||
        compare(a.normalized, b.normalized) ||
        compare(a.language, b.language) ||
        compare(a.id, b.id),
    );

  const perimeters: EffectivePerimeter[] = (perimeterRows ?? [])
    .filter((row) => row && row.is_active !== false)
    .map((row) => {
      const normalizedValue =
        normalizeForMatch(row.normalized_value ?? row.name ?? row.value) || null;
      return {
        id: row.id,
        name: row.name ?? null,
        type: (row.type ?? 'GEOGRAPHIC') as PerimeterTypeName,
        value: row.value ?? null,
        normalizedValue,
        aliases: normalizeAliases(row.aliases),
        level: row.level ?? null,
        isoCode: row.iso_code ? normalizeForMatch(row.iso_code) : null,
      };
    })
    .sort(
      (a, b) =>
        compare(a.type, b.type) ||
        compare(a.normalizedValue ?? '', b.normalizedValue ?? '') ||
        compare(a.id, b.id),
    );

  const competitors: EffectiveCompetitor[] = (competitorRows ?? [])
    .filter((row) => row && row.is_active !== false)
    .map((row) => ({
      id: row.id,
      name: (row.name ?? '').toString(),
      normalizedName: normalizeForMatch(row.normalized_name ?? row.name),
      aliases: normalizeAliases(row.aliases),
      website: row.website ?? null,
    }))
    .filter((row) => row.normalizedName.length > 0)
    .sort((a, b) => compare(a.normalizedName, b.normalizedName) || compare(a.id, b.id));

  return {
    schemaVersion: Math.max(1, toNumber(raw.schema_version ?? raw.schemaVersion, CONFIG_SCHEMA_VERSION)),
    configVersion: Math.max(1, toNumber(project?.qualification_config_version, 1)),
    engineVersion: ENGINE_VERSION,
    autoExclude: readBoolean(raw, 'auto_exclude', 'autoExclude', false),
    gateCollection: readBoolean(raw, 'gate_collection', 'gateCollection', false),
    // Seule politique supportée : REQUIRED_GATE (D1-A).
    keepPolicy: 'REQUIRED_GATE',
    strongSignalCompetitor: readBoolean(
      raw,
      'strong_signal_competitor',
      'strongSignalCompetitor',
      false,
    ),
    allowIndirectGeoKeep: readBoolean(
      raw,
      'allow_indirect_geo_keep',
      'allowIndirectGeoKeep',
      false,
    ),
    accentInsensitive: readBoolean(raw, 'accent_insensitive', 'accentInsensitive', true),
    weights,
    thresholds,
    keywords,
    perimeters,
    // T-5.12 — référentiel « hors périmètre » lu dans la config du projet,
    // avec repli sur un défaut générique (aucune liste de pays figée).
    geoReferenceTerms: parseGeoReferenceTerms(
      raw.geo_reference_terms ?? raw.geoReferenceTerms,
    ),
    competitors,
    rawConfig: raw,
  };
}

/** Snapshot immuable stocké en base (ids inclus pour l'audit). */
export function buildConfigSnapshot(config: EffectiveQualificationConfig): Record<string, unknown> {
  return {
    schema_version: config.schemaVersion,
    config_version: config.configVersion,
    engine_version: config.engineVersion,
    policy: {
      auto_exclude: config.autoExclude,
      gate_collection: config.gateCollection,
      keep_policy: config.keepPolicy,
      strong_signal_competitor: config.strongSignalCompetitor,
      allow_indirect_geo_keep: config.allowIndirectGeoKeep,
      accent_insensitive: config.accentInsensitive,
    },
    weights: {
      keyword: config.weights.keyword,
      geo: config.weights.geo,
      competitor: config.weights.competitor,
    },
    thresholds: { diagnostic_relevance: config.thresholds.diagnosticRelevance },
    geo_reference_terms: config.geoReferenceTerms,
    keywords: config.keywords.map((keyword) => ({
      id: keyword.id,
      phrase: keyword.phrase,
      normalized: keyword.normalized,
      group: keyword.group,
      weight: keyword.weight,
      language: keyword.language,
      aliases: keyword.aliases,
      match_mode: keyword.matchMode,
    })),
    perimeters: config.perimeters.map((perimeter) => ({
      id: perimeter.id,
      name: perimeter.name,
      type: perimeter.type,
      value: perimeter.value,
      normalized_value: perimeter.normalizedValue,
      aliases: perimeter.aliases,
      level: perimeter.level,
      iso_code: perimeter.isoCode,
    })),
    competitors: config.competitors.map((competitor) => ({
      id: competitor.id,
      name: competitor.name,
      normalized_name: competitor.normalizedName,
      aliases: competitor.aliases,
      website: competitor.website,
    })),
  };
}

/** Payload sémantique du hash : aucune `id`, aucun libellé non décisionnel. */
export function buildConfigHashPayload(
  config: EffectiveQualificationConfig,
): Record<string, unknown> {
  return {
    engine_version: config.engineVersion,
    schema_version: config.schemaVersion,
    auto_exclude: config.autoExclude,
    keep_policy: config.keepPolicy,
    strong_signal_competitor: config.strongSignalCompetitor,
    allow_indirect_geo_keep: config.allowIndirectGeoKeep,
    accent_insensitive: config.accentInsensitive,
    weights: {
      keyword: config.weights.keyword,
      geo: config.weights.geo,
      competitor: config.weights.competitor,
    },
    thresholds: { diagnostic_relevance: config.thresholds.diagnosticRelevance },
    geo_reference_terms: canonicalGeoReferenceTerms(config.geoReferenceTerms),
    keywords: config.keywords.map((keyword) => ({
      normalized: keyword.normalized,
      group: keyword.group,
      weight: keyword.weight,
      language: keyword.language,
      aliases: keyword.aliases,
      match_mode: keyword.matchMode,
    })),
    perimeters: config.perimeters.map((perimeter) => ({
      type: perimeter.type,
      normalized_value: perimeter.normalizedValue,
      aliases: perimeter.aliases,
      level: perimeter.level,
      iso_code: perimeter.isoCode,
    })),
    competitors: config.competitors.map((competitor) => ({
      normalized_name: competitor.normalizedName,
      aliases: competitor.aliases,
      website: canonicalizeUrl(competitor.website),
    })),
  };
}

export function computeConfigHash(config: EffectiveQualificationConfig): string {
  return sha256Canonical(buildConfigHashPayload(config));
}
