/**
 * Schémas et validation des deux sorties LLM de T-5.9.
 *
 * Étage 1 — `FactualExtractionOutput` : faits, citations, pertinence, limites.
 * Étage 2 — `StrategicAnalysisOutput` : analyse, opportunités, menaces, risques,
 * avantages, recommandations, chacune reliée à des faits VÉRIFIÉS.
 *
 * Les validateurs font des contrôles croisés (identifiants du contexte, faits
 * cités, citations en contradiction avec `noEvidence`) et ne réparent jamais
 * silencieusement une valeur : toute violation produit un message de chemin.
 */
import {
  EnrichmentValidationError,
  EvidencePolarity,
  HYPOTHESIS_IMPACT_VALUES,
  HypothesisImpact,
  POLARITY_VALUES,
  PersistableEnrichmentOutput,
  SENTIMENT_VALUES,
  Sentiment,
} from './enrichment-schema';
import { ProjectContextIdSets } from './project-context.types';
import {
  isPlainObject,
  optionalString,
  requireArray,
  requireBoolean,
  requireEnum,
  requireObject,
  requireScore,
  requireString,
  requireStringArray,
} from './validation-helpers';

export interface FactualFact {
  id: string;
  statement: string;
  description: string | null;
  dateOrPeriod: string | null;
  actor: string | null;
  figures: string[];
  subjectMatter: string | null;
}

export interface FactualCitation {
  factId: string;
  quote: string;
  justification: string;
  hypothesisId: string | null;
  questionId: string | null;
  polarity: EvidencePolarity | null;
}

export interface FactualRelevance {
  project: string | null;
  objectiveIds: string[];
  axisIds: string[];
  hypothesisIds: string[];
  questionIds: string[];
}

export interface FactualLimits {
  missing: string[];
  ambiguities: string[];
  unverifiable: string[];
  noEvidence: boolean;
}

export interface FactualExtractionOutput {
  document: {
    subject: string;
    summary: string;
    themes: string[];
    actors: string[];
    organizations: string[];
  };
  facts: FactualFact[];
  citations: FactualCitation[];
  relevance: FactualRelevance;
  limits: FactualLimits;
}

export interface StrategicItem {
  statement: string;
  rationale: string;
  factIds: string[];
  hypothesisIds: string[];
  /** Lot 6 : tags méthodes optionnels (PESTEL/Porter/SWOT/…), validés
   *  contre le référentiel backend. Absent = aucune classification. */
  methodTags?: string[];
}

export interface StrategicAnalysisOutput {
  analysis: {
    summary: string;
    meaning: string;
    trend: string | null;
    consequences: string[];
    objectiveIds: string[];
    hypothesisIds: string[];
    questionIds: string[];
  };
  opportunities: StrategicItem[];
  threats: StrategicItem[];
  risks: StrategicItem[];
  advantages: StrategicItem[];
  recommendations: StrategicItem[];
  sentiment: Sentiment;
  relevance_score: number;
  hypothesis_impact: HypothesisImpact;
  confidence_score: number | null;
  evidence_sufficient: boolean;
}

const MAX_FACTS = 50;
const MAX_CITATIONS = 40;
const MAX_ITEMS = 20;
const MAX_ID_LENGTH = 200;
const MAX_QUOTE_LENGTH = 600;

function checkIds(
  values: string[] | undefined,
  allowed: Set<string> | undefined,
  label: string,
  issues: string[],
): string[] {
  if (!values) return [];
  if (!allowed) return values;
  values.forEach((value, index) => {
    if (!allowed.has(value)) {
      issues.push(`${label}[${index}]: identifiant inconnu du contexte "${value}"`);
    }
  });
  return values;
}

function parseStringList(
  root: Record<string, unknown>,
  key: string,
  issues: string[],
  path: string,
  allowed?: Set<string>,
): string[] {
  const values = requireStringArray(root, key, issues, path);
  return checkIds(values, allowed, `${path}${key}`, issues);
}

