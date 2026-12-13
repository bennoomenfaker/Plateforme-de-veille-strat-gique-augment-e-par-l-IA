import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * Concurrents du projet : base du score `competitor` de la qualification.
 *
 * Le nom normalisé est calculé côté serveur (jamais accepté du client) pour
 * garantir l'unicité `(project_id, normalized_name)` et un hash de config stable.
 */
export const COMPETITOR_TYPES = ['DIRECT', 'INDIRECT'] as const;

const MAX_NAME = 200;
const MAX_ALIAS = 100;
const MAX_ALIASES = 20;

export class CreateCompetitorDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME)
  name: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ALIASES)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_ALIAS, { each: true })
  aliases?: string[];

  @IsOptional()
  @IsIn([...COMPETITOR_TYPES])
  type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  website?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateCompetitorDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ALIASES)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_ALIAS, { each: true })
  aliases?: string[];

  @IsOptional()
  @IsIn([...COMPETITOR_TYPES])
  type?: string;

  /** `null` explicite = retirer le site ; chaîne vide = retirer aussi. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  website?: string | null;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
