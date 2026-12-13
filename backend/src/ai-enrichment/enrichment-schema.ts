/**
 * Validation stricte de la sortie du LLM d'enrichissement.
 *
 * Objectif : ne jamais stocker une analyse partielle ou mal typée en la
 * « réparant » silencieusement. Toute violation de schéma lève une
 * `EnrichmentValidationError` explicite (chemins + raisons), que l'appelant
 * journalise dans `EnrichmentAttempt.error` sans écrire de données métier.
 */
import {
  isPlainObject,
  requireEnum,
  requireScore,
  requireString,
  requireStringArray,
} from './validation-helpers';

export const SENTIMENT_VALUES = ['POSITIF', 'NEGATIF', 'NEUTRE'] as const;
export type Sentiment = (typeof SENTIMENT_VALUES)[number];

export const HYPOTHESIS_IMPACT_VALUES = [
  'OPEN',
  'PARTIALLY_SUPPORTED',
  'SUPPORTED',
  'CONTRADICTED',
  'NEEDS_MORE_RESEARCH',
] as const;
export type HypothesisImpact = (typeof HYPOTHESIS_IMPACT_VALUES)[number];

export const POLARITY_VALUES = ['SUPPORT', 'CONTRADICT', 'NEUTRAL'] as const;
export type EvidencePolarity = (typeof POLARITY_VALUES)[number];

export interface EnrichmentEvidence {
  claim: string;
  quote: string;
  polarity: EvidencePolarity;
}

export interface EnrichmentOutput {
  answer: string;
  summary: string;
  entities: string[];
  topics: string[];
  sentiment: Sentiment;
  relevance_score: number;
  hypothesis_impact: HypothesisImpact;
  confidence_score: number;
  evidence: EnrichmentEvidence[];
}

/** Sortie persistable du pipeline à deux étages : confiance facultative. */
export interface PersistableEnrichmentOutput
  extends Omit<EnrichmentOutput, 'confidence_score'> {
  confidence_score: number | null;
}

export class EnrichmentValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(
      `Sortie LLM invalide (${issues.length} problème(s)) : ${issues
        .slice(0, 10)
        .join(' ; ')}${issues.length > 10 ? ' ; …' : ''}`,
    );
    this.name = 'EnrichmentValidationError';
    this.issues = issues;
  }
}

function requireEvidence(
  root: Record<string, unknown>,
  key: string,
  issues: string[],
): EnrichmentEvidence[] | undefined {
  const value = root[key];
  if (!Array.isArray(value)) {
    issues.push(`${key}: tableau requis`);
    return undefined;
  }

  const out: EnrichmentEvidence[] = [];
  value.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      issues.push(`${key}[${index}]: objet requis`);
      return;
    }
    // Les helpers écrivent leurs messages dans `localIssues`, puis on les
    // préfixe du chemin de l'élément pour un diagnostic précis.
    const localIssues: string[] = [];
    const claimValue = requireString(entry, 'claim', localIssues);
    const quoteValue = requireString(entry, 'quote', localIssues);
    const polarityValue = requireEnum(
      entry,
      'polarity',
      POLARITY_VALUES,
      localIssues,
    );
    localIssues.forEach((issue) => issues.push(`${key}[${index}].${issue}`));
    if (claimValue && quoteValue && polarityValue) {
      out.push({
        claim: claimValue,
        quote: quoteValue,
        polarity: polarityValue,
      });
    }
  });
  return out;
}

/**
 * Valide et normalise la sortie LLM. Lève `EnrichmentValidationError` si le
 * moindre champ obligatoire manque, a un mauvais type, une valeur non autorisée
 * ou une valeur numérique hors plage.
 */
export function validateEnrichmentOutput(input: unknown): EnrichmentOutput {
  if (!isPlainObject(input)) {
    throw new EnrichmentValidationError(['racine: objet JSON requis']);
  }

  const issues: string[] = [];
  const answer = requireString(input, 'answer', issues);
  const summary = requireString(input, 'summary', issues);
  const entities = requireStringArray(input, 'entities', issues);
  const topics = requireStringArray(input, 'topics', issues);
  const sentiment = requireEnum(input, 'sentiment', SENTIMENT_VALUES, issues);
  const relevance_score = requireScore(input, 'relevance_score', issues);
  const hypothesis_impact = requireEnum(
    input,
    'hypothesis_impact',
    HYPOTHESIS_IMPACT_VALUES,
    issues,
  );
  const confidence_score = requireScore(input, 'confidence_score', issues);
  const evidence = requireEvidence(input, 'evidence', issues);

  if (issues.length > 0) {
    throw new EnrichmentValidationError(issues);
  }

  return {
    answer: answer as string,
    summary: summary as string,
    entities: entities as string[],
    topics: topics as string[],
    sentiment: sentiment as Sentiment,
    relevance_score: relevance_score as number,
    hypothesis_impact: hypothesis_impact as HypothesisImpact,
    confidence_score: confidence_score as number,
    evidence: evidence as EnrichmentEvidence[],
  };
}