function parseFactArray(
  root: Record<string, unknown>,
  issues: string[],
): FactualFact[] {
  const raw = requireArray(root, 'facts', issues);
  if (!raw) return [];
  if (raw.length > MAX_FACTS) {
    issues.push(`facts: ${raw.length} faits (maximum ${MAX_FACTS})`);
  }
  const facts: FactualFact[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      issues.push(`facts[${index}]: objet requis`);
      return;
    }
    const id = requireString(entry, 'id', issues, `facts[${index}].`);
    if (id) {
      if (id.length > MAX_ID_LENGTH) {
        issues.push(`facts[${index}].id: identifiant trop long`);
      }
      if (seen.has(id)) {
        issues.push(`facts[${index}].id: identifiant dupliqué "${id}"`);
      }
      seen.add(id);
    }
    const statement = requireString(entry, 'statement', issues, `facts[${index}].`);
    const description = optionalString(
      entry,
      'description',
      issues,
      `facts[${index}].`,
    );
    const dateOrPeriod = optionalString(
      entry,
      'dateOrPeriod',
      issues,
      `facts[${index}].`,
    );
    const actor = optionalString(entry, 'actor', issues, `facts[${index}].`);
    const subjectMatter = optionalString(
      entry,
      'subjectMatter',
      issues,
      `facts[${index}].`,
    );
    const figures = requireStringArray(entry, 'figures', issues, `facts[${index}].`);
    if (id && statement) {
      facts.push({
        id,
        statement,
        description: description ?? null,
        dateOrPeriod: dateOrPeriod ?? null,
        actor: actor ?? null,
        figures: figures ?? [],
        subjectMatter: subjectMatter ?? null,
      });
    }
  });
  return facts;
}

function parseCitations(
  root: Record<string, unknown>,
  facts: FactualFact[],
  issues: string[],
  allowed?: ProjectContextIdSets,
): FactualCitation[] {
  const raw = requireArray(root, 'citations', issues);
  if (!raw) return [];
  if (raw.length > MAX_CITATIONS) {
    issues.push(`citations: ${raw.length} citations (maximum ${MAX_CITATIONS})`);
  }
  const factIds = new Set(facts.map((fact) => fact.id));
  const citations: FactualCitation[] = [];
  raw.forEach((entry, index) => {
    const path = `citations[${index}].`;
    if (!isPlainObject(entry)) {
      issues.push(`citations[${index}]: objet requis`);
      return;
    }
    const factId = requireString(entry, 'factId', issues, path);
    if (factId && !factIds.has(factId)) {
      issues.push(`${path}factId: fait inconnu "${factId}"`);
    }
    const quote = requireString(entry, 'quote', issues, path);
    if (quote && quote.length > MAX_QUOTE_LENGTH) {
      issues.push(`${path}quote: citation trop longue (maximum ${MAX_QUOTE_LENGTH})`);
    }
    const justification = requireString(entry, 'justification', issues, path);
    const hypothesisId = optionalString(entry, 'hypothesisId', issues, path);
    if (
      hypothesisId &&
      allowed &&
      !allowed.hypothesisIds.has(hypothesisId)
    ) {
      issues.push(`${path}hypothesisId: hypothèse inconnue du contexte "${hypothesisId}"`);
    }
    const questionId = optionalString(entry, 'questionId', issues, path);
    if (questionId && allowed && !allowed.questionIds.has(questionId)) {
      issues.push(`${path}questionId: question inconnue du contexte "${questionId}"`);
    }
    const polarityRaw = entry.polarity;
    let polarity: EvidencePolarity | null = null;
    if (polarityRaw !== undefined && polarityRaw !== null) {
      if (typeof polarityRaw !== 'string') {
        issues.push(`${path}polarity: valeur parmi ${POLARITY_VALUES.join(', ')} ou null requis`);
      } else {
        const normalized = polarityRaw.trim().toUpperCase();
        if (!POLARITY_VALUES.includes(normalized as EvidencePolarity)) {
          issues.push(`${path}polarity: valeur "${polarityRaw}" invalide`);
        } else {
          polarity = normalized as EvidencePolarity;
        }
      }
    }
    if (factId && quote && justification) {
      citations.push({
        factId,
        quote,
        justification,
        hypothesisId: hypothesisId ?? null,
        questionId: questionId ?? null,
        polarity,
      });
    }
  });
  return citations;
}

/**
 * Valide l'étage 1. `ids` restreint les identifiants à ceux du ProjectContext :
 * une hypothèse, un axe, un objectif ou une question inventés sont rejetés.
 */
