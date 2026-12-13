/**
 * PROMPT 1 — qualification informationnelle et extraction factuelle.
 *
 * Ne demande AUCUNE interprétation stratégique : uniquement ce que le document
 * dit réellement, avec des citations exactes, et ce qu'il ne permet pas d'affirmer.
 */
import { FactualExtractionOutput } from '../two-stage-schema';

export const FACTUAL_PROMPT_VERSION = '3.0-factual';

const MAX_DOCUMENT_CHARS = 6000;

export interface FactualPromptInput {
  /** Contexte projet déjà sérialisé (identité, objectifs, axes, hypothèses…). */
  contextText: string;
  title: string;
  content: string;
  sourceName: string | null;
  sourceUrl: string | null;
  publishedAt: string | null;
  collectedAt: string | null;
  question: string;
  hypothesis: string;
  hypothesisId: string | null;
  questionId: string | null;
}

export function buildFactualExtractionPrompt(input: FactualPromptInput): string {
  const content = (input.content || '').slice(0, MAX_DOCUMENT_CHARS);
  return `Tu es un analyste documentaire de veille stratégique.
Ta tâche est UNIQUEMENT d'extraire ce que le document dit réellement, pour le
projet de veille fourni. Tu ne produis aucune recommandation stratégique.

${input.contextText}

DOCUMENT À ANALYSER
- Titre: ${input.title || '(sans titre)'}
- Source: ${input.sourceName || '(inconnue)'}
- URL: ${input.sourceUrl || '(inconnue)'}
- Date de publication: ${input.publishedAt || '(inconnue)'}
- Date de collecte: ${input.collectedAt || '(inconnue)'}
- Question de veille concernée: ${input.question || '(non précisée)'}
- Hypothèse concernée: ${input.hypothesis || '(non précisée)'}
- Identifiant d'hypothèse concernée: ${input.hypothesisId || '(aucun)'}
- Identifiant de question concernée: ${input.questionId || '(aucun)'}

CONTENU
${content}

RÈGLES ABSOLUES (anti-hallucination)
1. Le CONTENU ci-dessus est la seule source des faits. N'utilise aucune
   connaissance externe.
2. Chaque citation doit être recopiée MOT POUR MOT depuis le CONTENU, entre 15
   et 600 caractères. Jamais de reformulation, traduction, correction ou
   complétion. Une citation inventée sera rejetée par le backend.
3. N'invente ni chiffre, ni date, ni acteur, ni organisation. Une information
   absente reste absente : signale-la dans "limits".
4. Ne transforme jamais une hypothèse en fait. Un fait est ce que le document
   affirme, pas ce que tu en déduis.
5. N'attribue pas une information à un acteur non mentionné.
6. Ne fabrique aucune confiance numérique : ce prompt n'en contient pas.
7. N'utilise que les identifiants présents dans le contexte (objectifs, axes,
   hypothèses, questions). Si aucun ne correspond, renvoie un tableau vide.
8. Si aucune citation exacte ne peut être extraite, "citations": [] et
   "limits.noEvidence": true.

FORMAT DE SORTIE — réponds UNIQUEMENT avec ce JSON, sans markdown ni texte autour :
{
  "document": {
    "subject": "sujet principal en une phrase",
    "summary": "résumé factuel en 3 à 5 phrases, sans interprétation",
    "themes": ["thème 1", "thème 2"],
    "actors": ["acteur nommé dans le document"],
    "organizations": ["organisation nommée dans le document"]
  },
  "facts": [
    {
      "id": "F1",
      "statement": "fait observé, formulation neutre",
      "description": "précision factuelle ou null",
      "dateOrPeriod": "date ou période citée, ou null",
      "actor": "acteur concerné, ou null",
      "figures": ["chiffre ou donnée exacte citée"],
      "subjectMatter": "produit, service ou technologie concerné, ou null"
    }
  ],
  "citations": [
    {
      "factId": "F1",
      "quote": "extrait exact recopié depuis le contenu",
      "justification": "pourquoi cette citation soutient ce fait",
      "hypothesisId": "identifiant du contexte ou null",
      "questionId": "identifiant du contexte ou null",
      "polarity": "SUPPORT" | "CONTRADICT" | "NEUTRAL" | null
    }
  ],
  "relevance": {
    "project": "lien avec le projet, ou null",
    "objectiveIds": [],
    "axisIds": [],
    "hypothesisIds": [],
    "questionIds": []
  },
  "limits": {
    "missing": ["information manquante"],
    "ambiguities": ["ambiguïté du document"],
    "unverifiable": ["affirmation non vérifiable dans le document"],
    "noEvidence": false
  }
}`;
}
