import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/**
 * Configuration éditable des mots-clés de qualification (P3.3).
 *
 * `REQUIRED` conditionne le `KEEP` (`REQUIRED_GATE`), `CONTEXT` ne suffit jamais
 * à garder un document, `EXCLUDED` alimente l'auto-exclusion. Le groupe n'est
 * donc pas décoratif : il est validé strictement.
 */
export const KEYWORD_GROUPS = ['REQUIRED', 'CONTEXT', 'EXCLUDED'] as const;
export const KEYWORD_MATCH_MODES = ['CONTAINS', 'WORD', 'EXACT'] as const;

const MAX_PHRASE = 200;
const MAX_ALIAS = 100;
const MAX_ALIASES = 20;

export class CreateProjectKeywordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_PHRASE)
  phrase: string;

  @IsIn([...KEYWORD_GROUPS])
  group: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  weight?: number;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(8)
  language?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ALIASES)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_ALIAS, { each: true })
  aliases?: string[];

  @IsOptional()
  @IsIn([...KEYWORD_MATCH_MODES])
  match_mode?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateProjectKeywordDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_PHRASE)
  phrase?: string;

  @IsOptional()
  @IsIn([...KEYWORD_GROUPS])
  group?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  weight?: number;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(8)
  language?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ALIASES)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_ALIAS, { each: true })
  aliases?: string[];

  @IsOptional()
  @IsIn([...KEYWORD_MATCH_MODES])
  match_mode?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export interface KeywordListFilters {
  group?: (typeof KEYWORD_GROUPS)[number];
  isActive?: boolean;
}

/**
 * Valide les filtres de liste sans jamais inventer de valeur : un groupe
 * inconnu ou un booléen illisible est refusé, pas ignoré silencieusement.
 */
export function parseKeywordListQuery(
  query: Record<string, unknown> | undefined,
): KeywordListFilters {
  const filters: KeywordListFilters = {};

  const rawGroup = query?.group;
  if (rawGroup !== undefined && rawGroup !== '') {
    const group = String(rawGroup).toUpperCase();
    if (!(KEYWORD_GROUPS as readonly string[]).includes(group)) {
      throw new InvalidKeywordFilter(
        `Groupe de mots-clés invalide : ${String(rawGroup)}`,
      );
    }
    filters.group = group as KeywordListFilters['group'];
  }

  const rawActive = query?.active;
  if (rawActive !== undefined && rawActive !== '') {
    const value = String(rawActive).toLowerCase();
    if (value !== 'true' && value !== 'false') {
      throw new InvalidKeywordFilter(
        `Filtre « active » invalide : ${String(rawActive)} (attendu true/false)`,
      );
    }
    filters.isActive = value === 'true';
  }

  return filters;
}

/** Erreur de filtre, convertie en 400 par le contrôleur. */
export class InvalidKeywordFilter extends Error {}
