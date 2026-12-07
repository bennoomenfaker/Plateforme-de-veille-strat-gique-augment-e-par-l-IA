# Audit UX / Frontend / Backend — cœur métier VeilleAI

> **Date** : 2026-12-04  
> **Mode** : local uniquement, audit lecture seule. **Aucun code applicatif modifié, aucune migration, aucune donnée modifiée, aucun commit/push.**  
> **Sources** : `BRIEF_UX_EVALUATION_COEUR_METIER_VEILLEAI.md`, code réel (`backend/src`, `frontend/src`, `backend/prisma/schema.prisma`), DB locale (`veille-db-1`, projet test `78232924-3c2b-4a02-9fa6-9c37c4dfa5d1`).

## 0. Résumé exécutif

VeilleAI dispose déjà d'une **base de preuve traçable** (Evidence + QCV + registre source) et d'un **pipeline collecte → nettoyage → enrichissement** exploitable pour des visualisations simples. En revanche, le cœur métier demandé par le brief n'est **pas encore modélisable complètement** :

- **Fiabilité source** : partielle (A–E/UNKNOWN + score). **Crédibilité information OTAN 1–6** : absente.
- **Pertinence stratégique** : partielle (score LLM global + impact hypothèse). Pas de matrice problématique/objectif/axe/hypothèse/question.
- **Niveau de preuve / indépendance** : base solide (citations vérifiées, polarité, poids, indépendance, syndication par `quote_hash`) mais pas de graphe ni statuts métier complets.
- **Bruit/redondance** : déduplication exacte uniquement (hash). Pas de groupes de similarité, pas de taux de redondance métier.
- **Criticité 5×5** : absente.
- **Questions/hypothèses** : évaluation QCV par hypothèse existante ; pas d'historique d'évaluation, pas de couverture des questions de veille.
- **Matrice de confusion / métriques ML** : absentes (aucune vérité terrain annotée).
- **Efficacité** : quelques compteurs pipeline ; pas d'indicateurs métier validés (délai qualification, fausses alertes, couverture, coût/impact décisionnel).

**Contrainte de réalité frontend** : le projet est en **React + Vite + React Router + Tailwind + Recharts + ReactFlow** (pas Next.js). Le brief cite Next.js ; l'intégration doit respecter l'architecture existante (Vite/React).

## 1. Inventaire réel (preuves)

### Frontend
- Stack : `react`, `react-router-dom`, `@tanstack/react-query`, `recharts@3.8.1`, `reactflow@11.11.4`, Tailwind (`frontend/package.json`).
- Routes/pages (`frontend/src/App.tsx`) : dashboard, projets, détail projet, raw/processed/enriched, insights, analyse, graph, alertes, admin, wizard.
- Composants réutilisables : `components/layout/Layout.tsx`, `components/Toast.tsx`, `components/ai/*`. **Aucun composant graphique métier réutilisable** (funnel/OTAN/criticité/confusion/graphe preuves).
- Pages avec graphiques : `ProjectInsightDashboardPage.tsx` (Recharts line/pie/bar), `AnalysePage.tsx` (Recharts pie/bar), `GraphPage.tsx` (ReactFlow hiérarchie Projet→Objectif→Axe→Hypothèse).

### Backend/API
- Evidence (lecture seule) : `GET /projects/:projectId/evidence`, `GET /projects/:projectId/evidence/summary` (`evidence.controller.ts/service.ts`).
- Enrichissement/analyse : `/projects/:projectId/enrich`, `/enrich/retry-failed`, `/enrichment-attempts`, `/enriched-items`, `/enrichment-stats`, `/hypothesis-evaluations` (`ai-enrichment.controller.ts`).
- Analyse/dashboard : `GET /analyse/dashboard/:id`, `/results/:id`, `/stats/:id` (`analyse.controller.ts`).
- Registre sources : `GET /source-registry`, `/source-registry/:domain`, `/projects/:projectId/override/:domain` (`source-registry.controller.ts`) ; upsert/override existent côté service DTO mais **pas exposés en controller**.
- Rapports : `GET /reports/project/:projectId/html|download`.
- Graphe : `GET /projects/graph` (hiérarchie projet, pas graphe de preuves).

