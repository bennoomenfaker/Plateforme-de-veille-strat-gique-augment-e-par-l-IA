/**
 * Calcul des scores bornés (plan P3.3 §7).
 *
 * Le score est **descriptif** : il sert au classement et au diagnostic, jamais
 * à décider `KEEP`/`EXCLUDE` (D7). Une dimension non configurée est
 * neutralisée : son poids est retiré puis les poids restants sont renormalisés.
 */
import {
  EffectiveCompetitor,
  EffectiveKeyword,
  EffectiveQualificationConfig,
  GeoDecisionName,
} from './qualification.types';

export function round3(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Number(value.toFixed(3));
  if (rounded < 0) return 0;
  if (rounded > 1) return 1;
  return rounded;
}

export interface ScoresInput {
  config: EffectiveQualificationConfig;
  matchedKeywords: EffectiveKeyword[];
  documentLanguage: string;
  geoDecision: GeoDecisionName;
  matchedCompetitors: EffectiveCompetitor[];
}

export interface ScoresResult {
  keywordScore: number;
  geoScore: number;
  competitorScore: number;
  relevanceScore: number;
  dimensionsConfigured: { keywords: boolean; geo: boolean; competitors: boolean };
  weightsUsed: { keyword: number; geo: number; competitor: number };
  activeWeight: number;
}

export function computeScores(input: ScoresInput): ScoresResult {
  const { config, matchedKeywords, documentLanguage, geoDecision, matchedCompetitors } = input;

  const keywordDimensionKeywords = config.keywords.filter(
    (keyword) => keyword.group === 'REQUIRED' || keyword.group === 'CONTEXT',
  );
  const keywordsConfigured = keywordDimensionKeywords.length > 0;

  const denominatorKeywords = keywordDimensionKeywords.filter(
    (keyword) =>
      keyword.language === 'und' || keyword.language === documentLanguage,
  );
  const compatibleIds = new Set(denominatorKeywords.map((keyword) => keyword.id));
  const numerator = matchedKeywords
    .filter(
      (keyword) =>
        compatibleIds.has(keyword.id) &&
        (keyword.group === 'REQUIRED' || keyword.group === 'CONTEXT'),
    )
    .reduce((sum, keyword) => sum + Math.max(0, keyword.weight), 0);
  const denominator = denominatorKeywords.reduce(
    (sum, keyword) => sum + Math.max(0, keyword.weight),
    0,
  );
  const keywordScore = denominator > 0 ? round3(Math.min(1, numerator / denominator)) : 0;

  const geoConfigured = config.perimeters.some((perimeter) => perimeter.type === 'GEOGRAPHIC');
  const geoScore =
    geoDecision === 'DIRECT' ? 1 : geoDecision === 'INDIRECT' ? 0.6 : 0;

  const competitorsConfigured = config.competitors.length > 0;
  const competitorScore = competitorsConfigured
    ? round3(Math.min(1, matchedCompetitors.length / config.competitors.length))
    : 0;

  const activeWeight =
    (keywordsConfigured ? config.weights.keyword : 0) +
    (geoConfigured ? config.weights.geo : 0) +
    (competitorsConfigured ? config.weights.competitor : 0);

  const weightsUsed = {
    keyword: activeWeight > 0 && keywordsConfigured ? config.weights.keyword / activeWeight : 0,
    geo: activeWeight > 0 && geoConfigured ? config.weights.geo / activeWeight : 0,
    competitor:
      activeWeight > 0 && competitorsConfigured
        ? config.weights.competitor / activeWeight
        : 0,
  };

  const relevanceScore =
    activeWeight > 0
      ? round3(
          weightsUsed.keyword * keywordScore +
            weightsUsed.geo * geoScore +
            weightsUsed.competitor * competitorScore,
        )
      : 0;

  return {
    keywordScore,
    geoScore: round3(geoScore),
    competitorScore,
    relevanceScore,
    dimensionsConfigured: {
      keywords: keywordsConfigured,
      geo: geoConfigured,
      competitors: competitorsConfigured,
    },
    weightsUsed,
    activeWeight,
  };
}
