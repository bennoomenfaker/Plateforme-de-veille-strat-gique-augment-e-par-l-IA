# Phase d'analyse — Lot 1 : audit de l'existant et architecture analytique cible

> **Date** : 2026-12-26 · **Base** : commit `39a85da` (branche `main`).
> **Méthode** : lecture du code actuel (backend NestJS/Prisma, frontend React), pas des
> seuls documents. Les documents méthodologiques conservés
> (`ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`, `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`,
> `CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md`, `COMPRENDRE_LES_INDICATEURS_IA.md`,
> `CORPUS_QUALIFIE_CLASSIFICATION.md`, `VALIDATION_HUMAINE_REVIEW.md`, `COLLECTE_TRAITEMENT.md`)
> ont été confrontés au code ; quand ils divergent, le code fait foi.
>
> **Verdict général** : la phase d'analyse n'est pas à créer — elle existe déjà largement
> (extraction factuelle en deux étapes vérifiée, preuves localisées, registre de fiabilité,
> CRAAP V1, QCV pondéré, croisement/contradictions, tendances/signaux/anomalies, risques
> P×I, recommandations, plans d'action, validation humaine, 26 suites de tests). Les manques
> réels sont ciblés : méthodes stratégiques formalisées (PESTEL/SWOT/Porter/benchmarking),
> graphe de preuves, analyse temporelle fine, évaluation scientifique de la qualité.
> Aucun lot suivant ne réimplémente une fonction opérationnelle.

## 1. Matrice d'audit

| Fonctionnalité | État dans le code | Preuve | Limite | Action |
|---|---|---|---|---|
| Extraction factuelle en deux étapes | **Opérationnelle** | `factual-extraction.prompt.ts` + `strategic-analysis.prompt.ts` + `two-stage-schema.ts`, branchés dans `AiEnrichmentService.enrichItemWithTwoStages` ; specs `factual-extraction`, `strategic-analysis`, `two-stage-flow`, `ai-enrichment.two-stage` | Le `confidence_score` LLM reste stocké sur `EnrichedItem`/`HypothesisEvaluation` (documenté comme non-conclusion, règle E1) | Conserver ; Lot 2 : garantir que seule la preuve vérifiée soutient une conclusion |
| Vérification des citations | **Opérationnelle** | `quote-verification.ts` + `common/quote-range.ts` (présence mot pour mot après normalisation contrôlée) ; localisation paragraphe/offsets/page sur `Evidence` (T-5.10) | Aucune page inventée quand l'extracteur ne pagine pas (assumé) | Conserver ; Lot 3 : exposer la localisation dans le graphe de preuves |
| Fiabilité des sources | **Opérationnelle** | `SourceRegistry` + historique + `ProjectSourceOverride` ; snapshot figé sur chaque `Evidence` (`source_registry_id`, `registry_version`, `reliability_grade`) ; source inconnue = `UNKNOWN` (0.5), jamais fiable par défaut | — | Conserver (interdiction de réécrire) ; Lot 2 : indicateurs de republication |
| Évaluation CRAAP | **Opérationnelle (V1)** | Module `qualification/craap/` complet (engine, service, controller, reviews humaines, fingerprint, profils d'actualisation) ; UI `components/craap/` + pages dédiées | Dimension « actualité » dépend des dates disponibles | Conserver (interdiction de réécrire) ; Lot 2 : relier CRAAP au corpus de preuves |
| Corroboration / indépendance | **Partielle** | `Evidence.independence_key` + regroupement des citations identiques (syndication) ; `CrossDocumentService` compte les sources indépendantes par hypothèse | Détection d'origine commune limitée à la citation identique ; pas de graphe de corroboration visible | Lot 2 : fiabiliser (republications, origines communes) ; Lot 7 : graphe de preuves |
| Analyse des contradictions | **Partielle** | `CrossDocumentService` préserve les contradictions (`contradicting_evidence`, compteurs indépendants pour/contre), jamais moyennées ; polarités SUPPORT/CONTRADICT/NEUTRAL sur `Evidence` | Pas d'explication des divergences (dates, périmètres, définitions) ni d'interface dédiée | Lot 3 : moteur de contradictions explicables |
| Tendances | **Opérationnelle** | `TrendDetectionService` (30 j vs 30 j, `TrendPoint`, seuils ±20 %) | Fenêtres fixes ; pas d'affichage systématique des volumes/limites | Lot 3 : analyse temporelle (première apparition, accélération) avec volumes affichés |
| Signaux faibles | **Opérationnelle** | `WeakSignalService` (fenêtres 14 j / 14-60 j sur 90 j, nouveauté/croissance/multi-sources/fréquence, `first_seen_at`) | Score composite interne au signal (acceptable : c'est la force du signal, pas une fusion des 4 dimensions) | Conserver ; Lot 3 : invalidation d'un signal dans le temps |
| Anomalies | **Opérationnelle** | `AnomalyDetectionService` (VOLUME_SPIKE, SENTIMENT_SHIFT, VOLUME_EXPLOSION) | — | Conserver |
| Analyse des hypothèses (QCV) | **Opérationnelle** | `qcv-status.ts` (`evaluateQcv`, fonction pure) ; `HypothesisEvaluation` (score pondéré, motif stable, preuves vérifiées/exploitables/exclues, sources indépendantes) ; config QCV par projet | Historique d'évolution par version d'analyse (`analysis_version`) mais pas de courbe dédiée | Lot 4 : vue hypothèses complète (pour/contre/neutre, lacunes, historique) |
| Criticité (risques) | **Opérationnelle** | Modèle `Risk` + `RiskHistory` append-only ; `risk-math.ts` (criticité backend P×I, niveaux) ; API `projects/:projectId/risks` (+ `risks/matrix`, `risks/thresholds`) ; page `ProjectRisksPage` | Seuils configurables déjà présents ; à vérifier en E2E (Lot 9) | Lot 5 : compléter (opportunités/menaces reliées, justifications) |
| Opportunités et menaces | **Partielle** | `StrategicInsightService` génère `Insight` catégorisés OPPORTUNITY/THREAT/RISK/ADVANTAGE avec liens preuves (`InsightEvidence`) ; `StrategicInsightsPanel` affiche une synthèse « SWOT 2×2 » | Pas de distinction hypothèse d'opportunité vs opportunité identifiée ; pas de lecture par acteur | Lot 5 : modèle opportunités/menaces explicite |
| Recommandations | **Opérationnelle** | Modèle `Recommendation` (statuts PROPOSED→VALIDATED/REJECTED→IN_PROGRESS→COMPLETED, liens preuves/risques/hypothèses) ; API dans le module `decision` ; page `ProjectDecisionsPage` | Origine LLM possible (`LLM_PROPOSED`) mais pas de garde-fou « preuve vérifiée obligatoire » côté service | Lot 5 : garde-fou backend (aucune recommandation sans preuve vérifiée) |
| Méthodes PESTEL / SWOT / Porter / benchmarking | **Absente (formellement)** | Seules mentions : libellé « SWOT 2×2 » dans `StrategicInsightsPanel`, compteur « Insights SWOT » dans `ProjectDecisionReportPage` | Aucun moteur de méthodes, aucune classification PESTEL/Porter, pas de benchmarking structuré | Lot 6 : moteur de méthodes configurables |
| Graphe des preuves | **Absente** | `GraphPage` = graphe du cadrage (Projet→Objectif→Axe→Hypothèse), pas un graphe de preuves | Corroborations/contradictions/origines communes non visualisables | Lot 7 : graphe preuves-sources-documents |
| Analyse temporelle | **Partielle** | `published_at` sur `RawItem`/`ProcessedItem` ; `WeakSignal.first_seen_at` ; fenêtres des détecteurs | Pas de date d'événement distinguée, pas de première apparition par fait, pas d'historique de tendance visible | Lot 3 |
| Interface analyste | **Partielle** | Pages existantes : synthèse, risques (matrice), décisions, insights (1113 lignes), analyse, fiabilité des sources, preuves (`EvidenceTagPanel`), revue humaine (`ProjectReviewPage`) | Pas d'espace analyste unifié naviguant fait→preuve→hypothèse→risque ; validation présente par module mais pas de vue transversale | Lot 7 : espace analyste unifié ; Lot 8 : validation transversale |
| Évaluation scientifique de la qualité | **Absente** | Aucun corpus annoté, aucune métrique précision/rappel/F1/kappa dans le code (les occurrences « precision » sont des tests d'extraction) | Impossible de présenter un score de qualité mesuré aujourd'hui | Lot 8 : corpus annoté + métriques avec dénominateurs |

## 2. Règles méthodologiques déjà respectées par le code

- **Quatre dimensions indépendantes** : fiabilité (registre backend, jamais demandée au LLM),
  pertinence (qualification + scores LLM bornés), suffisance des preuves (QCV : preuves
  vérifiées/exploitables, sources indépendantes), criticité (P×I calculé backend). Aucun
  score global ne les mélange ; la confiance LLM n'est jamais une conclusion (règle E1).
- **LLM propose → backend vérifie → analyste valide** : citations vérifiées mot pour mot,
  preuves rejetées si reformulées/inventées ; statuts de validation humaine sur risques,
  recommandations, insights, CRAAP et qualifications `REVIEW`.
- **Traçabilité** : versions d'analyse (`analysis_version`, `EnrichedItemVersion`), snapshots
  de registre, historiques append-only (`RiskHistory`, revues CRAAP/humaines), liens
  `Insight → Evidence → HypothesisEvaluation`, isolation par projet (clés composites).

## 3. Architecture analytique cible (lots suivants)

Chaîne en étapes indépendantes, réutilisant les services existants — aucun nouveau pipeline
parallèle :

- **Étape A — Contexte** : `ProjectContextService` (existant) fournit problématique, objectifs,
  axes, hypothèses, questions, périmètres, concurrents ; signalement explicite des manques.
- **Étape B — Corpus de preuves** : `Evidence` vérifiées uniquement (citation exacte,
  localisation, source, date, statut) ; une citation non vérifiée ne soutient aucune conclusion.
- **Étape C — Évaluation** : registre (fiabilité), CRAAP (qualité du contenu), qualification
  (pertinence) — trois mécanismes distincts, indicateurs déterministes backend.
- **Étape D — Croisement** : `CrossDocumentService` étendu (Lot 3) : regroupement,
  corroborations, contradictions explicables, temporalité.
- **Étape E — Hypothèses** : QCV existant (Lot 4 : présentation complète pour/contre/neutre).
- **Étape F — Risques/opportunités** : module `decision` existant (Lot 5 : garde-fous et
  opportunités/menaces explicites, criticité P×I backend inchangée).
- **Étape G — Méthodes** : moteur de méthodes configurables (Lot 6) produisant des `Insight`
  catégorisés supplémentaires, jamais des scores fusionnés.
- **Étape H — Validation et qualité** : revues humaines existantes unifiées (Lot 8) +
  corpus annoté et métriques honnêtes (dénominateurs affichés).

Gouvernance inchangée : isolation multi-tenant via `OrgAccessService`, rôles existants,
aucun LLM ne modifie une décision humaine validée.

## 4. Plan des lots (rappel du brief, ajusté à l'audit)

| Lot | Contenu | Base existante |
|---|---|---|
| 2 | Fiabilisation preuves/évaluations/corroboration (republications, origines communes, garde-fou preuves vérifiées) | `Evidence`, `SourceRegistry`, `CrossDocumentService` |
| 3 | Moteur de croisement, contradictions explicables, analyse temporelle | `CrossDocumentService`, `TrendDetectionService`, `WeakSignalService` |
| 4 | Analyse des hypothèses et intégration QCV (vue complète) | `evaluateQcv`, `HypothesisEvaluation` |
| 5 | Risques, opportunités, menaces, criticité (compléments) | Module `decision`, `StrategicInsightService` |
| 6 | Méthodes PESTEL, SWOT, Porter, benchmarking, réglementaire, technologique, prospective | `Insight` catégorisés, prompts versionnés |
| 7 | Interface analyste unifiée + graphe de preuves | Pages existantes à fédérer |
| 8 | Validation humaine transversale, historique, évaluation scientifique | Revues existantes, corpus annoté à créer |
| 9 | Tests de bout en bout (13 cas du brief §12) et harmonisation | 26 suites existantes à compléter |

## 5. Limites et points de vigilance

- `Insight.confidence` subsiste comme champ hérité : ne jamais l'afficher comme une
  probabilité de vérité (même règle que `confidence_score` LLM).
- Les seuils des détecteurs (tendances ±20 %, signaux ≥ 0.30) sont des heuristiques
  documentées, pas des mesures statistiques : l'UI doit afficher les volumes.
- Aucune métrique de qualité ne peut être annoncée avant le corpus annoté du Lot 8.
- Interdictions du brief respectées : pas de réécriture collecte/traitement/CRAAP/QCV,
  pas de modification d'`Evidence.weight`, pas de fusion des dimensions.
