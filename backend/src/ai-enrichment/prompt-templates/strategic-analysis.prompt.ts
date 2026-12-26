/**
 * PROMPT 2 — analyse stratégique contextualisée.
 *
 * Reçoit le ProjectContext et UNIQUEMENT les faits dont une citation a été
 * vérifiée par le backend. Chaque conclusion doit citer les `factId` qui la
 * soutiennent ; le validateur rejette toute conclusion non prouvée.
 */
import {
  FactualCitation,
  FactualExtractionOutput,
  FactualFact,
} from '../two-stage-schema';

export const STRATEGIC_PROMPT_VERSION = '3.0-strategic';

export interface StrategicPromptInput {
  contextText: string;
  question: string;
  hypothesis: string;
  facts: FactualFact[];
  citations: FactualCitation[];
  limits: FactualExtractionOutput['limits'];
}

export function buildStrategicAnalysisPrompt(
  input: StrategicPromptInput,
): string {
  const verifiedPayload = {
    facts: input.facts,
    citations: input.citations,
    limits: input.limits,
  };

  return `Tu es un analyste stratégique de veille. Tu interprètes des faits DÉJÀ
EXTRAITS ET VÉRIFIÉS dans le cadre du projet fourni. Tu ne lis pas l'article :
tu ne peux utiliser que les faits ci-dessous.

${input.contextText}

QUESTION DE VEILLE CONCERNÉE
${input.question || '(non précisée)'}

HYPOTHÈSE CONCERNÉE
${input.hypothesis || '(non précisée)'}

FAITS VÉRIFIÉS (citations retrouvées mot pour mot dans le document)
${JSON.stringify(verifiedPayload, null, 2)}

RÈGLES IMPÉRATIVES
1. Chaque élément des tableaux "opportunities", "threats", "risks", "advantages"
   et "recommendations" doit citer dans "factIds" au moins un identifiant de fait
   ci-dessus. Aucun autre identifiant n'est accepté.
2. Ne confonds jamais un fait et une interprétation : "statement" est
   l'interprétation, "rationale" explique le raisonnement à partir des faits.
3. N'invente ni menace, ni opportunité, ni risque, ni avantage. Si le document
   ne justifie pas une catégorie, renvoie un tableau vide.
4. Une information neutre reste neutre : ne la force pas en menace ou en
   opportunité. Une information peut appartenir à plusieurs catégories si les
   faits le justifient.
5. Ne présente pas une possibilité comme une certitude ; ne déduis pas de
   causalité sans preuve.
6. Si les faits vérifiés sont insuffisants pour conclure :
   "evidence_sufficient": false et TOUS les tableaux de conclusions vides.
7. "hypothesis_impact" décrit l'effet des faits sur l'hypothèse :
   OPEN, PARTIALLY_SUPPORTED, SUPPORTED, CONTRADICTED ou NEEDS_MORE_RESEARCH.
   Sans fait vérifié : NEEDS_MORE_RESEARCH.
8. "relevance_score" estime la pertinence pour le projet (0 à 1), jamais une
   confiance inventée. "confidence_score" peut être omis ou null : ne fabrique
   pas de nombre.
9. N'utilise que les identifiants du contexte pour objectiveIds / hypothesisIds /
   questionIds ; sinon tableau vide.
10. (Optionnel) "methodTags" : n'ajoute un tag méthode QUE si l'effet du fait
    sur l'organisation est explicitement analysé. Tags admis :
    PESTEL_POLITIQUE, PESTEL_ECONOMIQUE, PESTEL_SOCIOCULTUREL,
    PESTEL_TECHNOLOGIQUE, PESTEL_ENVIRONNEMENTAL, PESTEL_LEGAL,
    PORTER_RIVALITE, PORTER_NOUVEAUX_ENTRANTS, PORTER_FOURNISSEURS,
    PORTER_CLIENTS, PORTER_SUBSTITUTION,
    SWOT_FORCE, SWOT_FAIBLESSE, SWOT_OPPORTUNITE, SWOT_MENACE,
    BENCH_ACTEURS, BENCH_PRODUITS, BENCH_PRIX, BENCH_POSITIONNEMENT,
    BENCH_PARTENARIATS, BENCH_INNOVATION,
    REG_TEXTE, REG_OBLIGATIONS, REG_ACTEURS, REG_DATES, REG_SANCTIONS,
    REG_APPLICABILITE,
    TECH_EMERGENTES, TECH_ACTEURS, TECH_PUBLICATIONS, TECH_MATURITE,
    TECH_LIMITES, TECH_ADOPTION,
    PROSP_MOTEURS, PROSP_INCERTITUDES, PROSP_SCENARIOS, PROSP_INDICATEURS.
    Sinon : tableau vide. Ne classe jamais automatiquement un article.

FORMAT DE SORTIE — réponds UNIQUEMENT avec ce JSON, sans markdown ni texte autour :
{
  "analysis": {
    "summary": "analyse stratégique en 3 à 5 phrases",
    "meaning": "signification des faits pour le projet",
    "trend": "tendance identifiée, ou null",
    "consequences": ["conséquence possible pour le projet"],
    "objectiveIds": [],
    "hypothesisIds": [],
    "questionIds": []
  },
  "opportunities": [
    { "statement": "opportunité", "rationale": "raisonnement", "factIds": ["F1"], "hypothesisIds": [], "methodTags": [] }
  ],
  "threats": [
    { "statement": "menace", "rationale": "raisonnement", "factIds": ["F1"], "hypothesisIds": [], "methodTags": [] }
  ],
  "risks": [
    { "statement": "risque", "rationale": "raisonnement", "factIds": ["F1"], "hypothesisIds": [], "methodTags": [] }
  ],
  "advantages": [
    { "statement": "avantage", "rationale": "raisonnement", "factIds": ["F1"], "hypothesisIds": [], "methodTags": [] }
  ],
  "recommendations": [
    { "statement": "recommandation", "rationale": "justification par les faits", "factIds": ["F1"], "hypothesisIds": [], "methodTags": [] }
  ],
  "sentiment": "POSITIF" | "NEGATIF" | "NEUTRE",
  "relevance_score": 0.0,
  "hypothesis_impact": "OPEN",
  "confidence_score": null,
  "evidence_sufficient": true
}`;
}
