import { Allow } from 'class-validator';

/**
 * Patch des paramètres de qualification (hors mots-clés / concurrents).
 *
 * La validation métier (types, bornes, cohérence, messages explicites) est
 * faite dans `ProjectConfigurationService`. Ici, `@Allow()` autorise seulement
 * les clés connues avec `forbidNonWhitelisted` : toute clé inconnue est rejetée.
 */
export class UpdateQualificationSettingsDto {
  @Allow()
  autoExclude?: unknown;

  @Allow()
  gateCollection?: unknown;

  @Allow()
  keepPolicy?: unknown;

  @Allow()
  strongSignalCompetitor?: unknown;

  @Allow()
  allowIndirectGeoKeep?: unknown;

  @Allow()
  accentInsensitive?: unknown;

  @Allow()
  weights?: unknown;

  @Allow()
  thresholds?: unknown;

  @Allow()
  geoReferenceTerms?: unknown;
}
