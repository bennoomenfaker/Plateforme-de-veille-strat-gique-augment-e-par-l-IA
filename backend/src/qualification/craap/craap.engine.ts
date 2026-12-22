/**
 * Moteur déterministe CRAAP V1 (P3) : Currency et Relevance.
 *
 * Pur : aucune I/O, aucun accès réseau, aucune dépendance LLM. Les entrées
 * sont des valeurs déjà lues par l'appelant (`CraapSignalsService`) :
 * `ProcessedItem.published_at`, `Project.monitoring_type` et la qualification
 * documentaire courante.
 *
 * Règles verrouillées V1 :
 *  - Currency ne lit jamais `RawItem.fetched_at` ni `ProcessedItem.processed_at` ;
 *  - aucune date de publication n'est déduite ou inventée ;
 *  - une date absente ou invalide donne `UNKNOWN` + `score=null`, jamais 0 ;
 *  - l'ancienneté seule ne produit jamais `score=0` ;
 *  - Relevance recopie la décision `DocumentQualification` courante, sans
 *    second moteur de pertinence et sans score de confiance LLM ;
 *  - `origin` vaut toujours `RULE` ;
 *  - aucun score global.
 */
import { MonitoringType } from '../../../generated/prisma';
import {
  CURRENCY_PROFILES_VERSION,
  CurrencyProfile,
  CurrencyProfileName,
  resolveCurrencyProfile,
} from './craap-currency-profiles';
import { CraapAnchor, CraapStatusValue } from './craap.types';

/** Version du jeu de règles déterministes Currency + Relevance. */
export const CRAAP_DETERMINISTIC_RULESET_VERSION = 'craap-deterministic-v1';

const MS_PER_DAY = 86_400_000;
/** Mois moyen (365.25 / 12). Sert uniquement à convertir un âge en mois. */
const DAYS_PER_MONTH = 30.4375;
/** Tolérance de décalage d'horloge/fuseau avant de refuser une date future. */
const FUTURE_TOLERANCE_MS = MS_PER_DAY;

export type CraapDeterministicDimension = 'currency' | 'relevance';

/** Résultat structuré d'une dimension déterministe. */
export interface CraapDeterministicResult {
  dimension: CraapDeterministicDimension;
  status: CraapStatusValue;
  score: number | null;
  rationale: string;
  origin: 'RULE';
  /** Toujours vide : aucun ancrage textuel ne prouve un signal métadonnée. */
  anchors: CraapAnchor[];
  unknowns: string[];
  limitations: string[];
  /** Champs réellement lus, pour la traçabilité (jamais un champ inventé). */
  signals: string[];
  /** Profil et version utilisés (Currency uniquement). */
  profile: { name: CurrencyProfileName; version: string } | null;
  /** Qualification de référence (Relevance uniquement). */
  qualificationId: string | null;
  rulesetVersion: string;
}

export interface CurrencyInput {
  /** `ProcessedItem.published_at` uniquement. */
  publishedAt: Date | string | null | undefined;
  /** `Project.monitoring_type`. */
  monitoringType: MonitoringType | string | null | undefined;
  /** Date de référence du calcul. Défaut : maintenant. */
  referenceDate?: Date | string | null;
}

export type QualificationDecisionValue = 'KEEP' | 'REVIEW' | 'EXCLUDE';

/** Ligne `DocumentQualification` réduite aux champs utiles à CRAAP. */
export interface QualificationCandidate {
  id: string;
  projectId: string;
  processedItemId: string;
  decision: string | null | undefined;
  evaluatedAt?: Date | string | null;
  /** Vrai si au moins une qualification la remplace (`superseded_by` non vide). */
  isSuperseded?: boolean;
}

export interface RelevanceInput {
  qualification: QualificationCandidate | null | undefined;
}

const RELEVANCE_SCORES: Record<QualificationDecisionValue, number> = {
  KEEP: 2,
  REVIEW: 1,
  EXCLUDE: 0,
};

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function monthsBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / MS_PER_DAY / DAYS_PER_MONTH;
}