### Modèles Prisma (pertinents)
- Présents : `Project`, `ProjectPerimeter`, `ProjectHypothesis`, `CollectionPlan`, `RawItem` (hash unique global), `ProcessedItem`, `EnrichedItem`, `Evidence`, `EnrichedItemVersion`, `HypothesisEvaluation`, `SourceRegistry` (+History/Override), `EnrichmentAttempt`, `WeakSignal`, `TrendPoint`, `Insight`.
- Absents : cotation OTAN 1–6 / table d'évaluation information, `DocumentQualification` (proposé P3.1, non migré), modèle criticité (probabilité/impact/horizon/type), modèle annotation/vérité terrain/confusion, groupe de similarité/redondance, historique d'évaluation d'hypothèse, lien preuve↔affirmation structuré au-delà d'Evidence.

### Données locales réelles
- Projet test : 25 raw/processed/enriched, 4 evidence (toutes `UNKNOWN`, `NEUTRAL`, vérifiées mais 0 exploitable, 4 exclues faible pertinence), 4 sources registre (A–C). Pas d'annotations, pas de criticité, pas de qualifications P3.

## 2. Matrice diagnostic (demande brief)

| Fonctionnalité | État actuel | Preuve dans le code | Limite | Amélioration nécessaire |
|---|---|---|---|---|
| Fiabilité source (A–E) | Partiellement implémentée | `SourceRegistry`/History/Override, `GRADE_SCORES`, résolution domaine, snapshot sur `Evidence` | Pas d'API write exposée; UI ne montre qu'un résumé/listing preuves; pas de gestion registre dans l'UI | Exposer lecture/gestion sécurisée; vue registre + historique; filtres par source/catégorie/officiel |
| Crédibilité information OTAN 1–6 | Absente | Aucun champ/modèle 1–6; prompt ne demande pas 1–6 | Impossible d'afficher matrice A1–F6 réelle | Ajouter modèle d'évaluation info (credibility 1–6/F/UNKNOWN, justification, preuves, date, version, évaluateur/LLM assisté) + API + migration additive |
| Cotation combinée A1–F6 | Absente | Aucun calcul/stockage | UNKNOWN/F6 non distinguables selon OTAN | Dériver combinaison à l'affichage depuis source_grade + info_credibility; jamais score moyen |
| Pertinence stratégique | Partiellement implémentée | `EnrichedItem.relevance_score`, `hypothesis_impact`; P3.1 propose `DocumentQualification` | Score global LLM opaque; pas de lien objectif/axe/question; non versionné par projet/question | P3.1 d'abord; puis score/justification par question-hypothèse-objectif, statuts explicables |
| Niveau de preuve | Partiellement implémentée | `Evidence` (claim/quote/verified/polarity/weight/relevance/source snapshot); QCV `evaluateQcv` | Pas de statut métier "corroborée/partiellement étayée/réfutée"; pas d'UI de preuve par affirmation agrégée | Définir statuts dérivés backend; endpoint agrégé par affirmation/hypothèse |
| Indépendance des sources | Partiellement implémentée | `independence_key` (domaine), `quote_hash` syndication, `countIndependenceGroups` | Syndication = citation identique seulement; pas de graphe; pas de détection "même dépêche" sémantique | Graphe preuves/relations; améliorer détection reuse (hash normalisé, URL canonique, source origin) |
| Contradictions | Partiellement implémentée | polarités SUPPORT/CONTRADICT/NEUTRAL; QCV MIXED | Pas de vue conflit par affirmation; pas de lien "contredit X" structuré | Endpoint contradictions par hypothèse/affirmation; graphe signed edges |
| Bruit/redondance | Partiellement implémentée | `RawItem.hash` unique, compte duplicates collection/upload; `quote_hash` | Pas de similarité/clustering; pas de "distinct info"; pas de taux redondance | Modèle `InformationCluster`/similarité additive; métriques avant/après qualification |
| Qualification KEEP/REVIEW/EXCLUDE | Absente (design prêt) | P3.1 audit/schema proposé, pas migré | Aucune décision persistée | Valider P3.1 puis migration P3.1 + backfill P3.2 + moteur P3.3 + API/UI P3.4 |
| Criticité 5×5 | Absente | Aucune table/champ probabilité/impact/horizon | Impossible matrice réelle | Modèle additif `RiskOpportunityAssessment` (ou équivalent) lié projet/hypothèse/signal, seuils projet configurables |
| Analyse questions de veille | Partiellement implémentée | `CollectionPlan.question`, prompt inclut question/hypothèse; evaluations par hypothèse | Pas de couverture question; pas de "suffisamment documentée"; pas de lien preuve->question explicite | Table/lien évaluation-question; API couverture questions; UI matrice question/preuve |
| Historique hypothèses | Partiellement implémentée | `EnrichedItemVersion` existe; `HypothesisEvaluation` unique par hypothèse (écrasée) | Pas d'historique d'évaluations; timeline impossible | Historiser évaluations (append-only) ou table snapshot; API timeline |
| Matrice confusion / ML | Absente | Aucune annotation/vérité terrain/endpoint | Pas de métriques calculables honnêtement | Modèle annotations + jeux (validation/test) + job calcul métriques; UI "non disponible" tant que vide |
| Efficacité informationnelle | Partiellement implémentée | compteurs raw/processed/enriched, avg relevance, jobs | Pas délai qualification, pas taux corroboration/redondance/bruit/fausses alertes | Définitions métriques backend + endpoints agrégés par période/projet |
| Efficacité décisionnelle | Absente | Aucun modèle décision/action/KPI/résultat/coût | Aucune mesure | Module ultérieur (P12+) avec mesures/estimations séparées |
| Visualisation existante | Partiellement implémentée | Recharts/ReactFlow déjà utilisés | Graphiques orientés volume/sentiment, pas cœur métier OTAN/preuves/criticité | Nouveaux composants réutilisables alimentés par endpoints dédiés |

