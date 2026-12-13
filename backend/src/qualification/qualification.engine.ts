/**
 * Moteur de qualification PUR (aucune I/O, aucun Prisma).
 *
 * Entrée : document normalisé + configuration effective.
 * Sortie : décision conservatrice, scores, preuves et raisons.
 *
 * Règle structurante : un mot-clé `CONTEXT` ne produit jamais `KEEP` à lui seul.
 */
import { normalizeForComparison, normalizeForMatch } from '../common/text-normalize';
import { matchCompetitors } from './competitor-matcher';
import { computeDocumentFingerprint } from './document-fingerprint';
import { matchGeography } from './geo-matcher';
import { matchKeywords, TextField } from './keyword-matcher';
import {
  QualificationDecisionName,
  QualificationInput,
  QualificationMatches,
  QualificationReason,
  QualificationResult,
  ReasonCode,
  ReasonSeverity,
} from './qualification.types';
import { computeScores } from './scoring';

const REASON_PRIORITY: ReasonCode[] = [
  'REQUIRED_SATISFIED',
  'REQUIRED_MISSING',
  'NO_REQUIRED_CONFIGURED',
  'CONTEXT_ONLY',
  'EXCLUDED_PRESENT',
  'CONFLICT_REQUIRED_EXCLUDED',
  'EXCLUDE_DISABLED',
  'NEAR_DUPLICATE_SUSPECTED',
  'GEO_DIRECT',
  'GEO_UNKNOWN',
  'GEO_OUT_OF_SCOPE',
  'GEO_NOT_CONFIGURED',
  'GEO_DIRECT_OVERRIDES_EXCLUDE',
  'COMPETITOR_MATCH',
  'COMPETITORS_NOT_CONFIGURED',
  'PERIMETERS_NOT_CONFIGURED',
  'KEYWORDS_NOT_CONFIGURED',
  'NO_QUALIFICATION_CONFIGURATION',
  'LANGUAGE_MISMATCH',
  'LOW_RELEVANCE',
  'NO_SIGNAL',
];

const MESSAGES: Record<ReasonCode, string> = {
  REQUIRED_SATISFIED: 'Au moins un mot-clé obligatoire (REQUIRED) est présent dans le document.',
  REQUIRED_MISSING: 'Aucun mot-clé obligatoire (REQUIRED) n’a été trouvé dans le document.',
  NO_REQUIRED_CONFIGURED:
    'Aucun mot-clé obligatoire (REQUIRED) n’est configuré pour ce projet : les documents sont analysés et conservés, mais restent en revue tant qu’aucun REQUIRED n’est défini.',
  CONTEXT_ONLY:
    'Seuls des mots-clés de contexte (CONTEXT) ont été trouvés : cela ne suffit pas à retenir le document.',
  EXCLUDED_PRESENT: 'Au moins un mot-clé d’exclusion (EXCLUDED) est présent dans le document.',
  CONFLICT_REQUIRED_EXCLUDED:
    'Le document contient à la fois un signal fort (REQUIRED) et un mot-clé d’exclusion (EXCLUDED) : conflit à arbitrer manuellement.',
  EXCLUDE_DISABLED:
    'Le document aurait pu être exclu, mais l’exclusion automatique est désactivée pour ce projet.',
  NEAR_DUPLICATE_SUSPECTED:
    'Un quasi-doublon a été détecté : la décision est plafonnée à REVIEW, sans suppression automatique.',
  GEO_DIRECT: 'Le document mentionne un périmètre géographique configuré (correspondance directe).',
  GEO_UNKNOWN: 'Aucun périmètre géographique configuré n’est mentionné dans le document.',
  GEO_OUT_OF_SCOPE:
    'Le document mentionne un pays qui ne fait pas partie des périmètres géographiques configurés.',
  GEO_NOT_CONFIGURED:
    'Aucun périmètre géographique actif n’est configuré pour ce projet : la dimension géographique est neutralisée.',
  GEO_DIRECT_OVERRIDES_EXCLUDE:
    'Le document relève d’un périmètre géographique direct : l’exclusion automatique est refusée.',
  COMPETITOR_MATCH: 'Au moins un concurrent configuré est mentionné dans le document.',
  COMPETITORS_NOT_CONFIGURED:
    'Aucun concurrent actif n’est configuré pour ce projet : la dimension concurrentielle est neutralisée.',
  PERIMETERS_NOT_CONFIGURED:
    'Aucun périmètre géographique actif n’est configuré : la dimension géographique est neutralisée et les poids sont renormalisés.',
  KEYWORDS_NOT_CONFIGURED:
    'Aucun mot-clé actif n’est configuré pour ce projet : la dimension mots-clés est neutralisée.',
  NO_QUALIFICATION_CONFIGURATION:
    'Aucune dimension de qualification n’est configurée (ni mot-clé, ni périmètre géographique, ni concurrent) : le document reste en revue.',
  LANGUAGE_MISMATCH:
    'Certains mots-clés ne sont pas dans la langue du document et n’ont donc pas été comptés (aucune exclusion).',
  LOW_RELEVANCE:
    'Le score de pertinence est sous le seuil de diagnostic : information de classement uniquement, sans effet sur la décision.',
  NO_SIGNAL: 'Aucun mot-clé ni concurrent n’a été trouvé dans le document.',
};

