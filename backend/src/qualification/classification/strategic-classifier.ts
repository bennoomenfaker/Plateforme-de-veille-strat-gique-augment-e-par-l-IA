/**
 * Classification stratégique multi-rattachements et identifiants stables
 * (`PRJ-XXX`, `OBJ-XXX`, `AXE-XXX`, `HYP-XXX`, `QST-XXX`, `DOC-XXX`, `OCC-XXX`).
 *
 * Logique pure, déterministe, réversible et surclassable par l'analyste.
 * Ne modifie JAMAIS les moteurs CRAAP ou QCV.
 */
import { normalizeMultilingual } from '../../collection-engine/filters/advanced-query';

export type StablePrefix = 'PRJ' | 'OBJ' | 'AXE' | 'HYP' | 'QST' | 'DOC' | 'OCC';

export type StrategicNature =
  | 'OPPORTUNITY'
  | 'THREAT'
  | 'RISK'
  | 'ADVANTAGE'
  | 'NEUTRAL'
  | 'TO_REVIEW';

export type InformationType =
  | 'REGULATION'
  | 'ANNOUNCEMENT'
  | 'REPORT'
  | 'ANALYSIS'
  | 'SIGNAL'
  | 'FACT'
  | 'UNKNOWN';

export type ClassificationStatus = 'ASSIGNED' | 'TO_REVIEW' | 'UNASSIGNED';

export interface ClassificationContext {
  project: { id: string; nom: string; keywords?: string[] };
  objectives: Array<{ id: string; content: string; priority: number }>;
  axes: Array<{ id: string; objective_id: string; name: string; description?: string | null }>;
  hypotheses: Array<{ id: string; axis_id: string; content: string }>;
  questions: Array<{ id: string; hypothesis_id: string; question: string }>;
  actors: Array<{ id: string; name: string; aliases?: string[] }>;
  perimeters: Array<{ id: string; name: string; type: string; value: string }>;
}

export interface DimensionRelevance {
  status: 'RELEVANT' | 'PARTIAL' | 'NOT_RELEVANT' | 'UNKNOWN';
  score: number | null;
  rationale: string;
}

export interface MultiDimensionQualification {
  thematic: DimensionRelevance;
  strategic: DimensionRelevance;
  axis: DimensionRelevance;
  hypothesis: DimensionRelevance;
  temporal: DimensionRelevance;
  geographic: DimensionRelevance;
  actor: DimensionRelevance;
}

export interface StrategicClassificationRecord {
  version: 'cls-v1';
  status: ClassificationStatus;
  origin: 'HEURISTIC' | 'ANALYST';
  validated: boolean;
  validated_by?: string | null;
  validated_at?: string | null;
  doc_code: string;
  occ_code: string;
  project_code: string;
  objective_ids: string[];
  axis_ids: string[];
  hypothesis_ids: string[];
  question_ids: string[];
  actor_names: string[];
  themes: string[];
  information_type: InformationType;
  strategic_nature: StrategicNature;
  dimensions: MultiDimensionQualification;
  rationale: string[];
  updated_at: string;
}

export function formatStableCode(prefix: StablePrefix, idOrIndex: string | number): string {
  if (typeof idOrIndex === 'number' && Number.isFinite(idOrIndex)) {
    return `${prefix}-${String(Math.max(1, Math.trunc(idOrIndex))).padStart(3, '0')}`;
  }
  const compact = String(idOrIndex || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 6)
    .toUpperCase();
  return `${prefix}-${compact || '000'}`;
}

const STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'ou', 'en', 'dans',
  'pour', 'par', 'sur', 'avec', 'sans', 'plus', 'est', 'sont', 'etre', 'que',
  'qui', 'quoi', 'dont', 'comment', 'pourquoi', 'quand', 'quel', 'quelle',
  'quels', 'quelles', 'notre', 'votre', 'leur', 'leurs', 'ces', 'cet', 'cette',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'how', 'are',
  'will', 'have', 'has', 'into', 'over', 'after', 'before',
]);

