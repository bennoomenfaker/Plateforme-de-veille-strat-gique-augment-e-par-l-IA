import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { TagDimension, TagTargetType } from '../../../../generated/prisma';

/**
 * Contrats d'entrée de l'API d'étiquetage (correction P1-01).
 *
 * Principe : **aucune propriété de provenance ni de validation n'est acceptée
 * du client**. `source` et `validated` sont calculés par le serveur selon la
 * route utilisée (`proposeTags` → `RULE`, `addAnalystTags` → `ANALYST`,
 * `PATCH validation` seul producteur de `validated = true`).
 *
 * Bornes : `MAX_TAG_VALUE` et `MAX_ALIAS` reprennent les bornes techniques des
 * DTO existants (`keyword.dto.ts`), `MAX_JUSTIFICATION` reprend la borne de P9
 * (`evidence-tag-proposer.ts:37`). Aucune règle métier nouvelle.
 */
const MAX_TAG_VALUE = 200;
const MAX_ALIAS = 100;
const MAX_TARGET_ID = 64;
const MAX_JUSTIFICATION = 400;

/** Une proposition d'étiquette. Ni provenance, ni validation. */
export class TagProposalDto {
  @IsIn(Object.values(TagDimension))
  dimension: TagDimension;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_TAG_VALUE)
  tagValue: string;

  @IsOptional()
  @IsIn(Object.values(TagTargetType))
  targetType?: TagTargetType | null;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TARGET_ID)
  targetId?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  confidence?: number;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_JUSTIFICATION)
  justification?: string | null;
}

/** Lot de propositions (route automatique et route analyste). */
export class ProposeTagsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TagProposalDto)
  tags: TagProposalDto[];

  @IsOptional()
  @IsBoolean()
  requireDefinition?: boolean;

  @IsOptional()
  @IsBoolean()
  strict?: boolean;
}

/** Validation humaine : `validated` obligatoire (plus de `false` implicite). */
export class ValidateTagDto {
  @IsBoolean()
  validated: boolean;
}

/** Création/mise à jour d'une définition projet (jamais `is_system`). */
export class UpsertTagDefinitionDto {
  @IsIn(Object.values(TagDimension))
  dimension: TagDimension;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_TAG_VALUE)
  value: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(MAX_ALIAS, { each: true })
  aliases?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

/** Localisation vérifiée d'une preuve (offsets nullables). */
export class SetEvidenceLocationDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  paragraphIndex?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  charStart?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  charEnd?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  pageNumber?: number | null;
}
