/**
 * Lot 3 — détection de langue déterministe, sans dépendance externe.
 *
 * Objectifs :
 *  - reconnaître clairement le français, l'anglais et l'arabe ;
 *  - retourner `und` quand le texte est trop court, ambigu ou mélangé ;
 *  - exposer un score et une version pour la traçabilité.
 *
 * Ce module ne prétend pas remplacer un détecteur statistique : il applique
 * des règles explicites et reproductibles, suffisantes pour le traitement
 * documentaire (et sans nouvelle dépendance).
 */
export const LANGUAGE_DETECTION_VERSION = 'lot3-v1';

export type DetectedLanguage = 'fr' | 'en' | 'ar' | 'es' | 'de' | 'und';

export interface LanguageDetectionResult {
  language: DetectedLanguage;
  confidence: number;
  scores: Record<string, number>;
  version: typeof LANGUAGE_DETECTION_VERSION;
}

const STOPWORDS: Record<'fr' | 'en' | 'es' | 'de', Set<string>> = {
  fr: new Set([
    'le', 'la', 'les', 'de', 'du', 'des', 'et', 'est', 'en', 'un', 'une', 'pour',
    'dans', 'avec', 'sur', 'par', 'au', 'aux', 'qui', 'que', 'pas', 'plus',
    'bien', 'tout', 'mais', 'comme', 'sont', 'cette', 'ces', 'nous', 'vous',
    'ils', 'très', 'selon', 'entre', 'sans', 'être', 'avoir', 'fait', 'lors',
    'dont', 'ainsi', 'aussi', 'leur', 'leurs', 'notre', 'votre', 'chaque',
  ]),
  en: new Set([
    'the', 'is', 'are', 'was', 'were', 'have', 'has', 'had', 'will', 'would',
    'could', 'should', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of',
    'with', 'by', 'from', 'this', 'that', 'these', 'those', 'it', 'he', 'she',
    'we', 'they', 'not', 'more', 'into', 'about', 'after', 'before', 'their',
    'which', 'when', 'where', 'also', 'can', 'may', 'than',
  ]),
  es: new Set([
    'el', 'los', 'las', 'del', 'con', 'por', 'para', 'pero', 'más', 'muy',
    'también', 'al', 'lo', 'según', 'desde', 'hasta', 'este', 'esta', 'estos',
    'estas', 'fue', 'fueron', 'será', 'han', 'sido',
  ]),
  de: new Set([
    'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'und', 'ist',
    'sind', 'war', 'haben', 'werden', 'ich', 'sie', 'er', 'wir', 'mit', 'für',
    'auf', 'von', 'zu', 'nicht', 'auch', 'oder', 'aber', 'bei', 'nach',
  ]),
};

const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;
const ARABIC_LETTER = /[\u0600-\u06FF]/g;
const FRENCH_ACCENTS = /[àâçéèêëîïôùûüÿœæ]/gi;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number(value.toFixed(4))));
}

/**
 * Détecte la langue dominante d'un texte. Ne lève jamais.
 */
export function detectLanguageDetailed(
  text: string | null | undefined,
): LanguageDetectionResult {
  const source = (text || '').trim();
  const emptyScores = { fr: 0, en: 0, ar: 0, es: 0, de: 0 };
  if (!source) {
    return {
      language: 'und',
      confidence: 0,
      scores: emptyScores,
      version: LANGUAGE_DETECTION_VERSION,
    };
  }

  const sample = source.slice(0, 2000);
  const tokens = (sample.toLowerCase().match(TOKEN_PATTERN) || []).slice(0, 300);
  const letterCount = (sample.match(/\p{L}/gu) || []).length;

  // 1. Arabe : script distinct, détectable même sur un texte court.
  const arabicCount = (sample.match(ARABIC_LETTER) || []).length;
  if (letterCount > 0 && arabicCount >= 4) {
    const ratio = arabicCount / letterCount;
    if (ratio >= 0.35) {
      const confidence = clamp01(Math.min(1, ratio + 0.15));
      return {
        language: 'ar',
        confidence,
        scores: { ...emptyScores, ar: confidence },
        version: LANGUAGE_DETECTION_VERSION,
      };
    }
  }

  if (tokens.length < 3) {
    return {
      language: 'und',
      confidence: 0,
      scores: emptyScores,
      version: LANGUAGE_DETECTION_VERSION,
    };
  }

  const scores: Record<string, number> = { fr: 0, en: 0, ar: 0, es: 0, de: 0 };
  for (const language of ['fr', 'en', 'es', 'de'] as const) {
    let hits = 0;
    for (const token of tokens) {
      if (STOPWORDS[language].has(token)) hits += 1;
    }
    scores[language] = hits / tokens.length;
  }

  // Indice orthographique français : accents spécifiques (hors mots ambigus).
  const frenchAccents = (sample.match(FRENCH_ACCENTS) || []).length;
  if (frenchAccents > 0 && tokens.length >= 3) {
    scores.fr = Math.min(1, scores.fr + Math.min(0.15, frenchAccents * 0.03));
  }

  const sorted = Object.entries(scores)
    .filter(([language]) => language !== 'ar')
    .sort((a, b) => b[1] - a[1]);
  const [bestLanguage, bestScore] = sorted[0];
  const secondScore = sorted[1]?.[1] ?? 0;
  const margin = bestScore - secondScore;

  // Seuils conservateurs : au moins 2 mots-outils (ou 10 % des tokens pour un
  // texte long), une avance nette sur le deuxième, sinon `und`.
  const minScore = tokens.length >= 20 ? 0.1 : 0.18;
  const accepted =
    bestScore >= minScore &&
    (bestScore - secondScore >= 0.06 || bestScore >= 0.25);

  if (!accepted) {
    return {
      language: 'und',
      confidence: 0,
      scores,
      version: LANGUAGE_DETECTION_VERSION,
    };
  }

  const confidence = clamp01(Math.min(1, bestScore + Math.max(0, margin)));
  return {
    language: bestLanguage as DetectedLanguage,
    confidence,
    scores,
    version: LANGUAGE_DETECTION_VERSION,
  };
}

/** Raccourci compatible avec l'ancien appel `detectLanguage(text)`. */
export function detectLanguage(text: string | null | undefined): DetectedLanguage {
  return detectLanguageDetailed(text).language;
}