## 3. Audit par visualisation demandée

### 3.1 Matrice OTAN A1–F6
- **Données disponibles** : `Evidence.reliability_grade` (A–E/UNKNOWN), `reliability_score`, `source_category`, `is_official`, `source_registry_id`, `registry_version`, résumé `by_grade`.
- **Provenance** : `SourceRegistryService.resolveForUrl()` au moment de l'enrichissement; snapshot dans `Evidence`; lecture `EvidenceService.list/summary`.
- **Manquant** : crédibilité information 1–6, justification cotation info, statut validation humain, lien cotation↔affirmation spécifique distinct du grade source, date/version d'évaluation OTAN complète.
- **Calculs déjà faits** : mapping grade->score (`GRADE_SCORES`), comptage par grade.
- **APIs nécessaires** : étendre `GET /projects/:projectId/evidence/summary` avec matrice `source_grade x information_credibility` + bucket `UNKNOWN`; `GET /projects/:projectId/evidence` filtre `credibility`/`source_grade`; endpoint détail cellule.
- **Composants frontend réutilisables** : `Layout`, styles cartes existants, Recharts possible mais matrice custom (CSS grid) plus adaptée; `evidenceService`.
- **Évolutions backend** : modèle additif `InformationAssessment` ou extension `Evidence` (prudence: Evidence = preuve citée; OTAN info peut viser une affirmation). Préférer entité `ClaimAssessment`/`InformationEvaluation` liée evidence/hypothesis/project avec `source_reliability` + `information_credibility` + justification + evaluator + status.