function significantTokens(text: string | null | undefined): string[] {
  const norm = normalizeMultilingual(text);
  if (!norm) return [];
  const tokens = norm.match(/[\p{L}\p{N}]{3,}/gu) || [];
  return [...new Set(tokens.filter((t) => !STOPWORDS.has(t)))];
}

function tokenOverlapRatio(haystackSet: Set<string>, targetTokens: string[]): number {
  if (targetTokens.length === 0) return 0;
  let hits = 0;
  for (const t of targetTokens) {
    if (haystackSet.has(t)) hits++;
  }
  return hits / targetTokens.length;
}

const INFO_TYPE_RULES: Array<{ type: InformationType; terms: string[] }> = [
  { type: 'REGULATION', terms: ['decret', 'loi', 'reglement', 'directive', 'norme', 'arrete', 'journal officiel', 'compliance', 'regulation', 'law', 'act'] },
  { type: 'REPORT', terms: ['rapport', 'etude', 'bilan', 'enquete', 'white paper', 'study', 'report', 'survey', 'annual report'] },
  { type: 'ANNOUNCEMENT', terms: ['annonce', 'communique', 'lancement', 'nomination', 'acquisition', 'partenariat', 'raises', 'announces', 'launches', 'press release'] },
  { type: 'ANALYSIS', terms: ['analyse', 'opinion', 'tribune', 'perspective', 'decryptage', 'outlook', 'analysis', 'forecast'] },
  { type: 'SIGNAL', terms: ['rumeur', 'emergent', 'pilote', 'prototype', 'beta', 'early', 'emerging', 'pilot', 'rumor'] },
];

const NATURE_RULES: Array<{ nature: StrategicNature; terms: string[] }> = [
  { nature: 'OPPORTUNITY', terms: ['opportunite', 'croissance', 'expansion', 'subvention', 'appel d\'offres', 'nouveau marche', 'partenariat', 'innovation', 'opportunity', 'growth', 'grant'] },
  { nature: 'THREAT', terms: ['menace', 'concurrence', 'concurrent', 'baisse de prix', 'interdiction', 'sanction', 'perte de parts', 'threat', 'penalty', 'ban'] },
  { nature: 'RISK', terms: ['risque', 'vulnerabilite', 'penurie', 'retard', 'litige', 'faillite', 'crise', 'cyberattaque', 'risk', 'shortage', 'delay', 'lawsuit'] },
  { nature: 'ADVANTAGE', terms: ['avantage', 'brevet', 'leadership', 'exclusivite', 'differentiation', 'rentabilite', 'advantage', 'patent', 'breakthrough'] },
];