export function validateFactualExtractionOutput(
  input: unknown,
  ids?: ProjectContextIdSets,
): FactualExtractionOutput {
  if (!isPlainObject(input)) {
    throw new EnrichmentValidationError(['racine: objet JSON requis']);
  }
  const issues: string[] = [];

  const document = requireObject(input, 'document', issues);
  const subject = document
    ? requireString(document, 'subject', issues, 'document.')
    : undefined;
  const summary = document
    ? requireString(document, 'summary', issues, 'document.')
    : undefined;
  const themes = document
    ? requireStringArray(document, 'themes', issues, 'document.')
    : undefined;
  const actors = document
    ? requireStringArray(document, 'actors', issues, 'document.')
    : undefined;
  const organizations = document
    ? requireStringArray(document, 'organizations', issues, 'document.')
    : undefined;

  const facts = parseFactArray(input, issues);
  const citations = parseCitations(input, facts, issues, ids);

  const relevance = requireObject(input, 'relevance', issues);
  const relevanceProject = relevance
    ? optionalString(relevance, 'project', issues, 'relevance.')
    : null;
  const objectiveIds = relevance
    ? parseStringList(relevance, 'objectiveIds', issues, 'relevance.', ids?.objectiveIds)
    : [];
  const axisIds = relevance
    ? parseStringList(relevance, 'axisIds', issues, 'relevance.', ids?.axisIds)
    : [];
  const hypothesisIds = relevance
    ? parseStringList(relevance, 'hypothesisIds', issues, 'relevance.', ids?.hypothesisIds)
    : [];
  const questionIds = relevance
    ? parseStringList(relevance, 'questionIds', issues, 'relevance.', ids?.questionIds)
    : [];

  const limits = requireObject(input, 'limits', issues);
  const missing = limits
    ? requireStringArray(limits, 'missing', issues, 'limits.')
    : [];
  const ambiguities = limits
    ? requireStringArray(limits, 'ambiguities', issues, 'limits.')
    : [];
  const unverifiable = limits
    ? requireStringArray(limits, 'unverifiable', issues, 'limits.')
    : [];
  const noEvidence = limits
    ? requireBoolean(limits, 'noEvidence', issues, 'limits.')
    : undefined;

  if (noEvidence === true && citations.length > 0) {
    issues.push(
      'limits.noEvidence: true est incompatible avec des citations non vides',
    );
  }

  if (issues.length > 0) {
    throw new EnrichmentValidationError(issues);
  }

  return {
    document: {
      subject: subject as string,
      summary: summary as string,
      themes: themes as string[],
      actors: actors as string[],
      organizations: organizations as string[],
    },
    facts,
    citations,
    relevance: {
      project: relevanceProject ?? null,
      objectiveIds,
      axisIds,
      hypothesisIds,
      questionIds,
    },
    limits: {
      missing: missing ?? [],
      ambiguities: ambiguities ?? [],
      unverifiable: unverifiable ?? [],
      noEvidence: noEvidence as boolean,
    },
  };
}

function parseStrategicItems(
  root: Record<string, unknown>,
  key: string,
  issues: string[],
  verifiedFactIds: Set<string>,
  allowed?: ProjectContextIdSets,
): StrategicItem[] {
  const raw = requireArray(root, key, issues);
  if (!raw) return [];
  if (raw.length > MAX_ITEMS) {
    issues.push(`${key}: ${raw.length} éléments (maximum ${MAX_ITEMS})`);
  }
  const items: StrategicItem[] = [];
  raw.forEach((entry, index) => {
    const path = `${key}[${index}].`;
    if (!isPlainObject(entry)) {
      issues.push(`${key}[${index}]: objet requis`);
      return;
    }
    const statement = requireString(entry, 'statement', issues, path);
    const rationale = requireString(entry, 'rationale', issues, path);
    const factIds = requireStringArray(entry, 'factIds', issues, path);
    if (factIds && factIds.length === 0) {
      issues.push(`${path}factIds: au moins un fait vérifié requis`);
    }
    factIds?.forEach((factId, factIndex) => {
      if (!verifiedFactIds.has(factId)) {
        issues.push(
          `${path}factIds[${factIndex}]: fait sans citation vérifiée "${factId}"`,
        );
      }
    });
    const hypothesisIds = parseStringList(
      entry,
      'hypothesisIds',
      issues,
      path,
      allowed?.hypothesisIds,
    );
    // Lot 6 : tags méthodes optionnels. Tolérant (absent = []) pour
    // rétro-compatibilité ; la validation stricte contre le référentiel
    // est faite par sanitizeMethodTags au moment de la persistance.
    const rawTags = entry.methodTags;
    const methodTags: string[] = Array.isArray(rawTags)
      ? rawTags.filter((t): t is string => typeof t === 'string').slice(0, 10)
      : [];
    if (statement && rationale && factIds) {
      items.push({ statement, rationale, factIds, hypothesisIds, methodTags });
    }
  });
  return items;
}

/**
 * Valide l'étage 2. `verifiedFactIds` contient uniquement les faits dont au
 * moins une citation a été retrouvée dans le document : toute conclusion qui
 * s'appuie sur un autre fait est rejetée.
 */