function formatMonths(months: number): string {
  return `${months.toFixed(1)} mois`;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function unknownResult(
  dimension: CraapDeterministicDimension,
  rationale: string,
  unknownCode: string,
  limitations: string[],
  signals: string[],
  extra: Partial<CraapDeterministicResult> = {},
): CraapDeterministicResult {
  return {
    dimension,
    status: 'UNKNOWN',
    score: null,
    rationale,
    origin: 'RULE',
    anchors: [],
    unknowns: [unknownCode],
    limitations,
    signals,
    profile: null,
    qualificationId: null,
    rulesetVersion: CRAAP_DETERMINISTIC_RULESET_VERSION,
    ...extra,
  };
}

function currencyRationale(
  profile: CurrencyProfile,
  ageMonths: number,
  band: 'FRESH' | 'REVIEW' | 'STALE',
): string {
  const head = `Date de publication connue (ProcessedItem.published_at). Ancienneté ≈ ${formatMonths(
    ageMonths,
  )} pour le profil « ${profile.label} » (${profile.name}).`;
  if (band === 'FRESH') {
    return `${head} Dans la fenêtre de fraîcheur : contenu temporellement adapté (≤ ${profile.freshMaxMonths} mois). Score 2.`;
  }
  if (band === 'REVIEW') {
    return `${head} Fenêtre intermédiaire (${profile.freshMaxMonths}–${profile.reviewMaxMonths} mois) : fraîcheur limite, contenu à réexaminer. Score 1.`;
  }
  return `${head} Contenu ancien pour ce profil : fraîcheur faible, à réexaminer. L'ancienneté seule ne produit pas un score 0 et aucune obsolescence n'est établie. Score 1.`;
}

/**
 * Calcule la dimension Currency à partir de la seule date de publication.
 *
 * @throws jamais : toute entrée douteuse donne `UNKNOWN` + `score=null`.
 */
export function computeCurrencyDimension(input: CurrencyInput): CraapDeterministicResult {
  const profile = resolveCurrencyProfile(input.monitoringType);
  const profileRef = { name: profile.name, version: CURRENCY_PROFILES_VERSION };
  const signals = ['ProcessedItem.published_at', 'Project.monitoring_type'];

  const publishedAt = toValidDate(input.publishedAt);
  if (!publishedAt) {
    const invalid = input.publishedAt !== null && input.publishedAt !== undefined;
    return unknownResult(
      'currency',
      invalid
        ? "La date de publication de ProcessedItem.published_at est invalide et n'est pas exploitable."
        : "Aucune date de publication fiable : ProcessedItem.published_at est absent. La date de collecte (fetched_at) n'est jamais utilisée comme date de publication.",
      invalid ? 'currency_published_at_invalid' : 'currency_published_at_missing',
      ['Fraîcheur du contenu non établie : aucune date de publication exploitable.'],
      signals,
      { profile: profileRef },
    );
  }

  const referenceDate = toValidDate(input.referenceDate) ?? new Date();
  const ageMs = referenceDate.getTime() - publishedAt.getTime();
  if (ageMs < -FUTURE_TOLERANCE_MS) {
    return unknownResult(
      'currency',
      `La date de publication (${formatDate(
        publishedAt,
      )}) est postérieure à la date de référence et n'est pas fiable.`,
      'currency_published_at_in_future',
      ['Date de publication incohérente : fraîcheur non établie.'],
      signals,
      { profile: profileRef },
    );
  }

  const ageMonths = Math.max(0, monthsBetween(publishedAt, referenceDate));
  const freshDays = profile.freshMaxMonths * DAYS_PER_MONTH;
  const reviewDays =
    profile.reviewMaxMonths === null ? null : profile.reviewMaxMonths * DAYS_PER_MONTH;
  const ageDays = ageMs / MS_PER_DAY;

  let band: 'FRESH' | 'REVIEW' | 'STALE';
  if (ageDays <= freshDays) {
    band = 'FRESH';
  } else if (reviewDays !== null && ageDays <= reviewDays) {
    band = 'REVIEW';
  } else {
    band = 'STALE';
  }

  const limitations =
    band === 'REVIEW'
      ? ['Fraîcheur limite pour le profil de veille : réexamen recommandé.']
      : band === 'STALE'
        ? ['Contenu ancien : fraîcheur faible, réexamen recommandé.']
        : [];

  return {
    dimension: 'currency',
    status: 'KNOWN',
    score: band === 'FRESH' ? 2 : 1,
    rationale: currencyRationale(profile, ageMonths, band),
    origin: 'RULE',
    anchors: [],
    unknowns: [],
    limitations,
    signals,
    profile: profileRef,
    qualificationId: null,
    rulesetVersion: CRAAP_DETERMINISTIC_RULESET_VERSION,
  };
}

function candidateBelongsTo(
  candidate: QualificationCandidate,
  projectId: string,
  processedItemId: string,
): boolean {
  return candidate.projectId === projectId && candidate.processedItemId === processedItemId;
}

function compareRecency(a: QualificationCandidate, b: QualificationCandidate): number {
  const timeA = toValidDate(a.evaluatedAt)?.getTime() ?? 0;
  const timeB = toValidDate(b.evaluatedAt)?.getTime() ?? 0;
  if (timeA !== timeB) return timeB - timeA;
  // Tie-break déterministe : identifiant décroissant, comme le service existant.
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Sélectionne la qualification **courante** d'un document, selon la convention
 * du service existant (`superseded_by` vide, tri `evaluated_at desc, id desc`).
 * Les lignes remplacées, d'un autre projet ou d'un autre document sont ignorées.
 */
export function selectCurrentQualification(
  candidates: readonly QualificationCandidate[],
  projectId: string,
  processedItemId: string,
): QualificationCandidate | null {
  const eligible = candidates.filter(
    (candidate) =>
      !candidate.isSuperseded && candidateBelongsTo(candidate, projectId, processedItemId),
  );
  if (eligible.length === 0) return null;
  return [...eligible].sort(compareRecency)[0] ?? null;
}

/**
 * Calcule la dimension Relevance depuis la qualification courante.
 * `KEEP` => 2, `REVIEW` => 1, `EXCLUDE` => 0. Absence ou décision illisible ou
 * remplacée => `UNKNOWN` + `score=null`.
 */
export function computeRelevanceDimension(input: RelevanceInput): CraapDeterministicResult {
  const qualification = input.qualification ?? null;

  if (!qualification) {
    return unknownResult(
      'relevance',
      'Aucune qualification documentaire courante pour ce document : la pertinence ne peut pas être établie. Aucun moteur de pertinence concurrent n’est utilisé.',
      'relevance_qualification_missing',
      ['Pertinence documentaire non qualifiée : décision KEEP/REVIEW/EXCLUDE indisponible.'],
      ['DocumentQualification'],
    );
  }

  const signals = [
    `DocumentQualification.id=${qualification.id}`,
    'DocumentQualification.decision',
  ];

  if (qualification.isSuperseded) {
    return unknownResult(
      'relevance',
      'La qualification ciblée a été remplacée : elle ne représente plus la décision courante du document.',
      'relevance_qualification_superseded',
      ['Qualification remplacée : pertinence courante non établie.'],
      signals,
      { qualificationId: qualification.id },
    );
  }

  const decision = qualification.decision;
  const score =
    decision && Object.prototype.hasOwnProperty.call(RELEVANCE_SCORES, decision)
      ? RELEVANCE_SCORES[decision as QualificationDecisionValue]
      : null;

  if (score === null) {
    return unknownResult(
      'relevance',
      'La décision de la qualification courante est absente ou non exploitable : la pertinence ne peut pas être établie.',
      'relevance_qualification_invalid',
      ['Qualification non exploitable : décision KEEP/REVIEW/EXCLUDE absente ou inconnue.'],
      signals,
      { qualificationId: qualification.id },
    );
  }

  const labels: Record<QualificationDecisionValue, string> = {
    KEEP: 'KEEP : contenu retenu, adéquation forte au périmètre du projet',
    REVIEW: 'REVIEW : adéquation partielle ou ambiguë, réexamen humain recommandé',
    EXCLUDE: 'EXCLUDE : contenu hors périmètre ou faiblement pertinent',
  };
  const key = decision as QualificationDecisionValue;

  return {
    dimension: 'relevance',
    status: 'KNOWN',
    score,
    rationale: `Décision de la qualification courante : ${labels[key]}. Score ${score} (recopie de DocumentQualification, aucun recalcul).`,
    origin: 'RULE',
    anchors: [],
    unknowns: [],
    limitations: key === 'REVIEW' ? ['Qualification REVIEW : adéquation à confirmer.'] : [],
    signals,
    profile: null,
    qualificationId: qualification.id,
    rulesetVersion: CRAAP_DETERMINISTIC_RULESET_VERSION,
  };
}

/** Profil effectif d'un type de veille (utilitaire de diagnostic/tests). */
export function currencyProfileFor(
  monitoringType: MonitoringType | string | null | undefined,
): CurrencyProfile {
  return resolveCurrencyProfile(monitoringType);
}
