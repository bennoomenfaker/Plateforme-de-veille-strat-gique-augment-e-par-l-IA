/**
 * Fixtures partagées des tests P3.3 (aucune I/O).
 */
import { normalizeForMatch } from '../../common/text-normalize';
import {
  buildEffectiveConfig,
  CompetitorRow,
  KeywordRow,
  PerimeterRow,
  ProjectConfigRow,
} from '../qualification-config';
import { EffectiveQualificationConfig, QualificationDocument } from '../qualification.types';

let counter = 0;
function nextId(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

export function keyword(partial: Partial<KeywordRow> & { phrase: string }): KeywordRow {
  return {
    id: partial.id ?? nextId('kw'),
    phrase: partial.phrase,
    normalized_phrase: partial.normalized_phrase ?? normalizeForMatch(partial.phrase),
    group: partial.group ?? 'CONTEXT',
    weight: partial.weight ?? 1,
    language: partial.language ?? 'und',
    aliases: partial.aliases ?? [],
    match_mode: partial.match_mode ?? 'WORD',
    is_active: partial.is_active ?? true,
  };
}

export function perimeter(
  partial: Partial<PerimeterRow> & { name?: string | null; normalized_value?: string | null },
): PerimeterRow {
  return {
    id: partial.id ?? nextId('per'),
    name: partial.name ?? null,
    type: partial.type ?? 'GEOGRAPHIC',
    value: partial.value ?? null,
    normalized_value:
      partial.normalized_value ?? (partial.name ? normalizeForMatch(partial.name) : null),
    aliases: partial.aliases ?? [],
    level: partial.level ?? null,
    iso_code: partial.iso_code ?? null,
    is_active: partial.is_active ?? true,
  };
}

export function competitor(
  partial: Partial<CompetitorRow> & { name: string },
): CompetitorRow {
  return {
    id: partial.id ?? nextId('cmp'),
    name: partial.name,
    normalized_name: partial.normalized_name ?? normalizeForMatch(partial.name),
    aliases: partial.aliases ?? [],
    website: partial.website ?? null,
    is_active: partial.is_active ?? true,
  };
}

export function buildConfig(options: {
  project?: ProjectConfigRow;
  keywords?: KeywordRow[];
  perimeters?: PerimeterRow[];
  competitors?: CompetitorRow[];
}): EffectiveQualificationConfig {
  return buildEffectiveConfig(
    options.project ?? { qualification_config: null, qualification_config_version: 1 },
    options.keywords ?? [],
    options.perimeters ?? [],
    options.competitors ?? [],
  );
}

export function document(overrides: Partial<QualificationDocument> = {}): QualificationDocument {
  return {
    processedItemId: overrides.processedItemId ?? 'pi-test',
    title: overrides.title ?? null,
    contentClean: overrides.contentClean ?? null,
    contentExcerpt: overrides.contentExcerpt ?? null,
    language: overrides.language ?? 'fr',
    sourceType: overrides.sourceType ?? 'WEB',
    sourceName: overrides.sourceName ?? 'Source test',
    sourceUrl: overrides.sourceUrl ?? 'https://example.com/a',
    articleUrl: overrides.articleUrl ?? 'https://example.com/article',
    publishedAt: overrides.publishedAt ?? new Date('2026-01-15T10:00:00.000Z'),
  };
}

export function reasonCodes(result: { reasons: Array<{ code: string }> }): string[] {
  return result.reasons.map((item) => item.code);
}