### 3.2 Pertinence stratégique (matrice objectifs/axes/hypothèses/questions)
- **Données disponibles** : structure projet (`objectives/axes/hypotheses/collection_plans.question`), `EnrichedItem.relevance_score`, `hypothesis_impact`, `HypothesisEvaluation`.
- **Provenance** : `projectsService.getById`, prompt enrichissement (`question`, `hypothesis`, `perimeters`), `analyse.service`.
- **Manquant** : score/label de pertinence par lien question/hypothèse/objectif, justification, nouveauté/valeur ajoutée, couverture question, statut "suffisamment documentée".
- **Calculs déjà faits** : moyenne relevance globale, impact counts.
- **APIs nécessaires** : `GET /projects/:id/watch-coverage` (questions avec nb preuves exploitables/indépendantes/statut couverture), `GET /projects/:id/relevance-matrix`.
- **Frontend réutilisable** : tables/accordéons existants `ProjectDetailPage`, fetch `projectsService`/`aiEnrichmentService`.
- **Backend** : persister lien evidence/enriched_item -> question/plan; règles couverture (seuils configurables projet, pas codés en dur UI).

### 3.3 Niveau de preuve et graphe des relations
- **Données disponibles** : Evidence claim/quote/polarity/verified/weight/relevance/independence_key/quote_hash/source_url/source snapshot; processed item metadata.
- **Provenance** : `ai-enrichment.service` extraction+vérification citation; `evidence.service`.
- **Manquant** : type de relation explicite (reprend/contredit/confirme), regroupement par affirmation, source origin vs relais, statut corroborée/réfutée.
- **Calculs déjà faits** : vérification quote mot pour mot, exclusion pertinence, indépendance/syndication.
- **APIs nécessaires** : `GET /projects/:id/evidence-graph` (nodes: claim/source/document/evidence; edges: cites/supports/contradicts/repeats), `GET /projects/:id/evidence-groups`.
- **Frontend réutilisable** : `reactflow` déjà installé (`GraphPage` à réutiliser comme pattern, pas réécrire).
- **Backend** : service d'agrégation graphe; normalisation source/origin; modèle relation additive si nécessaire.

### 3.4 Détection bruit/redondance
- **Données disponibles** : `RawItem.hash` unique, `CollectionJob.logs` duplicates, upload duplicate flag, `source_url/article_url`.
- **Provenance** : `collection.manager`, `upload.service`.
- **Manquant** : quasi-doublons, groupes similaires, "déjà connu", "sans lien question", nb informations distinctes, valeur ajoutée.
- **Calculs déjà faits** : dédup exact à l'ingestion.
- **APIs nécessaires** : `GET /projects/:id/noise-metrics`, `GET /projects/:id/duplicate-groups`.
- **Frontend** : bar chart avant/après (Recharts), table groupes.
- **Backend** : stratégie de clustering (hash normalisé contenu, similarité titre+empreinte, provenance). Aucune suppression source.

### 3.5 Matrice de criticité 5×5
- **Données disponibles** : aucune structure criticité. Seulement `sentiment`, `hypothesis_impact`.
- **Provenance** : LLM enrichissement.
- **Manquant** : probabilité, impact, score, horizon, justification, type menace/opportunité/risque, statut validation, seuils configurables.
- **Calculs déjà faits** : aucun.
- **APIs nécessaires** : CRUD/lecture `criticality-assessments` par projet + résumé matrice 5×5 + seuils config projet.
- **Frontend** : matrice CSS grid 5×5 + panneau détail; pas de seuil codé en dur.
- **Backend** : modèle additif versionné; seuils dans config projet (JSON) ou table dédiée; validation humaine.

### 3.6 Hypothèses/questions de veille
- **Données disponibles** : hypothèses/évals QCV, raisons, compteurs preuves, insights.
- **Provenance** : `HypothesisEvaluation`, `hypothesis-insight.service`, `analyse.service`.
- **Manquant** : historique des évaluations, timeline, couverture questions, lien preuve récente->changement.
- **Calculs déjà faits** : QCV actuel, insight textuel.
- **APIs nécessaires** : `GET /hypotheses/:id/evaluation-history`, `GET /projects/:id/questions-coverage`.
- **Frontend** : réutiliser cartes hypothèses; ajouter timeline (Recharts/liste).
- **Backend** : rendre `HypothesisEvaluation` append-only ou ajouter `HypothesisEvaluationSnapshot`.