export function classifyDocumentStrategically(
  doc: {
    id: string;
    title?: string | null;
    contentClean?: string | null;
    contentExcerpt?: string | null;
    publishedAt?: Date | string | null;
    language?: string | null;
    qualificationDecision?: string | null;
    geoDecision?: string | null;
  },
  ctx: ClassificationContext,
): StrategicClassificationRecord {
  const fullText = [doc.title || '', doc.contentClean || doc.contentExcerpt || ''].join(' ');
  const normText = normalizeMultilingual(fullText);
  const docTokens = new Set(significantTokens(fullText));
  const rationale: string[] = [];

  // 1. Rattachements multi-niveaux
  const axisIds = ctx.axes
    .filter((axe) => {
      const targetTokens = significantTokens(`${axe.name} ${axe.description || ''}`);
      return targetTokens.length > 0 && tokenOverlapRatio(docTokens, targetTokens) >= 0.35;
    })
    .map((axe) => axe.id);

  const hypothesisIds = ctx.hypotheses
    .filter((hyp) => {
      const targetTokens = significantTokens(hyp.content);
      return targetTokens.length > 0 && tokenOverlapRatio(docTokens, targetTokens) >= 0.3;
    })
    .map((hyp) => hyp.id);

  const questionIds = ctx.questions
    .filter((q) => {
      const targetTokens = significantTokens(q.question);
      return targetTokens.length > 0 && tokenOverlapRatio(docTokens, targetTokens) >= 0.3;
    })
    .map((q) => q.id);

  const objectiveIds = ctx.objectives
    .filter((obj) => {
      const hasLinkedAxis = ctx.axes.some(
        (a) => a.objective_id === obj.id && axisIds.includes(a.id),
      );
      if (hasLinkedAxis) return true;
      const targetTokens = significantTokens(obj.content);
      return targetTokens.length > 0 && tokenOverlapRatio(docTokens, targetTokens) >= 0.35;
    })
    .map((obj) => obj.id);

  // 2. Acteurs / concurrents
  const actorNames = ctx.actors
    .filter((actor) => {
      const variants = [actor.name, ...(actor.aliases || [])].filter(Boolean);
      return variants.some((v) => {
        const needle = normalizeMultilingual(v);
        return Boolean(needle && normText.includes(needle));
      });
    })
    .map((actor) => actor.name);

  // 3. Type d'information & nature stratégique (proposés par heuristique explicable)
  let informationType: InformationType = 'UNKNOWN';
  for (const rule of INFO_TYPE_RULES) {
    if (rule.terms.some((t) => normText.includes(normalizeMultilingual(t)))) {
      informationType = rule.type;
      rationale.push(`Type d'information détecté : ${rule.type}.`);
      break;
    }
  }
  if (informationType === 'UNKNOWN' && normText.length >= 120) {
    informationType = 'FACT';
  }

  let strategicNature: StrategicNature = 'NEUTRAL';
  const matchedNatures: StrategicNature[] = [];
  for (const rule of NATURE_RULES) {
    if (rule.terms.some((t) => normText.includes(normalizeMultilingual(t)))) {
      matchedNatures.push(rule.nature);
    }
  }
  if (matchedNatures.length === 1) {
    strategicNature = matchedNatures[0];
    rationale.push(`Nature stratégique proposée : ${strategicNature}.`);
  } else if (matchedNatures.length > 1) {
    strategicNature = 'TO_REVIEW';
    rationale.push(
      `Signaux multiples détectés (${matchedNatures.join(', ')}) : arbitrage analyste requis.`,
    );
  }

  // 4. Statut de classification
  let status: ClassificationStatus;
  if (axisIds.length > 0 || hypothesisIds.length > 0 || questionIds.length > 0) {
    status = strategicNature === 'TO_REVIEW' ? 'TO_REVIEW' : 'ASSIGNED';
    rationale.push(
      `Rattaché à ${axisIds.length} axe(s), ${hypothesisIds.length} hypothèse(s), ${questionIds.length} question(s).`,
    );
  } else if (objectiveIds.length > 0 || actorNames.length > 0) {
    status = 'TO_REVIEW';
    rationale.push('Lien contextuel partiel détecté : validation analyste recommandée.');
  } else {
    status = 'UNASSIGNED';
    rationale.push('Aucun rattachement automatique fiable trouvé : classé UNASSIGNED.');
  }

  // 5. Évaluation séparée sur les 7 dimensions (aucun score global artificiel!)
  const projectKwTokens = significantTokens((ctx.project.keywords || []).join(' '));
  const thematicRatio = projectKwTokens.length
    ? tokenOverlapRatio(docTokens, projectKwTokens)
    : null;

  const publishedDate = doc.publishedAt ? new Date(doc.publishedAt) : null;
  const ageDays =
    publishedDate && !Number.isNaN(publishedDate.getTime())
      ? Math.max(0, Math.round((Date.now() - publishedDate.getTime()) / (24 * 60 * 60 * 1000)))
      : null;

  const dimensions: MultiDimensionQualification = {
    thematic:
      thematicRatio === null
        ? { status: 'UNKNOWN', score: null, rationale: 'Aucun mot-clé thématique projet configuré.' }
        : {
            status: thematicRatio >= 0.4 ? 'RELEVANT' : thematicRatio > 0 ? 'PARTIAL' : 'NOT_RELEVANT',
            score: Math.round(thematicRatio * 100) / 100,
            rationale: `${Math.round(thematicRatio * 100)}% des termes thématiques projet présents.`,
          },
    strategic: {
      status:
        doc.qualificationDecision === 'KEEP'
          ? 'RELEVANT'
          : doc.qualificationDecision === 'EXCLUDE'
            ? 'NOT_RELEVANT'
            : doc.qualificationDecision === 'REVIEW'
              ? 'PARTIAL'
              : status === 'ASSIGNED'
                ? 'RELEVANT'
                : 'UNKNOWN',
      score: null,
      rationale: doc.qualificationDecision
        ? `Basé sur la qualification documentaire : ${doc.qualificationDecision}.`
        : 'Aucune qualification documentaire persistée pour le moment.',
    },
    axis:
      ctx.axes.length === 0
        ? { status: 'UNKNOWN', score: null, rationale: 'Aucun axe de veille configuré.' }
        : {
            status: axisIds.length > 0 ? 'RELEVANT' : 'NOT_RELEVANT',
            score: Math.round((axisIds.length / ctx.axes.length) * 100) / 100,
            rationale: `${axisIds.length} / ${ctx.axes.length} axe(s) lié(s).`,
          },
    hypothesis:
      ctx.hypotheses.length === 0
        ? { status: 'UNKNOWN', score: null, rationale: 'Aucune hypothèse configurée.' }
        : {
            status: hypothesisIds.length > 0 ? 'RELEVANT' : 'NOT_RELEVANT',
            score: Math.round((hypothesisIds.length / ctx.hypotheses.length) * 100) / 100,
            rationale: `${hypothesisIds.length} / ${ctx.hypotheses.length} hypothèse(s) liée(s).`,
          },
    temporal:
      ageDays === null
        ? { status: 'UNKNOWN', score: null, rationale: 'Date de publication absente (conservée inconnue).' }
        : {
            status: ageDays <= 30 ? 'RELEVANT' : ageDays <= 180 ? 'PARTIAL' : 'NOT_RELEVANT',
            score: null,
            rationale: `Document publié il y a ${ageDays} jour(s).`,
          },
    geographic:
      ctx.perimeters.length === 0
        ? { status: 'UNKNOWN', score: null, rationale: 'Aucun périmètre géographique configuré.' }
        : {
            status:
              doc.geoDecision === 'DIRECT'
                ? 'RELEVANT'
                : doc.geoDecision === 'INDIRECT'
                  ? 'PARTIAL'
                  : doc.geoDecision === 'OUT_OF_SCOPE'
                    ? 'NOT_RELEVANT'
                    : 'UNKNOWN',
            score: null,
            rationale: doc.geoDecision
              ? `Statut géographique issu de la qualification : ${doc.geoDecision}.`
              : 'Périmètre géographique non encore évalué.',
          },
    actor:
      ctx.actors.length === 0
        ? { status: 'UNKNOWN', score: null, rationale: 'Aucun acteur/concurrent configuré.' }
        : {
            status: actorNames.length > 0 ? 'RELEVANT' : 'NOT_RELEVANT',
            score: Math.round((actorNames.length / ctx.actors.length) * 100) / 100,
            rationale: actorNames.length
              ? `Acteur(s) mentionné(s) : ${actorNames.join(', ')}.`
              : 'Aucun acteur suivi mentionné.',
          },
  };

  return {
    version: 'cls-v1',
    status,
    origin: 'HEURISTIC',
    validated: false,
    doc_code: formatStableCode('DOC', doc.id),
    occ_code: formatStableCode('OCC', doc.id),
    project_code: formatStableCode('PRJ', ctx.project.id),
    objective_ids: objectiveIds,
    axis_ids: axisIds,
    hypothesis_ids: hypothesisIds,
    question_ids: questionIds,
    actor_names: actorNames,
    themes: ctx.axes.filter((a) => axisIds.includes(a.id)).map((a) => a.name),
    information_type: informationType,
    strategic_nature: strategicNature,
    dimensions,
    rationale,
    updated_at: new Date().toISOString(),
  };
}
