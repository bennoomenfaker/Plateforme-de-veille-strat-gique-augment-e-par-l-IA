/**
 * Contexte métier d'un projet de veille (T-5.9).
 *
 * Structure construite à partir des données réellement présentes en base.
 * Elle est propre à UN projet : aucun cache global, aucun partage entre projets.
 * Les sections absentes sont signalées dans `absent` — un tableau vide signifie
 * « section présente mais sans entrée », pas « donnée inconnue ».
 */

export interface ProjectContextPerimeter {
  id: string;
  name: string | null;
  type: string;
  isoCode: string | null;
  value: string | null;
}

export interface ProjectContextCompetitor {
  id: string;
  name: string;
  type: string;
  aliases: string[];
}

export interface ProjectContextIdentity {
  projectId: string;
  name: string;
  description: string | null;
  problematique: string | null;
  monitoringType: string;
  perimeters: ProjectContextPerimeter[];
  competitors: ProjectContextCompetitor[];
}

export interface ProjectContextObjective {
  id: string;
  content: string;
  priority: number;
}

export interface ProjectContextAxis {
  id: string;
  name: string;
  description: string | null;
  priority: number;
  objectiveId: string;
}

export interface ProjectContextHypothesis {
  id: string;
  content: string;
  priority: number;
  status: string;
  axisId: string;
  objectiveId: string;
}

/**
 * Question de veille = `CollectionPlan.question` (il n'existe pas de modèle
 * `ProjectQuestion` dans le schéma Prisma actuel).
 */
export interface ProjectContextQuestion {
  id: string;
  question: string;
  hypothesisId: string;
  axisId: string;
  objectiveId: string;
  priority: number;
  frequency: string;
  isActive: boolean;
}

export interface ProjectContextKeyword {
  id: string;
  phrase: string;
  group: string;
  weight: number;
  language: string;
  aliases: string[];
}

export interface ProjectContextAvailability {
  objectives: boolean;
  axes: boolean;
  hypotheses: boolean;
  questions: boolean;
  keywords: boolean;
  perimeters: boolean;
  competitors: boolean;
}

export interface ProjectContext {
  projectId: string;
  identity: ProjectContextIdentity;
  objectives: ProjectContextObjective[];
  axes: ProjectContextAxis[];
  hypotheses: ProjectContextHypothesis[];
  questions: ProjectContextQuestion[];
  keywords: ProjectContextKeyword[];
  availability: ProjectContextAvailability;
  /** Sections réellement absentes (pas simplement vides). */
  absent: string[];
}

/**
 * Indice CRAAP effectif, facultatif et purement informatif (A2).
 * Aucun score numérique n'est exposé au prompt : seulement l'état de revue,
 * les dimensions incertaines et des limites textuelles bornées.
 */
export interface ProjectContextCraapHint {
  processedItemId: string;
  state: 'NO_REVIEWS' | 'VALIDATED' | 'REJECTED' | 'CORRECTED';
  unknownDimensions: string[];
  limitations: string[];
  uncertainty: boolean;
  resolutionIssue?: string;
}

/** Focus d'une analyse (hypothèse/question concernées par le document). */
export interface ProjectContextFocus {
  hypothesisId?: string | null;
  questionId?: string | null;
  craapHint?: ProjectContextCraapHint | null;
}

/** Ensemble d'identifiants autorisés, pour valider une sortie LLM. */
export interface ProjectContextIdSets {
  objectiveIds: Set<string>;
  axisIds: Set<string>;
  hypothesisIds: Set<string>;
  questionIds: Set<string>;
}

export function buildContextIdSets(context: ProjectContext): ProjectContextIdSets {
  return {
    objectiveIds: new Set(context.objectives.map((o) => o.id)),
    axisIds: new Set(context.axes.map((a) => a.id)),
    hypothesisIds: new Set(context.hypotheses.map((h) => h.id)),
    questionIds: new Set(context.questions.map((q) => q.id)),
  };
}