### 3.7 Matrice de confusion / performance système
- **Données disponibles** : aucune annotation/vérité terrain.
- **Provenance** : néant.
- **Manquant** : labels humains, prédictions figées, dataset split, métriques.
- **Calculs déjà faits** : aucun.
- **APIs nécessaires** : `/projects/:id/evaluation-datasets`, `/.../annotations`, `/.../model-metrics`.
- **Frontend** : composant `ConfusionMatrix` + `ClassificationMetrics` avec état "Évaluation non disponible" par défaut.
- **Backend** : modèle annotation (référence humaine) séparé des données de prod; calcul métriques à la demande; jamais mélanger train/test.

### 3.8 Efficacité informationnelle
- **Données disponibles** : total raw/processed/enriched, avg relevance, pending, attempts, jobs.
- **Provenance** : `processing.service`, `ai-enrichment.service`, `analyse.service`.
- **Manquant** : délai moyen qualification, taux corroboration, taux redondance/bruit, taux exploitables validé, couverture questions, fausses alertes.
- **APIs nécessaires** : `GET /projects/:id/efficiency-metrics?period=`.
- **Frontend** : KPI cards + séries temporelles, avec labels "mesuré / indisponible".
- **Backend** : formules documentées, calculs SQL/prisma déterministes.

## 4. Proposition UX/UI (structure cible)

> Respecter l'existant Vite/React. Ne pas réécrire les pages fonctionnelles. Ajouter une section "Évaluation & analyse" par projet.

### Navigation proposée (par projet)
1. **Vue d'ensemble** (existant `insights`) : funnel pipeline réel + décisions qualification (quand P3 dispo) + qualité info.
2. **Qualification** (future P3.4/P7) : KEEP/REVIEW/EXCLUDE, raisons, filtres, avant/après.
3. **Fiabilité & preuves** : matrice OTAN (source A–F / crédibilité 1–6) + répartitions séparées + graphe preuves + liste preuves.
4. **Pertinence stratégique** : matrice question/objectif/axe/hypothèse + couverture questions.
5. **Bruit & redondance** : doublons/groupes/distinct/non lié/nouvelle preuve.
6. **Criticité & signaux** : matrice 5×5 menaces/opportunités/risques + signaux/tendances.
7. **Questions & hypothèses** : état hypothèses, preuves pour/contre, timeline, suffisance.
8. **Performance modèles** : confusion matrix, précision/rappel/F1, ROC/PR (si données). État vide pédagogique par défaut.
9. **Efficacité veille** : indicateurs info + décisionnels, mesuré vs estimé.

### Règles visuelles (non négociables)
- Couleurs sémantiques fixes par dimension : **fiabilité** (bleu/gris), **crédibilité** (violet), **pertinence** (cyan), **preuve/QCV** (vert/ambre/rouge neutre), **criticité** (échelle risque configurable). Jamais un seul score global.
- Chaque carte/graphique : titre, question métier, définition, source de donnée, période, état vide.
- `UNKNOWN` toujours visible et distinct.
- Confusion matrix isolée dans "Performance modèles", libellée "vérité terrain annotée".

### Composants à créer (après audit/proposition validée)
Priorité prototype (données démo étiquetées) : `NatoReliabilityMatrix`, `CriticalityMatrix`, `ConfusionMatrix`.
Ensuite : `EvidenceRelationshipGraph` (ReactFlow), `InformationProcessingFunnel`, `QualificationDistributionChart`, `StrategicRelevanceMatrix`, `HypothesisEvidencePanel`, `HypothesisEvolutionTimeline`, `WatchEfficiencyDashboard`.

## 5. Écarts backend/API à combler (ordonnés)