const SEVERITIES: Record<ReasonCode, ReasonSeverity> = {
  REQUIRED_SATISFIED: 'DECISION',
  REQUIRED_MISSING: 'DECISION',
  NO_REQUIRED_CONFIGURED: 'CONFIG',
  CONTEXT_ONLY: 'DECISION',
  EXCLUDED_PRESENT: 'DECISION',
  CONFLICT_REQUIRED_EXCLUDED: 'DECISION',
  EXCLUDE_DISABLED: 'INFO',
  NEAR_DUPLICATE_SUSPECTED: 'DECISION',
  GEO_DIRECT: 'DECISION',
  GEO_UNKNOWN: 'DECISION',
  GEO_OUT_OF_SCOPE: 'DECISION',
  GEO_NOT_CONFIGURED: 'CONFIG',
  GEO_DIRECT_OVERRIDES_EXCLUDE: 'INFO',
  COMPETITOR_MATCH: 'INFO',
  COMPETITORS_NOT_CONFIGURED: 'INFO',
  PERIMETERS_NOT_CONFIGURED: 'INFO',
  KEYWORDS_NOT_CONFIGURED: 'CONFIG',
  NO_QUALIFICATION_CONFIGURATION: 'CONFIG',
  LANGUAGE_MISMATCH: 'INFO',
  LOW_RELEVANCE: 'INFO',
  NO_SIGNAL: 'DECISION',
};

function reason(
  code: ReasonCode,
  evidence?: Record<string, unknown>,
): QualificationReason {
  return {
    code,
    severity: SEVERITIES[code],
    message: MESSAGES[code],
    ...(evidence ? { evidence } : {}),
  };
}

function sortReasons(reasons: QualificationReason[]): QualificationReason[] {
  const rank = new Map<ReasonCode, number>();
  REASON_PRIORITY.forEach((code, index) => rank.set(code, index));
  const seen = new Set<ReasonCode>();
  return reasons
    .filter((item) => {
      if (seen.has(item.code)) return false;
      seen.add(item.code);
      return true;
    })
    .sort((a, b) => (rank.get(a.code) ?? 999) - (rank.get(b.code) ?? 999));
}

