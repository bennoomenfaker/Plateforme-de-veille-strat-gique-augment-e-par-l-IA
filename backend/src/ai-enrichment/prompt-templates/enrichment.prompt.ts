/**
 * @deprecated T-5.9 — remplacé par la chaîne à deux prompts
 * `factual-extraction.prompt.ts` → `strategic-analysis.prompt.ts`.
 * Conservé uniquement pour référence historique ; plus aucun service ne
 * l'importe. Ne pas réintroduire dans le pipeline.
 */
export const ENRICHMENT_PROMPT_VERSION = '2.0';

export function buildEnrichmentPrompt(data: {
  question: string;
  hypothesis: string;
  perimeters: string[];
  content: string;
  title: string;
}): string {
  return `Tu es un assistant d'analyse de veille stratégique. Analyse cet article et réponds en JSON strict.

CONTEXTE:
- Question de recherche: "${data.question}"
- Hypothèse à évaluer: "${data.hypothesis}"
- Périmètres: ${data.perimeters.join(', ')}

ARTICLE:
Titre: ${data.title}
Contenu: ${data.content.substring(0, 3000)}

RÈGLES SUR LES PREUVES:
- Chaque preuve associe un "claim" (ce que l'article affirme) à une "quote".
- "quote" doit être recopiée MOT POUR MOT depuis le contenu ci-dessus (extrait de 20 à 280 caractères).
- Interdiction de reformuler, traduire, corriger ou compléter une citation.
- "polarity" vaut SUPPORT si la citation appuie l'hypothèse, CONTRADICT si elle la contredit,
  NEUTRAL si le fait est pertinent mais non concluant.
- Si aucune citation exacte ne peut être extraite, renvoie "evidence": [].

Réponds UNIQUEMENT avec ce JSON (sans markdown, sans explication):
{
  "answer": "réponse directe à la question de recherche en 2-3 phrases",
  "summary": "résumé objectif de l'article en 3-4 phrases",
  "entities": ["entité1", "entité2", "entité3"],
  "topics": ["sujet1", "sujet2"],
  "sentiment": "POSITIF" ou "NEGATIF" ou "NEUTRE",
  "relevance_score": 0.0 à 1.0,
  "hypothesis_impact": "OPEN" ou "PARTIALLY_SUPPORTED" ou "SUPPORTED" ou "CONTRADICTED" ou "NEEDS_MORE_RESEARCH",
  "confidence_score": 0.0 à 1.0,
  "evidence": [
    {
      "claim": "affirmation précise tirée de l'article",
      "quote": "extrait exact recopié depuis le contenu",
      "polarity": "SUPPORT" ou "CONTRADICT" ou "NEUTRAL"
    }
  ]
}`;
}
