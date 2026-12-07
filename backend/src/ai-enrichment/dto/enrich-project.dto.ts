import { IsOptional, IsUUID } from 'class-validator';

export class EnrichProjectDto {
  @IsOptional()
  @IsUUID()
  hypothesis_id?: string;
}