export function qualifyDocument(input: QualificationInput): QualificationResult {
  const { config, document, nearDuplicate } = input;
  const accentInsensitive = config.accentInsensitive;
  const documentLanguage = normalizeForMatch(document.language) || 'und';

  const rawTitle = document.title ?? '';
  const rawContent = document.contentClean || document.contentExcerpt || '';

  const fields: TextField[] = [
    { field: 'title', text: normalizeForComparison(rawTitle, accentInsensitive) },
    { field: 'content', text: normalizeForComparison(rawContent, accentInsensitive) },
  ];

  const keywordResult = matchKeywords(
    config.keywords,
    fields,
    documentLanguage,
    accentInsensitive,
  );
  const geoResult = matchGeography(
    config.perimeters,
    fields,
    accentInsensitive,
    config.geoReferenceTerms,
  );
  const competitorResult = matchCompetitors(
    config.competitors,
    fields,
    [document.articleUrl, document.sourceUrl],
    accentInsensitive,
  );

  const scores = computeScores({
    config,
    matchedKeywords: keywordResult.matchedKeywords,
    documentLanguage,
    geoDecision: geoResult.geoDecision,
    matchedCompetitors: competitorResult.matchedCompetitors,
  });

  const foundRequired = keywordResult.foundRequired;
  const foundContext = keywordResult.foundContext;
  const foundExcluded = keywordResult.foundExcluded;
  const foundCompetitors = competitorResult.foundCompetitors;

  const excludedPresent = foundExcluded.length > 0;
  const requiredSatisfied = foundRequired.length > 0;
  const requiredConfigured = config.keywords.some((keyword) => keyword.group === 'REQUIRED');
  const keywordsConfigured = config.keywords.length > 0;
  const geoConfigured = scores.dimensionsConfigured.geo;
  const competitorsConfigured = scores.dimensionsConfigured.competitors;

  const strongSignal =
    requiredSatisfied ||
    (config.strongSignalCompetitor && foundCompetitors.length > 0);

  // « EXCLUDE aurait été décidé si auto_exclude était vrai ».
  const wouldExclude =
    excludedPresent && !requiredSatisfied && geoResult.geoDecision !== 'DIRECT';

  let decision: QualificationDecisionName;
  if (excludedPresent && config.autoExclude && wouldExclude && requiredConfigured) {
    decision = 'EXCLUDE';
  } else if (excludedPresent) {
    decision = 'REVIEW';
  } else if (!requiredConfigured) {
    // D1-A : sans REQUIRED configuré, aucun KEEP possible.
    decision = 'REVIEW';
  } else if (!strongSignal) {
    decision = 'REVIEW';
  } else if (geoResult.geoDecision === 'DIRECT') {
    decision = 'KEEP';
  } else if (geoResult.geoDecision === 'INDIRECT' && config.allowIndirectGeoKeep) {
    decision = 'KEEP';
  } else {
    decision = 'REVIEW';
  }

  // Arbitrage métier 2026-12-12 : un quasi-doublon SUSPECTED ne supprime
  // jamais le document, mais interdit un KEEP automatique. Un EXCLUDE (ou un
  // REVIEW déjà décidé par une autre règle) reste inchangé.
  const nearDuplicateSuspected = nearDuplicate?.status === 'SUSPECTED';
  if (nearDuplicateSuspected && decision === 'KEEP') {
    decision = 'REVIEW';
  }

  const reasons: QualificationReason[] = [];

  if (requiredSatisfied) {
    reasons.push(reason('REQUIRED_SATISFIED', { required: foundRequired }));
  } else if (requiredConfigured) {
    reasons.push(reason('REQUIRED_MISSING'));
  }

  if (!requiredConfigured) {
    reasons.push(reason('NO_REQUIRED_CONFIGURED'));
  }

  if (foundContext.length > 0 && !requiredSatisfied) {
    reasons.push(reason('CONTEXT_ONLY', { context: foundContext }));
  }

  if (excludedPresent) {
    reasons.push(reason('EXCLUDED_PRESENT', { excluded: foundExcluded }));
  }

  if (requiredSatisfied && excludedPresent) {
    reasons.push(reason('CONFLICT_REQUIRED_EXCLUDED'));
  }

  if (wouldExclude && !config.autoExclude) {
    reasons.push(reason('EXCLUDE_DISABLED'));
  }

  if (nearDuplicateSuspected) {
    reasons.push(
      reason('NEAR_DUPLICATE_SUSPECTED', {
        score: nearDuplicate?.score ?? null,
        method: nearDuplicate?.method ?? null,
        of_processed_item_id: nearDuplicate?.of_processed_item_id ?? null,
      }),
    );
  }

  if (geoResult.geoDecision === 'DIRECT') {
    reasons.push(reason('GEO_DIRECT', { perimeters: geoResult.foundPerimeters }));
  } else if (geoResult.geoDecision === 'OUT_OF_SCOPE') {
    reasons.push(
      reason('GEO_OUT_OF_SCOPE', {
        term: geoResult.outOfScopeTerm,
        configured: config.perimeters
          .filter((perimeter) => perimeter.type === 'GEOGRAPHIC')
          .map((perimeter) => perimeter.normalizedValue),
      }),
    );
  } else if (geoConfigured) {
    reasons.push(reason('GEO_UNKNOWN'));
  } else {
    reasons.push(reason('GEO_NOT_CONFIGURED'));
  }

  if (
    excludedPresent &&
    config.autoExclude &&
    geoResult.geoDecision === 'DIRECT' &&
    !requiredSatisfied
  ) {
    reasons.push(reason('GEO_DIRECT_OVERRIDES_EXCLUDE'));
  }

  if (foundCompetitors.length > 0) {
    reasons.push(reason('COMPETITOR_MATCH', { competitors: foundCompetitors }));
  }

  if (!competitorsConfigured) {
    reasons.push(reason('COMPETITORS_NOT_CONFIGURED'));
  }

  if (!geoConfigured) {
    reasons.push(reason('PERIMETERS_NOT_CONFIGURED'));
  }

  if (!keywordsConfigured) {
    reasons.push(reason('KEYWORDS_NOT_CONFIGURED'));
  }

  if (!keywordsConfigured && !geoConfigured && !competitorsConfigured) {
    reasons.push(reason('NO_QUALIFICATION_CONFIGURATION'));
  }

  if (keywordResult.incompatible.length > 0) {
    reasons.push(
      reason('LANGUAGE_MISMATCH', {
        document_language: documentLanguage,
        keywords: keywordResult.incompatible.map((keyword) => ({
          phrase: keyword.phrase,
          language: keyword.language,
        })),
      }),
    );
  }

  if (
    scores.activeWeight > 0 &&
    scores.relevanceScore < config.thresholds.diagnosticRelevance
  ) {
    reasons.push(
      reason('LOW_RELEVANCE', {
        score: scores.relevanceScore,
        threshold: config.thresholds.diagnosticRelevance,
      }),
    );
  }

  if (keywordResult.matchedKeywords.length === 0 && foundCompetitors.length === 0) {
    reasons.push(reason('NO_SIGNAL'));
  }

  const fingerprint = computeDocumentFingerprint(document);

  const matches: QualificationMatches = {
    keywords: keywordResult.proofs,
    perimeters: geoResult.proofs,
    competitors: competitorResult.proofs,
    meta: {
      engine_version: config.engineVersion,
      document_fingerprint: fingerprint,
      accent_insensitive: accentInsensitive,
      scanned_title: fields[0].text.length > 0,
      scanned_content: fields[1].text.length > 0,
      near_duplicate: nearDuplicate
        ? {
            status: nearDuplicate.status,
            score: nearDuplicate.score ?? null,
            of_processed_item_id: nearDuplicate.of_processed_item_id ?? null,
            method: nearDuplicate.method ?? null,
          }
        : null,
    },
  };

  return {
    decision,
    wouldExclude,
    geoDecision: geoResult.geoDecision,
    relevanceScore: scores.relevanceScore,
    keywordScore: scores.keywordScore,
    geoScore: scores.geoScore,
    competitorScore: scores.competitorScore,
    foundRequired,
    foundContext,
    foundExcluded,
    foundPerimeters: geoResult.foundPerimeters,
    foundCompetitors,
    matches,
    reasons: sortReasons(reasons),
    signals: {
      requiredSatisfied,
      strongSignal,
      blockingConflict: requiredSatisfied && excludedPresent,
      excludedPresent,
      languageCompatible: keywordResult.incompatible.length === 0,
      nearDuplicateSuspected,
    },
  };
}
