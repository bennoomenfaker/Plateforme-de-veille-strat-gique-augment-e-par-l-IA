import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Le refresh token peut venir du corps (compatibilité / outils) ou du cookie
 * `HttpOnly` `va_rt`. Aucun des deux n'est obligatoire au niveau du DTO :
 * l'absence totale est refusée par le contrôleur.
 */
export class RefreshTokenDto {
  @IsOptional()
  @IsString()
  @MaxLength(256)
  refresh_token?: string;
}
