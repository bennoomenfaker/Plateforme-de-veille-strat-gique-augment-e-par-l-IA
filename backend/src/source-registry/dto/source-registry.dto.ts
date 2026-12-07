import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
} from 'class-validator';

const GRADES = ['A', 'B', 'C', 'D', 'E'];
const CATEGORIES = [
  'MEDIA',
  'OFFICIAL',
  'INSTITUTION',
  'COMPANY',
  'ACADEMIC',
  'BLOG',
  'AGGREGATOR',
  'OTHER',
];

export class UpsertSourceDto {
  @IsString()
  domain: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsIn(CATEGORIES)
  category?: string;

  @IsIn(GRADES)
  reliability_grade: string;

  @IsOptional()
  @IsString()
  authority?: string;

  @IsOptional()
  @IsString()
  expertise?: string;

  @IsString()
  @MinLength(20)
  justification: string;

  @IsOptional()
  @IsBoolean()
  is_official?: boolean;
}

export class OverrideSourceDto {
  @IsOptional()
  @IsIn(GRADES)
  reliability_grade?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  reliability_score?: number;

  @IsString()
  @MinLength(20)
  justification: string;
}