| Priorité | Évolution | Type | Dépendance |
|---|---|---|---|
| B1 | Finaliser P3 (qualification multi-projets) | modèles/API/UI | validation P3.1 |
| B2 | Modèle évaluation OTAN info (1–6) lié affirmation/preuve/projet | Prisma additif | B1 utile pour périmètre projet |
| B3 | API résumé OTAN (`grade x credibility`, UNKNOWN séparé) | endpoint | B2 |
| B4 | Graphe preuves/relations (nodes/edges) | endpoint agrégation | Evidence existant |
| B5 | Historique évaluations hypothèses (append-only) | modèle/API | HypothesisEvaluation existant |
| B6 | Couverture questions de veille | endpoint agrégation | CollectionPlan + Evidence + P3 |
| B7 | Groupes redondance/similarité | modèle/service | Raw/Processed existants |
| B8 | Criticité 5×5 + seuils projet | modèle/API config | P3/config projet |
| B9 | Annotations vérité terrain + métriques confusion | modèle/API | aucun (mais jeu humain requis) |
| B10 | Efficacité info/décision | endpoints métriques | B1/B6/B8 selon indicateur |

## 6. Plan d'intégration coordonné (moteur / API / frontend)

### Phase A — cadrage (fait partiellement)
- Audit réel (ce document). Pas de code.

### Phase B — fondations moteur (backend, additif)
1. **P3.1→P3.4** (déjà planifié) : qualification KEEP/REVIEW/EXCLUDE, traçable, multi-projets. Prérequis au bruit/pertinence par projet.
2. **OTAN info** : ajouter crédibilité 1–6 (ou F/UNKNOWN) séparée de fiabilité source A–F. Ne pas fusionner avec `reliability_grade`.
3. **Historique hypothèses** : snapshots append-only.
4. **Criticité** : modèle séparé (probabilité, impact, horizon, type, justification, statut validation, version).

### Phase C — contrats API (DTO stables avant UI)
- Définir DTO TypeScript/Swagger pour : matrice OTAN, résumé preuve, graphe preuves, couverture questions, matrice criticité, métriques efficacité, métriques classification.
- Règle : frontend consomme DTO; pas de calcul métier caché côté UI.

### Phase D — prototypes frontend (données démo étiquetées)
- Construire `NatoReliabilityMatrix`, `CriticalityMatrix`, `ConfusionMatrix` avec fixtures **explicitement "DÉMO"**.
- États : loading/empty/error/data; tooltips définitions; clic détail.

### Phase E — branchement réel
- Connecter d'abord les vues déjà supportées par données réelles : résumé preuves/QCV, pipeline, hypothèses.
- OTAN/criticité/confusion passent en "données indisponibles" tant que B2/B8/B9 non livrés.

### Phase F — vérification
- TS (`backend`/`frontend`), tests ciblés, responsive, filtres projet/période, aucun faux résultat, accessibilité clavier/contraste.

## 7. Retour P3.1 (pré-validation)

Le schéma P3.1 proposé est **compatible et nécessaire** pour la qualification/pertinence par projet, mais **insuffisant** pour tout le brief :
- Couvre : `ProjectKeyword`, extension `ProjectPerimeter`, `Competitor`, `DocumentQualification` append-only, config versionnée. Bonnes bases anti-doublon.
- Ne couvre pas : crédibilité OTAN 1–6, criticité 5×5, graphe relations, annotations confusion, groupes redondance, historique évaluations hypothèses.
- Point d'attention confirmé : `RawItem.hash` unique global limite le test multi-projets sur même article ingéré (contournement test: deux `ProcessedItem`/contenus identiques ou évolution ingestion ultérieure). P3.1 ne doit pas toucher à cette contrainte.

**Avis audit** : valider P3.1 comme fondation qualification, puis ajouter les modèles manquants par migrations additives séparées (OTAN info, criticité, historique éval, annotation ML), chacun avec audit+données+sauvegarde.

## 8. Limites de cet audit
- Audit statique + DB locale de test (1 projet, 4 preuves UNKNOWN) : pas représentatif d'un usage multi-projets réel.
- Pas d'exécution E2E UI navigateur dans cet audit.
- Les métriques "efficacité" et "confusion" ne peuvent pas être honnêtement affichées sans données de référence/résultats réels.