export function validateStrategicAnalysisOutput(
  input: unknown,
  params: { verifiedFactIds: Set<string>; ids?: ProjectContextIdSets },
): StrategicAnalysisOutput {
  if (!isPlainObject(input)) {
    throw new EnrichmentValidationError(['racine: objet JSON requis']);
  }
  const issues: string[] = [];
  const { verifiedFactIds, ids } = params;

  const analysis = requireObject(input, 'analysis', issues);
  const analysisSummary = analysis
    ? requireString(analysis, 'summary', issues, 'analysis.')
    : undefined;
  const meaning = analysis
    ? requireString(analysis, 'meaning', issues, 'analysis.')
    : undefined;
  const trend = analysis
    ? optionalString(analysis, 'trend', issues, 'analysis.')
    : null;
  const consequences = analysis
    ? requireStringArray(analysis, 'consequences', issues, 'analysis.')
    : [];
  const objectiveIds = analysis
    ? parseStringList(analysis, 'objectiveIds', issues, 'analysis.', ids?.objectiveIds)
    : [];
  const hypothesisIds = analysis
    ? parseStringList(analysis, 'hypothesisIds', issues, 'analysis.', ids?.hypothesisIds)
    : [];
  const questionIds = analysis
    ? parseStringList(analysis, 'questionIds', issues, 'analysis.', ids?.questionIds)
    : [];

  const opportunities = parseStrategicItems(
    input,
    'opportunities',
    issues,
    verifiedFactIds,
    ids,
  );
  const threats = parseStrategicItems(
    input,
    'threats',
    issues,
    verifiedFactIds,
    ids,
  );
  const risks = parseStrategicItems(
    input,
    'risks',
    issues,
    verifiedFactIds,
    ids,
  );
  const advantages = parseStrategicItems(
    input,
    'advantages',
    issues,
    verifiedFactIds,
    ids,
  );
  const recommendations = parseStrategicItems(
    input,
    'recommendations',
    issues,
    verifiedFactIds,
    ids,
  );

  const sentiment = requireEnum(input, 'sentiment', SENTIMENT_VALUES, issues);
  const relevanceScore = requireScore(input, 'relevance_score', issues);
  const hypothesisImpact = requireEnum(
    input,
    'hypothesis_impact',
    HYPOTHESIS_IMPACT_VALUES,
    issues,
  );
  const evidenceSufficient = requireBoolean(input, 'evidence_sufficient', issues);

  let confidenceScore: number | null = null;
  const rawConfidence = input.confidence_score;
  if (rawConfidence !== undefined && rawConfidence !== null) {
    confidenceScore = requireScore(input, 'confidence_score', issues) ?? null;
  }

  if (evidenceSufficient === false) {
    const nonEmpty = (
      [
        ['opportunities', opportunities],
        ['threats', threats],
        ['risks', risks],
        ['advantages', advantages],
        ['recommendations', recommendations],
      ] as const
    ).filter(([, items]) => items.length > 0);
    if (nonEmpty.length > 0) {
      issues.push(
        `evidence_sufficient: false est incompatible avec des conclusions non vides (${nonEmpty
          .map(([key]) => key)
          .join(', ')})`,
      );
    }
  }

  if (evidenceSufficient === true && verifiedFactIds.size === 0) {
    issues.push('evidence_sufficient: true sans aucun fait vérifié');
  }

  if (issues.length > 0) {
    throw new EnrichmentValidationError(issues);
  }

  return {
    analysis: {
      summary: analysisSummary as string,
      meaning: meaning as string,
      trend: trend ?? null,
      consequences: consequences ?? [],
      objectiveIds,
      hypothesisIds,
      questionIds,
    },
    opportunities,
    threats,
    risks,
    advantages,
    recommendations,
    sentiment: sentiment as Sentiment,
    relevance_score: relevanceScore as number,
    hypothesis_impact: hypothesisImpact as HypothesisImpact,
    confidence_score: confidenceScore,
    evidence_sufficient: evidenceSufficient as boolean,
  };
}

/**
 * Convertit les deux étages validés vers le contrat persisté existant
 * (`EnrichedItem` / `Evidence`). Les preuves proviennent UNIQUEMENT des
 * citations vérifiées ; `confidence_score` reste null si le LLM n'en fournit
 * pas explicitement, sans valeur artificielle.
 */
export function toPersistableEnrichment(
  factual: FactualExtractionOutput,
  strategic: StrategicAnalysisOutput,
  verifiedCitations: Array<{ factId: string; quote: string; polarity: EvidencePolarity | null }>,
): PersistableEnrichmentOutput {
  const factsById = new Map(factual.facts.map((fact) => [fact.id, fact]));
  const entities = Array.from(
    new Set([...factual.document.actors, ...factual.document.organizations]),
  );
  return {
    answer: strategic.analysis.summary,
    summary: factual.document.summary,
    entities: entities.slice(0, 30),
    topics: factual.document.themes.slice(0, 20),
    sentiment: strategic.sentiment,
    relevance_score: strategic.relevance_score,
    hypothesis_impact: strategic.hypothesis_impact,
    confidence_score: strategic.confidence_score,
    evidence: verifiedCitations.map((citation) => ({
      claim: factsById.get(citation.factId)?.statement ?? citation.factId,
      quote: citation.quote,
      polarity: citation.polarity ?? 'NEUTRAL',
    })),
  };
}
