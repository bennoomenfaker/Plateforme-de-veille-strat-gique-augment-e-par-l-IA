import { Allow } from 'class-validator';

/**
 * Patch de la configuration QCV. La validation métier complète (bornes,
 * cohérence des seuils, messages explicites) est dans
 * `validateQcvConfigPatch`. Toute clé inconnue est rejetée par le pipe global.
 */
export class UpdateQcvSettingsDto {
  @Allow()
  minIndependent?: unknown;

  @Allow()
  allowSingleOfficial?: unknown;

  @Allow()
  officialMinGrade?: unknown;

  @Allow()
  minRelevance?: unknown;

  @Allow()
  minExploitable?: unknown;

  @Allow()
  thresholds?: unknown;
}
