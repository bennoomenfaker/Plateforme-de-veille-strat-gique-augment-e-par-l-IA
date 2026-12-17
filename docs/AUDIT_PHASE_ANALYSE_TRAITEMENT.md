# Audit de la phase analyse et traitement de l'information — VeilleAI

> **Date** : 2026-12-15
> **Objet** : établir l'état **réel** de la phase analyse/traitement après les Lots 1, 2 et 3,
> distinguer ce qui existe, ce qui est branché, exposé, testé, visible à l'écran et ce qui
> n'existe que dans la documentation ; vérifier si VeilleAI sait aujourd'hui **analyser** une
> information, **la mesurer** et **détecter des signaux**, puis proposer la méthode et
> l'architecture analytique cible.
> **Statut** : audit et proposition uniquement. Aucun code applicatif modifié, aucune migration,
> aucune dépendance ajoutée, aucun accès production. Le Lot 3 a été commité avant cet audit
> (`61e77e8`), conformément à la demande ; les présents livrables ne sont pas commités.
> **Méthode** : lecture du dépôt (schéma Prisma, modules backend, controllers, tests,
> frontend, `package.json`) et des documents obligatoires. Les tests et les bases n'ont **pas**
> été rejoués pendant cet audit ; les résultats de tests cités proviennent des rapports de
> validation des Lots 1, 2 et 3.

---

## 0. Documents obligatoires consultés

| Document | Présent | Constat |
|---|---|---|
| `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` | oui | Référentiel métier ; antérieur à la qualification branchée et au bruit |
| `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` | oui | Mis à jour Lot 3 ; sa cartographie modules (§2) et son flux (§3) restent partiellement périmés (qualification encore décrite « ❌ aucun controller », `DocumentQualification` « jamais écrit ») |
| `docs/AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md` | oui | Daté 2026-12-05 : constats historiques, plusieurs corrigés depuis (T-5.9, T-5.11, bruit T-6.2, qualification) |
| `docs/ETAT_AVANCEMENT_VEILLEAI.md` | oui | Suivi canonique `CH-x` / `T-x.y` ; marque `T-5.8` CRAAP, `T-6.3`, `T-6.4`, `T-6.6`, `T-7.1` en `TODO` |
| `docs/FONCTIONNEL_VEILLEAI.md` | oui | Mis à jour Lot 3 |
| `docs/ROADMAP_ANALYSE_SCIENTIFIQUE_VEILLEAI.md` | oui | Document historique ; reste valable sur le fond scientifique |
| `docs/METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md` | oui | Définit les dimensions séparées ; décrit un état 2026-12-05 |
| `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` | oui | Convention : « le LLM propose, le backend vérifie, l'analyste valide » |
| `docs/FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md` | oui | Inventaire des formules ; plusieurs formules y sont encore marquées ❌ alors qu'elles existent désormais (qualification, bruit) |
| `docs/ROADMAP_GLOBALE_VEILLEAI.md` | oui | Référence canonique des jalons et des IDs `T-x.y` |
| `docs/VALIDATION_LOT1_CYCLE_AUTOMATIQUE.md`, `VALIDATION_LOT1_1_CONCURRENCE.md`, `VALIDATION_LOT2_STOCKAGE_EXTRACTION.md`, `VALIDATION_LOT3_QUALITE_NETTOYAGE.md` | oui | Rapports de validation des Lots 1 à 3 |

**Point de vigilance documentaire** : aucun document obligatoire ne manque, mais plusieurs
décrivent l'état du 2026-12-05 et contredisent le code actuel (qualification branchée, bruit
mesuré, prompts à deux étages validés, registre de sources utilisé pour pondérer les preuves).
Cet audit retient **le code** comme source de vérité. Les documents existants n'ont pas été
modifiés.

**Niveaux de maturité utilisés** (demande §2) :
`NON IMPLÉMENTÉE` · `IMPLÉMENTÉE MAIS NON INTÉGRÉE` · `INTÉGRÉE AU PIPELINE` ·
`TESTÉE EN UNITAIRE` · `TESTÉE EN INTÉGRATION` · `VALIDÉE FONCTIONNELLEMENT` ·
`ACCESSIBLE DANS L'INTERFACE`.

---

## 1. État réel de la phase analyse et traitement

### 1.1 La chaîne réellement en place

```
Collecte (RSS / WEB / PDF-URL / PDF-upload)
   └─▶ RawItem  (dédup par projet, dates normalisées, métadonnées Lot 3)
         └─▶ ProcessingService  (nettoyage versionné, langue, qualité, quasi-doublon, publicité,
              index de paragraphes, puis QualificationService automatique)
               └─▶ ProcessedItem + DocumentQualification (KEEP / REVIEW / EXCLUDE, append-only)
                     └─▶ AiEnrichmentService (appel manuel)
                          ├─ Prompt 1 : extraction factuelle + citations exactes
                          ├─ vérification backend des citations (mot pour mot)
                          ├─ Prompt 2 : analyse stratégique sur les seuls faits vérifiés
                          ├─ EnrichedItem (+ EnrichedItemVersion si ré-enrichissement)
                          ├─ Evidence (citation vérifiée, polarité, poids, fiabilité, offsets)
                          └─ HypothesisEvaluation (QCV pondéré + indépendance)
                               └─ InsightEngine (appel manuel) : tendances, signaux faibles,
                                    anomalies, insights d'hypothèse
                                     └─ Alertes (cron horaire) · Rapport HTML · Dashboards
```

### 1.2 Ce qui est branché automatiquement, et ce qui ne l'est pas

| Étage | Déclencheur réel | Fichier |
|---|---|---|
| Collecte | `@Cron(EVERY_HOUR)` et `POST /collection-plans/:id/run` | `scheduler.service.ts`, `collection.manager.ts` |
| Traitement + qualification | rattrapage `@Cron('30 * * * *')` ; endpoints `POST /projects/:id/process`, `POST /collection-plans/:id/process` | `processing.service.ts` (`qualifyPersistedItem` après persistance) |
| Enrichissement IA | **manuel uniquement** : `POST /projects/:projectId/enrich`, `POST /projects/:projectId/enrich/retry-failed`, `POST /collection-plans/:planId/enrich` | `ai-enrichment.controller.ts` |
| Preuves / QCV | pendant l'enrichissement | `ai-enrichment.service.ts` (`saveEvidence`, `updateHypothesisEvaluation`) |
| Insights / tendances / signaux / anomalies | **manuel uniquement** : `POST /insight-engine/*/detect|generate/:projectId` | `insight-engine.controller.ts` |
| Alertes | `@Cron(EVERY_HOUR)`, seuils fixes | `alertes.service.ts` |
| Rapport HTML | `GET /reports/project/:projectId/html` (à la demande) | `reports.service.ts` |

**Aucun orchestrateur** ne chaîne collecte → traitement → qualification → enrichissement →
insights. Un projet collecte et se qualifie tout seul ; il ne s'analyse pas tout seul.

### 1.3 Schéma Prisma — modèles réellement présents

Existent : `RawItem`, `ProcessedItem`, `EnrichedItem`, `EnrichedItemVersion`, `Evidence`,
`HypothesisEvaluation`, `SourceRegistry`, `SourceRegistryHistory`, `ProjectSourceOverride`,
`ProjectObjective`, `ProjectAxis`, `ProjectHypothesis`, `CollectionPlan` (porte la question de
veille), `ProjectKeyword`, `Competitor`, `ProjectPerimeter`, `DocumentQualification`,
`ProjectTagDefinition`, `InformationTag`, `WeakSignal`, `TrendPoint`, `Insight`, `Alert`,
`EnrichmentAttempt`, `AiEnrichmentJob`, `ProcessingJob`.

Absents du schéma : `CraapEvaluation`, `StrategicSignal`, `SignalEvidence`, `Risk`,
`Recommendation`, `ProjectQuestion`, `ObjectiveSmartEvaluation`, `Annotation`, `EvaluationRun`
ou tout équivalent pour un corpus de référence. `InformationTag` et `ProjectTagDefinition`
existent (migration T-5.10 appliquée en local).

### 1.4 Points constatés dans le code (faits vérifiés)

1. **L'enrichissement n'applique pas la décision de qualification.** `enrichProject` sélectionne
   tous les `ProcessedItem` du projet (ou d'un ensemble d'IDs), sans filtrer sur
   `DocumentQualification.decision = KEEP`. Un document `EXCLUDE` peut donc être envoyé au LLM
   et produire des preuves.
2. **Les tags ne sont pas produits par le pipeline.** `TaggingService` (`proposeTags`,
   `seedSystemDefinitions`) n'est appelé par aucun service ; seuls les endpoints
   `POST /projects/:projectId/evidences/:evidenceId/tags` et les définitions sont exposés.
   L'interface n'affiche que la gestion des définitions (`ProjectTagDefinitionsPage.tsx`).
3. **La force du signal, l'orientation et l'objectif stratégique ne sont pas calculés par le
   backend analytique.** L'étage 2 peut proposer `opportunities`, `threats`, `risks`,
   `advantages`, `recommendations` dans `raw_response`, mais ils ne sont ni éclatés en modèles,
   ni mesurés, ni affichés ; seul `sentiment` et `hypothesis_impact` remontent dans
   `EnrichedItem`.
4. **Le signal faible actuel est lexical et non stratégique** : `WeakSignalService` agrège des
   entités/thèmes issus des `entities` et `topics` LLM sur 90 jours.
   Bugs encore présents : `entityType` forcé à `TOPIC`, `allItemIds` remplit des timestamps ISO,
   `deleteMany` + `createMany` efface l'historique à chaque détection.
5. **Aucune déduplication des analyses** : `force=false` ignore un article déjà enrichi (peu
   importe que le contenu, la configuration ou le prompt aient changé) ; `force=true` ré-enrichit
   tout sans comparaison de version. Aucun cache par empreinte de contenu + version de prompt +
   version de configuration.
6. **`relevance_score` est unique et documentaire**, produit par le LLM (0–1, validé en plage),
   puis copié sur chaque `Evidence.relevance`. Il n'y a pas de pertinence par fait, ni par
   objectif/axe/hypothèse/question.
7. **Le QCV est réel et déterministe sur ses entrées** (`E = Σ(w·p)/Σw`, indépendance par
   union-find domaine + `quote_hash`, statuts et motifs stables), mais ses entrées sont
   semi-déterministes (`relevance` LLM) et ses seuils `0.4 / 0.1 / −0.4` sont en dur.
8. **`AnalyseService`** : dashboards réels, mais `analyseProject` est un stub (`analysed: 0`) et
   `detectSentiment`, `detectTrend`, `extractKeywords` sont du code mort.
9. **`AiCopilotController`** protège par `JwtAuthGuard` mais n'appelle pas `OrgAccessService` et
   ne valide pas ses sorties par schéma.
10. **`EtlService` legacy** (`RawData`, `WatchResult`) coexiste toujours, cron commenté.
11. **Les alertes** utilisent des seuils fixes (`relevance_score ≥ 0.8`, `≥ 0.6` + `SUPPORTED`,
    `CONTRADICTED`), sans criticité, sans sévérité ni configuration projet.
12. **Le bruit** (T-6.2) est implémenté, exposé (`GET /projects/:projectId/noise-stats`), testé
    (unitaire, controller, intégration) et visible (`ProjectNoisePage.tsx`). Sa formule est
    celle des **documents inutiles sur documents vus**, pas la « précision analytique » demandée.

---

## 2. Fonctionnalités existantes et réellement opérationnelles

| Fonctionnalité | Niveau réel | Preuve (fichier) |
|---|---|---|
| Collecte RSS/WEB/PDF/upload, dédup par projet | INTÉGRÉE AU PIPELINE, TESTÉE EN INTÉGRATION, ACCESSIBLE UI | `collection-engine/*`, tests collecte, `ProjectRawItemsPage.tsx` |
| Traitement qualité (nettoyage, langue, qualité, quasi-doublon, pub, paragraphes) | INTÉGRÉE AU PIPELINE, TESTÉE (unitaire + intégration), ACCESSIBLE UI | `processing/*`, `ProcessingService`, `ProjectProcessedItemsPage.tsx` |
| Qualification KEEP/REVIEW/EXCLUDE persistée et automatique | INTÉGRÉE AU PIPELINE, TESTÉE EN INTÉGRATION, ACCESSIBLE UI | `processing.service.ts` (`qualifyPersistedItem`), `qualification/*`, `ProjectQualificationsPage.tsx` |
| Registre de sources A–E, justifications, versions, overrides projet | INTÉGRÉE AU PIPELINE (fiabilité des preuves), TESTÉE EN UNITAIRE, ACCESSIBLE UI | `source-registry.service.ts`, `ProjectSourceReliabilityPage.tsx`, `ai-enrichment.service.ts::saveEvidence` |
| Enrichissement à deux étages avec contexte projet | INTÉGRÉE AU PIPELINE (déclenchement manuel), TESTÉE EN UNITAIRE (8 suites), ACCESSIBLE UI | `ai-enrichment.service.ts`, `two-stage-schema.ts`, prompts v3.0, `ProjectEnrichedItemsPage.tsx` |
| Preuves vérifiées (citation exacte + offsets + snapshot registre) | INTÉGRÉE AU PIPELINE, TESTÉE, ACCESSIBLE UI (lecture) | `Evidence`, `evidence.service.ts`, `ProjectInsightDashboardPage.tsx` |
| QCV pondéré + indépendance + motifs | INTÉGRÉE AU PIPELINE, TESTÉE EN UNITAIRE, ACCESSIBLE UI | `qcv-status.ts`, `HypothesisEvaluation`, `AnalysePage.tsx` |
| Tendances, anomalies, insights, signaux faibles | IMPLÉMENTÉS, TESTÉS PARTIELLEMENT (hypothesis-insight), ACCESSIBLES UI, mais **non automatisés** et buggés pour les signaux faibles | `insight-engine/*`, `DashboardPage.tsx` |
| Bruit par projet / plan / période | INTÉGRÉ AU PIPELINE DE LECTURE, TESTÉ UNITAIRE + INTÉGRATION, ACCESSIBLE UI | `noise/*`, `ProjectNoisePage.tsx` |
| Alertes | INTÉGRÉES (cron horaire), ACCESSIBLES UI, seuils fixes | `alertes.service.ts`, `AlertesPage.tsx` |
| Rapport HTML | IMPLÉMENTÉ, ACCESSIBLE UI | `reports.service.ts` |
| Étiquettes multi-dimensions (stockage + règles) | IMPLÉMENTÉ MAIS NON INTÉGRÉ AU PIPELINE ; UI limitée aux définitions | `qualification/tagging/*`, `ProjectTagDefinitionsPage.tsx` |
| Extraction factuelle structurée (faits, citations, limites) | STOCKÉE dans `EnrichedItem.raw_response` uniquement ; pas de modèle, pas d'API dédiée, pas d'UI | `two-stage-schema.ts`, `ai-enrichment.service.ts` |
| CRAAP / Admiralty | NON IMPLÉMENTÉE | — |
| Criticité P×I, matrice 5×5, `Risk` | NON IMPLÉMENTÉE | — |
| Importance, nouveauté (hors sous-score signal faible), urgence | NON IMPLÉMENTÉES comme indicateurs dédiés | — |
| Orientation stratégique expliquée et persistée | NON IMPLÉMENTÉE (texte LLM brut dans `raw_response`) | — |
| Précision / rappel / F1 / kappa, corpus de référence | NON IMPLÉMENTÉS | — |
| Validation humaine formalisée (statuts de revue, workflow) | PARTIELLE : étiquettes `validated` + `REVIEW_STATUS`, aucune validation d'analyse | `tag-rules.ts`, `InformationTag` |
| Orchestration / reprise / historique des analyses | PARTIELLE : `EnrichmentAttempt`, `AiEnrichmentJob`, `EnrichedItemVersion` ; pas de workflow multi-étapes | `ai-enrichment.service.ts` |

---

## 3. Fonctionnalités manquantes ou non intégrées

### 3.1 Manquantes (aucun code)
- Extraction des **faits élémentaires** comme entité persistée et requêtable (acteur, action,
  objet, date, chiffre, preuve liée).
- Pertinence **multi-niveaux** (projet, objectif, axe, hypothèse, question, fait/passage).
- CRAAP (contenu) et cotation croisée type Admiralty (source × information).
- Indicateurs **nouveauté**, **importance stratégique**, **urgence**.
- **Force du signal** stratégique (faible / moyen / fort) distincte de la pertinence et de la
  fiabilité, avec cycle de vie dans le temps.
- **Orientation stratégique** multiple (opportunité, menace, avantage, faiblesse, risque,
  événement, tendance, rupture, mouvement concurrentiel) rattachée à des preuves.
- **Criticité** `P × I` (matrice 5×5), `Risk`, `Recommendation`.
- **Corpus de référence annoté**, précision/rappel/F1, taux de faux positifs/négatifs,
  accord inter-annotateurs, taux de corroboration.
- **Orchestrateur analytique** avec reprise, versions, idempotence, historique d'évaluation.

### 3.2 Présentes mais non intégrées ou incomplètes
- `TaggingService` / `InformationTag` : jamais alimentés par le pipeline (pas d'appel depuis
  `ai-enrichment` ou `insight-engine`) ; aucune UI d'étiquette sur une preuve.
- `WeakSignal` : historique détruit, typage incorrect, pas de stratégie de cycle de vie.
- Opportunités / menaces / risques / recommandations de l'étage 2 : produits textuellement mais
  jamais exploités.
- Validation de qualification dans l'enrichissement : non appliquée.
- `analyseProject` : stub.
- Copilote : routes sans contrôle d'appartenance projet et sans validation de sortie.

---

## 4. Qualification documentaire et analyse stratégique : la frontière

| | Qualification documentaire (existant) | Analyse stratégique (à construire) |
|---|---|---|
| Question | « Ce document doit-il entrer dans le périmètre de veille ? » | « Que dit ce document, que vaut ce qu'il dit, et qu'implique-t-il ? » |
| Unité | `ProcessedItem` (document) | `Evidence` / fait extrait, puis signal |
| Décision | `KEEP` / `REVIEW` / `EXCLUDE` + `geo_decision` | jugements séparés : pertinence, crédibilité, nouveauté, force, orientation, criticité |
| Entrées | mots-clés `ProjectKeyword`, concurrents, périmètres, règles projet | décisions `KEEP/REVIEW`, contexte projet, faits vérifiés, registre de sources, historique |
| Nature | déterministe, reproductible (`config_hash`) | semi-déterministe : LLM propose, backend vérifie/calcule, analyste valide |
| Sortie | `DocumentQualification` append-only | `CraapEvaluation`, `StrategicSignal`, `Risk`, `Recommendation` (cibles) |

**Conclusion clé** : être `KEEP` et rattaché à une question ou une hypothèse **ne signifie
pas** être important, fiable, nouveau, corroboré ou critique. La qualification répond à
l'entrée du pipeline ; elle ne répond à aucune des 11 questions de l'analyse (§5 ci-dessous).
Aujourd'hui, VeilleAI sait **filtrer** et **résumer** ; il ne sait pas encore **mesurer** ni
**interpréter de façon contrôlée**.

---

## 5. Que signifie « analyser une information » dans VeilleAI

### 5.1 Définition fonctionnelle proposée

> **Analyser une information**, dans VeilleAI, c'est extraire d'un document qualifié les
> **faits élémentaires** qu'il contient, les rattacher à des **preuves textuelles vérifiées**
> et au cadrage du projet (objectif, axe, hypothèse, question), puis produire des **évaluations
> séparées et justifiées** (pertinence, crédibilité, nouveauté, corroboration, importance,
> urgence), en déduire une **orientation stratégique** et une **force de signal**, calculer une
> **criticité** uniquement lorsqu'un risque est identifié, et soumettre le résultat à
> validation humaine. Une analyse est **explicable** (chaque affirmation renvoie à une preuve)
> et **traçable** (version de méthode, de prompt, de registre, de configuration, modèle utilisé).

### 5.2 Réponse aux onze questions — état actuel et réponse cible

| # | Question | Existe aujourd'hui ? | Réponse cible |
|---|---|---|---|
| 1 | Que dit réellement cette information ? | Partiel : `summary` factuel et `analysis.summary` dans `EnrichedItem` | `Fact` + `Evidence` structurés et affichables par fait |
| 2 | Quel fait précis contient-elle ? | Non : faits dans `raw_response` seulement | Table de faits reliée à la citation et au paragraphe |
| 3 | Qui est l'acteur concerné ? | Partiel : `entities`/`actors` en tableaux JSON non normalisés | Acteur normalisé (référentiel concurrents/périmètres quand disponible) |
| 4 | Quel événement ou changement est observé ? | Non dédié | Type d'événement + `event_date` + description |
| 5 | À quelle question de veille répond-elle ? | Oui au niveau plan (`CollectionPlan.question`), via `hypothesisId`/`questionId` du contexte | Rattachement explicite fait/question, côté API et UI |
| 6 | Quelle hypothèse soutient-elle ou contredit-elle ? | Oui : polarité `SUPPORT`/`CONTRADICT`/`NEUTRAL` et QCV | Conservé et complété par des preuves par fait |
| 7 | Est-elle nouvelle ou déjà connue ? | Non (sauf sous-score `novelty` du signal faible) | Score de nouveauté + comparaison aux faits/évidences antérieurs |
| 8 | A-t-elle des conséquences stratégiques ? | Partiel : `consequences` textuelles non persistées à part | Importance stratégique évaluée et justifiée (échelle 1–5) |
| 9 | Opportunité, menace ou les deux ? | Partiel : listes textuelles de l'étage 2 non exploitées | Orientations multiples persistées, chacune liée à des preuves |
| 10 | Signal faible, moyen ou fort ? | Non : seul un score heuristique de thème existe | `signal_strength` FAIBLE/MOYEN/FORT avec critères et historique |
| 11 | Surveiller, approfondir ou alerter ? | Partiel : alertes à seuils fixes | Recommandation d'action (`SURVEILLER`, `APPROFONDIR`, `ALERTER`, `AUCUNE`) + règles/validation |

### 5.3 Processus analytique cible (explicable et traçable)

1. **Sélection** : document `KEEP` (ou `REVIEW` validé par un analyste), non déjà analysé à la
   même version.
2. **Extraction factuelle** (existant, à structurer) : faits, acteurs, dates, chiffres, limites.
3. **Vérification des preuves** (existant) : citation exacte, offsets, paragraphe.
4. **Rattachement** : objectifs, axes, hypothèses, questions (identifiants du contexte validés).
5. **Évaluation par fait** : pertinence, CRAAP contenu, nouveauté.
6. **Évaluation agrégée** : corroboration et indépendance, importance, urgence.
7. **Interprétation** : orientations multiples avec arguments favorables/défavorables.
8. **Classification du signal** : force, avec motif et niveau d'incertitude.
9. **Criticité** : uniquement pour un risque identifié et coté.
10. **Validation humaine** : accepter, corriger, rejeter, demander une pièce manquante.
11. **Exploitation** : connaissance stratégique, recommandation, alerte, rapport.

Chaque étape reçoit une **entrée JSON**, produit une **sortie JSON validée**, stocke sa
**version** et peut être **rejouée seule** sans refaire les étapes précédentes.

---

## 6. Méthode recommandée pour mesurer la pertinence

### 6.1 Principe

La pertinence est un **vecteur de scores séparés**, jamais un score unique opaque. Chaque score
est exprimé sur 100 pour la lecture, mais **stocké avec ses sous-scores et ses justifications**.
Échelles élémentaires : 0 = aucun lien, 1–2 = lien très faible, 3 = lien indirect, 4 = lien
clair, 5 = lien direct et central (par critère).

### 6.2 Niveaux d'évaluation

| Niveau | Objet | Critères (échelle 1–5) | Pondération proposée | Seuils indicatifs |
|---|---|---|---|---|
| Projet | document / fait | lien avec la problématique, le type de veille, les périmètres, les mots-clés métier | 25 % | < 40 rejeté, 40–59 faible, 60–74 utile, ≥ 75 central |
| Objectif | fait | contribution à l'objectif, priorité de l'objectif (`priority`) | 20 % | idem |
| Axe | fait | contribution à l'axe, priorité de l'axe | 15 % | idem |
| Hypothèse | fait | capacité à confirmer/infirmer l'hypothèse (polarité), pertinence du lien | 20 % | idem |
| Question clé (QCV) | fait | réponse directe à la question du plan, précision de la réponse | 10 % | idem |
| Fait / passage | unité extraite | autosuffisance du passage, présence d'éléments concrets (acteur, date, chiffre), absence de hors-sujet | 10 % | < 50 : fait non exploitable seul |

Formule proposée pour un lien à un niveau :
`score_niveau = 20 × Σ(poids_critère × note_critère) / Σ(poids_critère)` (donc 20 à 100 si toutes
les notes sont ≥ 1, 0 si aucun lien). Les pondérations par niveau et par critère sont
**paramétrables par projet** (configuration analytique), avec des valeurs par défaut
ci-dessus ; le backend calcule et applique les seuils, le LLM ne fournit que des notes
argumentées 1–5 avec justification et extrait de preuve.

### 6.3 Garde-fous
- Un score de niveau est `null` si le niveau n'est pas renseigné dans le projet (jamais 0
  inventé).
- Un score sans justification textuelle est refusé.
- La pertinence n'est **jamais** fusionnée avec la fiabilité, la crédibilité, la nouveauté ou
  la criticité ; le rapport et l'API les exposent côte à côte.
- La pertinence d'un fait ne peut pas dépasser celle de sa preuve si la citation est rejetée
  (pas de fait sans preuve vérifiée).
- Validation humaine : l'analyste peut corriger une note avec motif ; l'ancienne valeur est
  conservée dans l'historique.
- Limites : les notes LLM restent des jugements ; la précision du score ne pourra être
  affirmée qu'après annotation d'un corpus de référence (§11).

---

## 7. CRAAP et cotation des sources

### 7.1 Distinction obligatoire à trois niveaux

| Niveau | Objet évalué | Source de la note | Stockage cible |
|---|---|---|---|
| Qualité de la **source** | émetteur (domaine, institution) | `SourceRegistry` (A–E) + override projet, saisis et justifiés humainement | existant `SourceRegistry` |
| Qualité du **contenu** | document / passage (fraîcheur, exactitude, intention) | grille CRAAP évaluée sur le contenu, vérifiée par le backend | `CraapEvaluation` (nouveau) |
| Qualité du **fait extrait** | affirmation élémentaire | vérification de citation + corroboration + crédibilité de l'information | champs sur le fait / `SignalEvidence` |

### 7.2 Grille CRAAP proposée (contenu)

Chaque critère noté 1–5 avec justification obligatoire et, si possible, extrait justificatif :

| Critère | Ce qui est mesuré | Signaux exploitables |
|---|---|---|
| **Currency** | fraîcheur par rapport à la date d'analyse et à l'horizon du projet | `published_at` (déjà normalisé Lot 3), âge en jours, période citée |
| **Relevance** | lien avec le besoin de veille | renvoi au score de pertinence (§6), sans le recopier comme note CRAAP |
| **Authority** | auteur, affiliation, expertise visible dans le document | auteur/organisation cités, source officielle, catégorie du registre |
| **Accuracy** | faits vérifiables, cohérence, chiffres sourcés | citations vérifiées, chiffres présents, contradictions internes, corroboration |
| **Purpose** | intention de publication | publicité détectée (Lot 3), communiqué promotionnel, appel à l'action, ton |

**Calcul backend** : `CRAAP_contenu = 20 × Σ(poids_c × note_c) / Σ(poids_c)` (0–100), avec
notes `null` si un critère est inévaluable ; le score global n'est calculé que si au moins
3 critères sur 5 sont renseignés ; sinon le résultat est **partiel** et affiché comme tel.
Les poids par défaut (Currency 20 %, Relevance 20 %, Authority 25 %, Accuracy 25 %, Purpose
10 %) sont configurables par projet.

### 7.3 Cotation croisée type Admiralty

| Fiabilité source (A–F) | Origine |
|---|---|
| A | source officielle/institutionnelle reconnue, historique constant |
| B | source spécialisée fiable |
| C | source généraliste correcte |
| D | source peu fiable / opinion |
| E | source non fiable / propagande |
| F | fiabilité non évaluable |

| Crédibilité information (1–6) | Origine |
|---|---|
| 1 | confirmée par d'autres sources indépendantes |
| 2 | probablement vraie (cohérente, corroborée partiellement) |
| 3 | possiblement vraie (plausible, non corroborée) |
| 4 | douteuse (incohérences, source faible) |
| 5 | improbable |
| 6 | invérifiable |

La cotation combinée (ex. `A2`, `C3`) est **affichée séparément** : la lettre vient du
registre, le chiffre est calculé à partir de la vérification et de la corroboration. La
correspondance entre notes A–E du registre et A–F Admiralty est explicite (`UNKNOWN` → `F`).

### 7.4 Existant à réutiliser

`SourceRegistry` fournit déjà : notes A–E, score, justification ≥ 20 caractères, `is_official`,
catégorie, `version`, `SourceRegistryHistory`, `ProjectSourceOverride`, et une **photographie**
de la note sur chaque `Evidence` (`registry_version`, `reliability_evaluated_at`). Il manque :
la **crédibilité de l'information** (1–6), le CRAAP contenu, et la règle interdisant qu'un
document soit noté sans justification (déjà vrai pour le registre, à étendre au CRAAP).

**Rappel méthodologique** : une source officielle peut publier une information ancienne,
promotionnelle ou hors contexte ; la note de source ne doit jamais servir de note de contenu.

---

## 8. Classification des signaux faibles, moyens et forts

### 8.1 Ce qui existe et ce qui manque

Existant : `WeakSignalService` calcule un score lexical par entité/thème (nouveauté, croissance,
crédibilité croisée, fréquence) avec seuil 0,3 et top 20 ; `TrendDetectionService` compare 30 j
vs 30 j (> ±20 %, émergence si fenêtre précédente vide) ; `AnomalyDetectionService` détecte pics
de volume, décalage de sentiment, explosion de volume. **Tout cela mesure des volumes de
mots, pas la force d'un signal stratégique.** Ne pas confondre ces scores avec la force du
signal demandée.

### 8.2 Définition retenue (métier)

- **Signal faible** : information précoce, peu corroborée ou encore incertaine, qui peut
  annoncer une évolution importante.
- **Signal moyen** : information plus consistante, avec des éléments de confirmation, dont la
  portée ou l'évolution reste à surveiller.
- **Signal fort** : événement ou évolution significatif soutenu par des preuves solides et
  suffisamment corroborées.

### 8.3 Dimensions mesurables (stockées séparément)

| Dimension | Mesure proposée | Source |
|---|---|---|
| **Nouveauté** | première occurrence de ce fait/acteur/événement dans le projet ; distance temporelle ; similarité aux faits antérieurs (à terme sémantique) | base projet |
| **Récurrence / évolution** | nombre de faits/mentions sur fenêtres (7 j, 30 j, 90 j), variation | base projet |
| **Corroboration** | nombre de sources **indépendantes** (union-find domaine + `quote_hash`, déjà existant) soutenant le même fait | `Evidence` |
| **Fiabilité des sources** | grade/score du registre des preuves impliquées | `SourceRegistry` / `Evidence` |
| **Pertinence stratégique** | score §6, niveau hypothèse/objectif | évaluation |
| **Importance de l'acteur** | concurrent direct/indirect, périmètre, priorité de l'axe/objectif | `Competitor`, `priority` |
| **Ampleur du changement** | écart entre l'état décrit et l'état connu (nouveau produit, nouveau marché, rupture) | faits + évaluation |
| **Conséquences possibles** | nombre et nature des orientations/risques dérivés | interprétation |
| **Caractère émergent / inhabituel** | fréquence faible + croissance + absence d'antécédent | base |
| **Contradictions / incertitudes** | preuves `CONTRADICT`, sources divergentes, `limits.missing/unverifiable` | preuves + faits |

### 8.4 Règles de classification proposées (configurables)

La force n'est ni une moyenne pondérée unique, ni un seuil unique : c'est une **règle
décisionnelle explicite** sur des faits mesurés, avec motif.

- **FORT** si : au moins 2 sources indépendantes fiables (grade ≥ B ou ≥ 2 sources ≥ C) et
  corroboration cohérente, **ou** 1 source officielle A avec preuve directe et fait central
  pour une hypothèse/objectif prioritaire ; ET pertinence ≥ 60 ; ET pas de contradiction
  majeure non résolue.
- **MOYEN** si : 1 source fiable avec preuve directe, ou plusieurs sources de fiabilité
  moyenne cohérentes, ou émergence confirmée par au moins 2 documents ; pertinence ≥ 50 ;
  incertitudes résiduelles acceptées.
- **FAIBLE** si : 1 seule mention ou sources peu fiables/non évaluées, ou fait émergent non
  corroboré, ou contradictions non résolues ; pertinence ≥ 40.
- **NON CLASSÉ** si : preuve insuffisante, pertinence < 40, ou aucun fait vérifié (le système
  doit alors refuser de conclure).

Le backend calcule la classe à partir des dimensions ; le LLM peut proposer une classe et un
argumentaire, mais la classe persistée est celle de la règle backend (ou un écart documenté
soumises à validation humaine). Toutes les dimensions restent distinctes : force ≠ fiabilité ≠
pertinence ≠ criticité. Un signal faible peut annoncer une menace majeure ; un signal fort
n'est pas un risque critique.

### 8.5 Cycle de vie d'un signal

Première occurrence (statut `NOUVEAU`) → suivi (`EN OBSERVATION`, mises à jour, pas de
suppression) → confirmation (`CONFIRME`) ou infirmation (`INFIRME`) ou péremption
(`PERIME`). Chaque passage conserve l'historique des occurrences, sources, scores et motifs ;
le `WeakSignal` actuel qui efface son historique est un contre-exemple à corriger.

---

## 9. Opportunités, menaces et orientation stratégique

### 9.1 Ce qui existe

L'étage 2 (`strategic-analysis.prompt.ts`) produit déjà, avec `factIds` obligatoires :
`opportunities`, `threats`, `risks`, `advantages`, `recommendations`. Ces éléments sont
validés (faits vérifiés uniquement) puis **stockés dans `EnrichedItem.raw_response`**, sans
être éclatés, cotés, filtrés ni soumis à validation. C'est une base saine, non exploitée.

### 9.2 Méthode cible

1. **Orientations multiples autorisées** : `OPPORTUNITE`, `MENACE`, `AVANTAGE`, `FAIBLESSE`,
   `RISQUE`, `EVENEMENT`, `TENDANCE`, `RUPTURE`, `MOUVEMENT_CONCURRENTIEL`. Une information
   peut porter plusieurs orientations, chacune avec sa justification et ses preuves.
2. **Rattachement obligatoire** : chaque orientation cite au moins un fait/preuve et le ou
   les objectifs/hypothèses concernés ; sans preuve, elle est rejetée (déjà la règle de
   validation de l'étage 2).
3. **Éléments favorables et défavorables conservés** : une même interprétation stocke ce qui
   la soutient et ce qui la contredit (preuves `SUPPORT` et `CONTRADICT`, incertitudes).
4. **Incertitudes conservées** : `limits` du prompt 1, `evidence_sufficient`, contradictions,
   sources non évaluées.
5. **Pas de classement automatique opaque** : le classement est contextualisé par rapport aux
   objectifs et hypothèses du projet ; l'analyste peut confirmer, requalifier ou rejeter
   chaque orientation. Le LLM propose, le backend vérifie les liens preuve/identifiant,
   l'analyste valide.
6. **Pas de confusion avec la criticité** : l'orientation est une lecture stratégique ; la
   criticité n'existe que si un risque est identifié et coté (§10).

**Limite** : distinguer « opportunité » et « menace » dépend du point de vue de l'organisation,
pas seulement du texte. Un référentiel d'acteurs et d'objectifs est nécessaire ; sans lui, le
système doit présenter les lectures comme des hypothèses à valider, pas comme des faits.

---

## 10. Matrice de criticité et priorisation

### 10.1 État réel

Aucun modèle `Risk`, aucun champ probabilité/impact, aucune matrice 5×5, aucun calcul de
criticité dans le schéma ou les services. `HypothesisEvaluation` (`OPEN/SUPPORTED/…`) est une
conclusion d'hypothèse, pas une criticité. `Anomaly.severity` (`LOW/MEDIUM/HIGH`) est une
sévérité d'anomalie, pas `P × I`. Les alertes utilisent `relevance_score ≥ 0.8` et ne cotent
aucun risque.

### 10.2 Méthode proposée

- **Probabilité d'occurrence** : entier 1–5, justifié par des preuves et le niveau de
  corroboration (1 = très improbable, 2 = improbable, 3 = possible, 4 = probable, 5 = quasi
  certain).
- **Impact stratégique** : entier 1–5, justifié par le rattachement aux objectifs/axes et
  l'ampleur du changement (1 = négligeable, 2 = mineur, 3 = significatif, 4 = majeur,
  5 = critique pour un objectif prioritaire).
- **Criticité** : `P × I` (1–25), **calculée par le backend**, jamais par le LLM.
- **Seuils par défaut, configurables par projet** : 1–4 faible ; 5–9 modéré ; 10–14 élevé ;
  15–25 critique. Une configuration projet peut modifier les bornes mais la valeur brute
  `P × I` reste stockée.
- **Conditions d'application** : la criticité n'est créée que si un risque ou un événement
  incertain est explicitement identifié et que `P` et `I` sont tous deux justifiés. Une
  information sans risque reste sans criticité (valeur `null`, jamais 0 confondu avec
  « faible »).
- **Traçabilité** : `Risk` stocke `probability`, `impact`, `criticality`, justification de
  chaque axe, preuves liées, hypothèses/objectifs liés, horizon, version de méthode, statut
  de validation humaine, historique en cas de modification.
- **Distinction des indicateurs** : pertinence, fiabilité CRAAP/Admiralty, importance,
  nouveauté, urgence, confiance, probabilité et impact restent des champs séparés et nommés
  distinctement.
- **Opportunités** : évaluées avec une grille dédiée (attractivité pour l'organisation,
  probabilité de matérialisation, cohérence avec les objectifs, fenêtre de temps) et
  **jamais** présentées comme une criticité de risque. Une information peut porter un risque
  et une opportunité (deux objets distincts ou deux lignes `Risk`/orientation).

---

## 11. Bruit, précision et qualité analytique

### 11.1 Ce qui existe déjà

- **Taux de bruit T-6.2** (`noise.calculator.ts`, `NOISE_METHODOLOGY_VERSION = 't6.2-v1'`) :
  `bruit = (doublons_exacts + quasi_doublons + incomplets + publicités + hors_périmètre) /
  documents_vus`, par projet, par plan et par période ; erreurs techniques comptées à part.
  API `GET /projects/:projectId/noise-stats`, page `ProjectNoisePage.tsx`, tests unitaires,
  controller et intégration.
- Compteurs disponibles : doublons exacts (journaux de collecte), quasi-doublons
  (`metadata.duplicate`), incomplets (`content_quality`), publicités, hors périmètre
  (`DocumentQualification`).
- Preuves vérifiées / exploitables, sources indépendantes (summary `evidence`), statuts QCV.

### 11.2 Ce qui manque

- La **précision analytique** demandée : `informations pertinentes / informations évaluées`
  (bruit analytique = `1 − précision`). Elle n'existe pas ; elle ne peut pas être calculée
  honnêtement sans jugement de référence.
- Taux de faux positifs / faux négatifs, taux de citations vérifiées (partiel : compteurs
  internes de rejet non persistés par job), taux de preuves exploitables (dérivable de
  `Evidence`/QCV), taux de corroboration, accord inter-annotateurs, précision/rappel/F1.

### 11.3 Méthodologie de mesure reproductible

1. **Corpus de référence** : 100 à 300 informations (documents et faits) échantillonnées par
   strate (source, plan, décision de qualification, langue, période), tirées d'un lot réel.
2. **Annotation indépendante** : au moins 2 analysts annotent pertinence, crédibilité,
   orientation et force du signal avec la même grille ; consignes et grille versionnées.
3. **Accord** : calculer kappa de Cohen (deux annotateurs) ou alpha de Krippendorff ; si
   l'accord est faible, réviser la grille avant toute mesure d'IA.
4. **Mesure de l'IA** : comparer le résultat du moteur à l'annotation de référence :
   - Précision = VP / (VP + FP) ; Rappel = VP / (VP + FN) ; F1 = 2PR/(P+R) ;
   - pour les classes de signal : matrice de confusion, kappa ;
   - pour les scores : erreur moyenne absolue et corrélation (à interpréter avec prudence).
5. **Reproductibilité** : stocker corpus, protocole, version de grille, version de méthode,
   modèle et paramètres ; script d'évaluation rejouable.
6. **Publication** : toute métrique affiche son dénominateur et la taille du corpus ; aucune
   métrique n'est publiée sans corpus.

Les métriques purement techniques (taux de citations vérifiées, preuves exploitables,
sources indépendantes, bruit documentaire) restent calculables sans corpus et doivent être
distinguées des métriques de qualité décisionnelle.

---

## 12. Architecture LangGraph / LangChain

### 12.1 État du projet

- Stack : NestJS 10, TypeScript, Prisma 6, PostgreSQL, React/Vite ; LLM via HTTP direct
  (`axios`) : Mistral → Groq → Ollama, sans SDK ; prompts versionnés à deux étages ;
  sorties validées par des validateurs TypeScript maison ; aucun LangChain/LangGraph installé.

### 12.2 Comparaison des trois options

Notation : ✓ favorable, ~ moyen, ✗ défavorable.

| Critère | **A.** Orchestration NestJS maison | **B.** LangChain JS + LangGraph TS | **C.** Microservice Python LangGraph |
|---|---|---|---|
| Compatibilité projet | ✓ même langage, mêmes services, zéro nouveau service | ~ nouveau socle de dépendances TypeScript dans NestJS ; `@langchain/langgraph` TS mûr mais API évolutive | ~ deuxième stack (Python, FastAPI, déploiement, images, monitoring) |
| Complexité | ✓ faible : étapes pures + table d'exécution + statut en base | ~ moyenne : concepts graphe, état, checkpointer, adaptateurs modèles | ✗ élevée : IPC, auth inter-services, contrats dupliqués, CI multiple |
| Maintenance | ✓ une seule base de code, dépendances maîtrisées | ~ montées de versions fréquentes de LangChain/LangGraph | ✗ deux écosystèmes, deux cycles de sécurité |
| Performances | ✓ appels LLM dominants ; surcoût orchestration négligeable | ~ comparable, surcoût d'abstraction faible | ~ latence réseau supplémentaire, mais acceptable |
| Mémoire | ✓ faible | ~ dépendances plus lourdes dans le processus Node | ~ processus Python dédié à dimensionner |
| Coûts d'infrastructure | ✓ nuls | ✓ nuls (même serveur) | ✗ conteneur/service supplémentaire, sauvegardes, supervision |
| Facilité de test | ✓ fonctions pures déjà testées (schémas, QCV, citations) | ~ tests de graphe plus lourds ; nécessite mocks de framework | ~ tests croisés TS/Python, intégration réseau |
| Traçabilité | ✓ contrôle total des événements et des versions | ~ checkpointer utile, mais à configurer et stocker (Postgres) | ~ nécessite des traces distribuées |
| Gestion des erreurs | ✓ types d'erreurs explicites déjà en place (`EnrichmentValidationError`, `FAILED_RETRYABLE/PERMANENT`) | ~ mécanismes natifs retry/fallback, à apprendre et à maîtriser | ~ erreurs traversant deux services, plus difficiles à corréler |
| Reprise des traitements | ✓ reprise par statut d'étape en base (idempotence déjà amorcée : `EnrichmentAttempt`, `EnrichedItemVersion`) | ✓ checkpointer LangGraph + reprise native (avantage réel) | ✓ idem, mais côté Python |
| Validation humaine | ✓ interruption par statut `A_VALIDER` en base + endpoint de reprise | ✓ `interrupt`/resume natif (avantage réel) | ✓ possible, plus complexe à exploiter dans NestJS |
| Isolation multi-projets | ✓ portée par chaque requête et clé composite (pattern déjà appliqué) | ~ à garantir dans l'état du graphe et le checkpointer (clé `project_id` obligatoire) | ~ isolation à faire respecter dans deux services |

### 12.3 Recommandation

1. **Court terme (prochaine étape analytique) : option A**, enrichie d'un **moteur d'étapes
   déclaratif** dans NestJS (étapes pures, statut par étape en base, reprise, idempotence,
   historique, points de validation humaine). Les briques nécessaires existent déjà (schémas
   stricts, prompts versionnés, QCV pur, registre, offsets). Cette option ne coûte aucune
   dépendance et préserve l'isolation multi-projets.
2. **Option B uniquement si un besoin orchestratoire le justifie** (graphes conditionnels
   complexes, interruptions humaines fréquentes, reprise fine, parallélisation) et **après
   un POC isolé** sur un seul flux avec stockage de checkpoints en PostgreSQL. Si B est
   retenu, n'ajouter LangChain que pour ce qui manque réellement (connecteurs, sorties
   structurées) et garder les validateurs maison, les calculs et les seuils dans le backend.
3. **Option C écartée** pour ce projet : elle ajoute un service, un langage et des coûts
   d'exploitation sans avantage décisif à ce stade.

**Principe non négociable** : quel que soit le choix, le LLM propose ; le backend calcule et
applique les seuils ; l'analyste valide. CRAAP, scores, force du signal et criticité ne doivent
jamais vivre dans un prompt comme seule source de vérité. Aucune dépendance n'est installée
pendant cet audit.

---

## 13. Architecture analytique cible (workflow conceptuel)

```
[1] Document qualifié KEEP/REVIEW validé
      ↓
[2] Extraction des faits élémentaires (LLM + validation stricte)
      ↓  (rejet des faits sans citation vérifiée)
[3] Vérification des preuves (citation exacte, paragraphe, offsets)
      ↓
[4] Rattachement objectif / axe / hypothèse / question (IDs du contexte validés)
      ↓
[5] Pertinence multi-niveaux (§6)        ┐
[6] CRAAP contenu + cotation source/info   │ étapes séparées, sorties JSON,
[7] Nouveauté et importance                │ versionnées, rejouables
[8] Corroboration et indépendance          │
      ↓                                   ┘
[9] Orientations multiples (opportunité/menace/…)
      ↓
[10] Force du signal (faible/moyen/fort) + motif
      ↓
[11] Urgence
      ↓
[12] Criticité P×I SI risque identifié (calcul backend)
      ↓
[13] Évaluation des hypothèses / mise à jour QCV
      ↓
[14] Validation humaine (accepter / corriger / rejeter / demande de pièce)
      ↓
[15] Connaissance stratégique, recommandation, alerte, rapport
```

Exigences du moteur :
- **Étapes indépendantes** : chaque étape persiste son entrée/sortie et peut être rejouée
  seule ; une étape en échec ne perd pas les précédentes.
- **Sorties JSON structurées** : schéma strict par étape, aucune réparation silencieuse.
- **Reprise** : statut par étape (`A_FAIRE`, `EN_COURS`, `FAIT`, `ECHEC_TEMPORAIRE`,
  `ECHEC_DEFINITIF`, `A_VALIDER`), reprise par lot borné.
- **Versions** : version de méthode analytique, de prompt, de grille, de configuration projet,
  de registre de sources et modèle utilisé.
- **Traçabilité** : chaque jugement renvoie à des faits/preuves et à une justification.
- **Historique** : conserver les évaluations précédentes ; aucune suppression (contrairement
  au `WeakSignal` actuel).
- **Validation humaine** : statut explicite et bloquant avant diffusion des conclusions.
- **Isolation** : tout est scopé `project_id` (et organisation en amont) ; aucune donnée d'un
  projet lue dans le contexte d'un autre.
- **Idempotence** : clé d'unicité par document + version de méthode + modèle + configuration ;
  une analyse inchangée n'est pas relancée.
- **Boucle** : le graphe peut renvoyer vers une étape amont (source manquante, preuve à
  retrouver, seconde source à chercher), sans réécrire les résultats déjà validés par un
  humain.
- **Performance / coût** : traiter d'abord les `KEEP` utiles, limiter les appels par budget,
  paralléliser par petits lots, journaliser les tokens et modèles.

---

## 14. Modèles Prisma : réutilisables, sans migration, migration additive, risqués

### 14.1 Réutilisables tels quels
- `ProjectObjective`, `ProjectAxis`, `ProjectHypothesis`, `CollectionPlan` (question de veille),
  `ProjectKeyword`, `Competitor`, `ProjectPerimeter`.
- `RawItem`, `ProcessedItem`, `DocumentQualification` (source de filtrage et de traçabilité).
- `EnrichedItem`, `EnrichedItemVersion`, `EnrichmentAttempt`, `AiEnrichmentJob`.
- `Evidence` (avec offsets et snapshot de registre), `HypothesisEvaluation` (QCV).
- `SourceRegistry`, `SourceRegistryHistory`, `ProjectSourceOverride`.
- `ProjectTagDefinition`, `InformationTag` (structure déjà conforme à la convention).
- `Insight`, `Alert`, `Report`.
- `WeakSignal`, `TrendPoint` (à réutiliser ou faire évoluer sans casser la lecture).

### 14.2 Réalisable sans migration (stockage dans les champs JSON existants)
- **Extraction de faits** : stockage structuré (faits + rattachements + limites) dans
  `EnrichedItem.raw_response` et/ou `ProcessedItem.metadata` ; API de lecture dérivée.
- **Évaluation de pertinence détaillée, CRAAP, orientations, urgence, importance** :
  **constat honnête** : sans migration, il n'existe pas de champ JSON dédié sur `Evidence`
  (elle n'a que des colonnes typées) ni sur `EnrichedItem` en dehors de `raw_response`.
  Ces évaluations peuvent donc être stockées dans `EnrichedItem.raw_response` (audit) ou
  dans `InformationTag` (orientations/force avec `justification`), mais **pas comme
  indicateurs requêtables et typés de façon fiable**. C'est acceptable pour un POC, pas
  pour un moteur de décision.
- **Déclenchement conditionnel de l'enrichissement sur `KEEP`** : aucune migration (filtre
  applicatif).
- **Correction des bugs de signaux faibles** (typés, historique applicatif) : aucune migration
  en réutilisant `WeakSignal` + `Insight.metadata`.
- **Curation/validation des tags** : sans migration (`InformationTag.validated`, `source`,
  `justification`).

### 14.3 Migration additive recommandée (non créée pendant cet audit)
- `CraapEvaluation` (contenu) : `evidence_id` ou `enriched_item_id`, `project_id`, 5 notes +
  justifications, score partiel/global, version, modèle, validateur, créé_le, `validated`.
- `Fact` (ou `ExtractedFact`) : fait élémentaire (acteur, action, objet, date, chiffre,
  `enriched_item_id`, `project_id`, preuve(s), rattachements, version).
- `StrategicSignal` + `SignalEvidence` : signal (sujet, acteur, thème, force, orientation,
  statut de cycle de vie, première/dernière occurrence, motif, version de méthode) et lien
  N..N vers `Evidence`/`Risk`/`Hypothesis`.
- `Risk` : `probability`, `impact`, `criticality`, justifications, horizon, statut de
  validation, preuves liées.
- `Recommendation` : action proposée (`SURVEILLER`, `APPROFONDIR`, `ALERTER`, `AUCUNE`),
  justification, preuves, statut de validation.
- `AnalysisRun` / `AnalysisStep` (ou nom équivalent) : journal d'exécution par étape pour la
  reprise, la version et la traçabilité (le workflow peut être porté par des tables dédiées
  plutôt que par un checkpointer externe).
- Champs additifs éventuels sur `Evidence` / `EnrichedItem` : `signal_strength`,
  `importance`, `novelty`, `urgency` (ou portés par `StrategicSignal`/faits selon le modèle).

### 14.4 Migrations risquées (à éviter ou à encadrer)
- Modifier/supprimer `EnrichedItem.raw_response` ou renommer des colonnes existantes.
- Rendre des colonnes existantes non nulles ou changer des types.
- Supprimer `WeakSignal`/`TrendPoint` pour les remplacer par `StrategicSignal` sans migration
  de lecture ni période de compatibilité.
- Ajouter des contraintes de clé étrangère composites complexes sur des tables volumineuses
  sans test de performance ni sauvegarde restaurée.
- Toute suppression de données historiques.

**Règle** : aucune migration ne doit être écrite ni appliquée pendant cet audit ; toute
migration ultérieure doit être additive, sauvegardée, testée localement puis validée.

---

## 15. Scénarios métier de validation

### S1 — Un concurrent lance un nouveau produit

1. Collecte d'un communiqué concurrent + 2 articles de presse.
2. Qualification `KEEP` (concurrent direct, mots-clés REQUIRED).
3. Faits : acteur « Concurrent X », événement « annonce / lancement », produit, date, secteur.
4. Preuves : citation exacte du communiqué et des articles.
5. Pertinence : élevée (objectif/axe concurrence), fait central.
6. CRAAP : communiqué officiel = source fiable mais Purpose commercial ; presse indépendante =
   crédibilité plus forte si corroborée.
7. Corroboration : le communiqué et 2 reprises du même communiqué ne comptent **qu'une** voix
   (même `quote_hash`/syndication) ; si la presse apporte une vérification indépendante, 2 voix.
8. Signal : `MOYEN` au premier jour (source officielle directe), passage à `FORT` si confirmé
   par une source indépendante.
9. Orientations : `MENACE` (concurrence), `OPPORTUNITE` possible (nouveau marché) ; les deux
   conservées si arguments.
10. Importance élevée, urgence à qualifier selon horizon commercial.
11. Criticité : seulement si un risque est explicitement identifié (perte de parts), avec P et I
    justifiés.
12. Validation humaine : analyste confirme le signal et la lecture.

**Refus de conclure** : si une seule source est le communiqué, sans preuve indépendante →
`FAIBLE`/`MOYEN` documenté, crédibilité Admiralty 3–4, pas de signal `FORT`.

### S2 — Une nouvelle réglementation est publiée

1. Journal officiel (source A/officielle) + analyses de cabinets.
2. Qualification `KEEP` (thématique réglementation).
3. Faits : texte, date d'entrée en vigueur, obligations, entités concernées.
4. Preuve : citation exacte du texte officiel.
5. Pertinence : élevée si l'axe/objectif est réglementaire.
6. CRAAP : Authority/Accuracy élevées sur le texte officiel ; Purpose = information ou
   persuasion selon le commentateur.
7. Corroboration : le texte officiel fait foi ; les analyses sont des lectures secondaires.
8. Signal : `FORT` après apparition des analyses confirmant les même obligations ; `MOYEN`
   avant.
9. Orientations : `EVENEMENT` + `MENACE`/`OPPORTUNITE` selon les objectifs ; incertitude sur
   l'application.
10. Importance : élevée (obligation légale) ; urgence selon la date d'effet.
11. Criticité : si une obligation non tenue crée un risque, alors P et I cotés ; sinon pas de
    criticité.
12. Validation humaine obligatoire pour toute conclusion multitexte.

**Refus de conclure** : si le document officiel est absent et seuls des articles de presse
sont disponibles → signal cité comme non officiel, Admiralty dégradée, pas d'interprétation
juridique définitive.

### S3 — Une technologie émergente apparaît dans quelques publications spécialisées

1. 2 ou 3 articles spécialisés sur 5 jours, aucun acteur majeur.
2. Qualification `KEEP` (thématique technologie).
3. Faits : technologie, cas d'usage, acteurs émergents, stade de maturité déclaré.
4. Preuves : citations exactes par article.
5. Pertinence : moyenne à élevée selon l'axe innovation.
6. CRAAP : Currency élevée, Authority moyenne (sources spécialisées), Accuracy limitée par
   l'absence de données ; Purpose parfois promotionnel.
7. Corroboration : sources indépendantes mais faibles ; pas de consensus.
8. Signal : `FAIBLE` (émergent, peu corroboré) ; statut `NOUVEAU` puis `EN OBSERVATION`.
9. Orientations : `TENDANCE`/`EVENEMENT`, potentiellement `OPPORTUNITE` ou `MENACE` future,
   avec incertitude explicitement conservée.
10. Importance : à surveiller, non encore établie.
11. Criticité : non applicable (aucun risque précis).
12. Validation humaine : l'analyste décide de suivre ou non ; le système ne conclut pas.

**Refus de conclure** : 1 seule mention, ou vocabulaire commun → pas de signal retenu ; le
système doit distinguer « information nouvelle » et « signal faible ».

### S4 — Plusieurs sources annoncent une difficulté financière chez un acteur

1. Presse économique + dépôt/communiqué + rumeurs.
2. Qualification `KEEP` (concurrent ou secteur).
3. Faits : acteur, type de difficulté (baisse de CA, dette, restructuration), montants cités,
   période.
4. Preuves : citations exactes, chiffres précis.
5. Pertinence : élevée si l'acteur est dans le périmètre.
6. CRAAP : Accuracy dont chiffres sourcés ; Attention à ne pas compter 5 reprises d'un même
   papier comme 5 sources.
7. Corroboration : union-find déjà présent → 2 voix indépendantes = confirmation partielle.
8. Signal : `MOYEN` à `FORT` selon corroboration et fiabilité des sources.
9. Orientations : `MENACE` (concurrence plus agressive), `OPPORTUNITE` (parts de marché),
   `RISQUE` (impayés éventuels) ; plusieurs orientations.
10. Importance : élevée ; urgence : selon échéance.
11. Criticité : si un risque d'impayé est identifié, `P × I` calculé explicitement ; sinon pas
    de matrice.
12. Validation humaine : obligatoire pour toute conclusion financière (données sensibles,
    rumeurs).

**Refus de conclure** : si seules des rumeurs non sourcées existent ou si les informations se
contredisent → pas d'orientation définitive, incertitude et contradiction affichées.

### S5 — Des informations contradictoires apparaissent sur un même événement

1. Deux sources fiables donnent des versions opposées (date, montant, acteur).
2. Faits : conserver les deux versions avec leur preuve respective.
3. Corroboration : deux camps, pas de fusion.
4. CRAAP : notes séparées par document, incertitudes conservées.
5. Signal : `MOYEN` si l'événement est confirmé mais les détails divergents ; statut
   `CONTRADICTOIRE` conservé.
6. Orientations : pas de conclusion nette ; `RISQUE` si l'incertitude elle-même a un enjeu.
7. Criticité : éventuellement côté risque lié à l'incertitude, avec P et I justifiés.
8. Validation humaine : demandée ; le système **refuse de conclure** et demande une pièce
   supplémentaire (document primaire, vérification).

**Critère transversal** : dans tous les scénarios, si aucune preuve vérifiée n'existe, la
chaîne s'arrête au stade de l'extraction factuelle et produit `evidence_sufficient = false`,
sans conclusion ni criticité (comportement déjà présent à l'étage 2, à généraliser aux
nouvelles étapes).

---

## 16. Roadmap priorisée (alignée sur la roadmap globale)

Les identifiants `T-x.y` existants sont conservés ; les nouveaux identifiants sont proposés
sans renuméroter la roadmap globale.

| Priorité | Lot / tâche | Objectif | Dépendances | Complexité |
|---|---|---|---|---|
| P0 | **Correction ciblée préalable** : enrichissement limité aux documents `KEEP` (ou `REVIEW` validés), correction des bugs `WeakSignal`, garde d'accès sur `ai-copilot` | éviter d'analyser du bruit et fiabiliser les signaux existants | aucune migration | faible |
| P1 | **Lot 4a — Moteur analytique et faits structurés** : extraction de faits persistée/API, pertinence multi-niveaux, orchestration par étapes avec reprise, idempotence, historique ; stockage sans migration ou migration additive `Fact`/`Run` à arbitrer | répondre aux questions 1–3 et 11, poser le socle | décision de migration | moyenne |
| P1 | **T-5.8 — CRAAP contenu + crédibilité de l'information (Admiralty 1–6)** : grille, calcul backend, justification obligatoire, lien avec `SourceRegistry` | mesurer la crédibilité sans la confondre avec la pertinence | `CraapEvaluation` (migration additive) | moyenne |
| P1 | **T-6.3 — Nouveauté, importance, urgence** : indicateurs dédiés, historiques, seuils configurables | répondre à « est-ce nouveau / important / urgent ? » | faits + évaluations | moyenne |
| P1 | **T-6.5 — Orientations stratégiques multiples** : exploiter et structurer les sorties de l'étage 2, preuves obligatoires, validation humaine | passer de résumé à lecture stratégique | faits + preuves existants | moyenne |
| P1 | **T-6.6 / signaux** : force faible/moyen/fort, cycle de vie du signal, alertes expliquées | objectif central de la détection de signaux | corroboration + évaluations | moyenne à élevée |
| P2 | **T-6.4 — Criticité P×I et matrice 5×5** : `Risk`, seuils configurables, opportunités séparées | prioriser uniquement les risques réels | orientation/risque | moyenne |
| P2 | **Qualité analytique** : corpus de référence, annotation, précision/rappel/F1, kappa, taux de faux positifs/négatifs | mesurer la performance réelle du moteur | moteur P1 | moyenne (coût humain) |
| P2 | **Intégration des étiquettes** : alimenter `InformationTag` depuis l'analyse (origine, justification, validation) et UI de revue | rendre la convention opérationnelle | `TaggingService` existant | faible à moyenne |
| P2 | **T-7.1 — Orchestration globale** collecte → traitement → qualification → analyse → alertes | supprimer le pilotage manuel, budgeter les appels | étapes analytiques stables | élevée |
| P3 | **LangGraph TS (option B) en POC** si les besoins conditionnels/validation/reprise dépassent le moteur maison | évaluer sans engagement | moteur maison en production | moyenne |
| P3 | Nettoyage dette : `analyseProject` stub, code mort, copilote validé, seuils paramétrables, legacy `EtlService` | maintenabilité | — | faible à moyenne |

Séquence recommandée : **P0 → socle P1 (faits/pertinence/orchestration) → CRAAP + indicateurs → orientations + signaux → criticité → mesure sur corpus → orchestration globale → POC LangGraph éventuel → nettoyage**.

Estimations indicatives (ordre de grandeur, à affiner après validation) :
- P0 : 1 à 2 jours.
- Socle analytique (faits, pertinence, orchestration locale) : 5 à 10 jours.
- CRAAP + crédibilité : 3 à 5 jours.
- Nouveauté/importance/urgence : 3 à 5 jours.
- Orientations + force du signal + cycle de vie : 5 à 8 jours.
- Criticité : 3 à 5 jours.
- Corpus/annotation/métriques : 5 à 10 jours (dont temps analyste).
- Orchestration globale : 5 à 10 jours.

---

## 17. Tests fonctionnels et méthodologiques à prévoir

### 17.1 Tests fonctionnels
- Un document `EXCLUDE` n'est jamais enrichi ; un `REVIEW` non validé non plus.
- Un fait sans citation exacte n'est jamais persisté ; un rattachement à un identifiant
  inconnu est rejeté.
- Chaque étape analytique est rejouable seule et n'écrase pas une étape validée.
- Idempotence : deux exécutions avec même document + même versions ne créent pas de
  doublon ; une nouvelle version de configuration crée une nouvelle évaluation historisée.
- Isolation : un utilisateur/projet ne voit ni n'écrit aucune évaluation, preuve ou signal d'un
  autre projet (tests HTTP et base, FK composites).
- Validation humaine : une analyse `A_VALIDER` n'alimente ni alertes ni rapport tant qu'elle
  n'est pas validée.
- Criticité : impossible de créer un `Risk` sans `P` et `I` justifiés ; pas de criticité sur une
  information sans risque.
- Signaux : première occurrence, confirmation, infirmation, péremption conservent l'historique.
- CRAAP : notes séparées source/contenu/information, justification obligatoire, score partiel
  si critères manquants.
- Multi-projets : deux projets avec le même document produisent des évaluations séparées.

### 17.2 Tests méthodologiques
- Corpus doré stratifié, annotation à deux analystes, calcul kappa/alpha.
- Précision/rappel/F1 de la pertinence (document et fait), de la force du signal, des
  orientations ; matrice de confusion.
- Taux de faux positifs/négatifs de la détection de signal faible sur le corpus.
- Taux de citations vérifiées, taux de preuves exploitables, taux de corroboration.
- Reproductibilité : un même corpus avec la même version de méthode donne les mêmes scores.
- Robustesse LLM : sortie hors schéma rejetée, citation inventée rejetée, réponse vide gérée.

---

## 18. Limites, risques et décisions à valider humainement

### 18.1 Limites de l'audit
- Audit statique : les tests n'ont pas été rejoués ; les chiffres de couverture cités viennent
  des rapports de validation existants.
- La qualité réelle des sorties LLM (pertinence, orientations) n'a pas été mesurée ; aucun
  corpus de référence n'existe.
- Les volumes réels en base locale n'ont pas été réexaminés ; les constats s'appuient sur le
  code et les rapports.
- Plusieurs documents existants sont périmés sur l'état réel (qualification, bruit,
  formules) ; ils n'ont pas été modifiés conformément à la consigne.

### 18.2 Risques techniques et méthodologiques
| Risque | Impact | Mitigation |
|---|---|---|
| LLM utilisé comme juge unique | scores non fiables, biais, non-reproductibilité | LLM propose, backend calcule, analyste valide ; corpus de référence |
| Confusion des indicateurs | décisions erronées | champs nommés et stockés séparément ; revue méthodologique |
| Analyse de documents hors périmètre | coût et bruit | filtrage `KEEP` avant enrichissement |
| Répétition d'analyses coûteuses | coûts LLM, latence | clé d'idempotence et cache par version |
| Migration lourde sur tables existantes | perte de données, panne | migrations additives, sauvegarde restaurée, tests locaux d'abord |
| LangGraph adopté trop tôt | complexité inutile | moteur maison d'abord, POC LangGraph isolé ensuite |
| Sur-interprétation d'un signal faible | fausses alertes | statut de cycle de vie, incertitudes conservées, validation humaine |
| Alertes automatiques sur conclusions non validées | diffusion d'une erreur | blocage des alertes tant que `A_VALIDER` |

### 18.3 Décisions nécessitant une validation humaine
1. **Modèle de données** : stockage des évaluations en JSON (sans migration) ou migration
   additive `CraapEvaluation`, `Fact`, `StrategicSignal`, `SignalEvidence`, `Risk`,
   `Recommendation`, `AnalysisRun`.
2. **Barème et seuils** : pondérations de pertinence, critères CRAAP, règles de force du
   signal, bornes de criticité — valeurs par défaut proposées à calibrer par projet.
3. **Sémantique des orientations** : rattachement opportunité/menace aux objectifs et
   périmètres, gestion des cas ambigus et multi-orientations.
4. **Traitement des signaux faibles** : fenêtres temporelles (7/30/90 jours), critères de
   confirmation/infirmation, notification ou simple observation.
5. **Périmètre des alertes** : quels niveaux de force/criticité déclenchent une alerte, et
   après quelle validation.
6. **Corpus de référence** : taille, constitution (données de quel projet), nombre
   d'annotateurs, possibilité de partager un corpus entre projets.
7. **Choix LangChain/LangGraph** : garder l'orchestration NestJS ou lancer un POC
   `@langchain/langgraph` TS ; ne pas passer au microservice Python.
8. **Analyse des documents `REVIEW`** : les examiner seulement après validation humaine, ou
   les inclure à titre indicatif avec un statut distinct.
9. **Gouvernance des tags** : qui peut valider une étiquette, comment gérer les désaccords
   analyste/IA, durée de conservation des versions.
10. **Nettoyage legacy** (`EtlService`, code mort, `analyseProject` stub) : autorisation
    explicite requise.

---

## 19. Synthèse finale (réponse au format demandé)

1. **État réel** : la phase collecte → traitement → qualification est opérationnelle ;
   l'analyse (enrichissement, preuves, QCV, insights) fonctionne mais reste **déclenchée
   manuellement**, sans orchestration ni reprise multi-étapes.
2. **Opérationnel** : qualification, registre de sources et versions, enrichissement à deux
   étages validé, preuves vérifiées localisées, QCV pondéré avec indépendance, bruit T-6.2,
   dashboards, rapport HTML, alertes simples.
3. **Manquant ou non intégré** : faits structurés, pertinence multi-niveaux, CRAAP/Admiralty,
   nouveauté/importance/urgence, force du signal, orientations persistées, criticité P×I,
   corpus de référence, orchestration ; tags non alimentés ; signaux faibles buggés.
4. **Différence qualification / analyse** : la qualification entre ou écarte un document ;
   l'analyse extrait des faits, les mesure, les interprète et les confronte aux objectifs.
5. **Pertinence** : six niveaux séparés, scoring sur 100, pondérations et seuils configurables,
   justification obligatoire, jamais fusionnée avec la fiabilité.
6. **CRAAP/Admiralty** : contenu distinct de la source ; grille 1–5 avec justification ;
   cotation croisée source (A–F) × information (1–6).
7. **Signaux** : règles explicites sur des dimensions mesurées, distinctes de la fiabilité, de
   la pertinence et de la criticité ; cycle de vie conservé.
8. **Orientation** : multiples, preuves obligatoires, incertitudes et contradictions
   conservées, validation humaine.
9. **Criticité** : `P × I` (1–25), seuils configurables, calcul backend, uniquement pour un
   risque identifié ; opportunités traitées séparément.
10. **LangGraph** : A recommandée à court terme (moteur NestJS), B en POC si besoin,
    C écartée.
11. **Architecture cible** : workflow en 11 étapes indépendantes, JSON validé, versions,
    reprise, idempotence, validation humaine, isolation projet.
12. **Prisma** : réutilisation large de l'existant ; plusieurs besoins sans migration
    (stockage JSON, correction signal faible), extensions additives recommandées pour un
    moteur durable ; migrations risquées listées.
13. **Roadmap** : P0 correctifs, puis socle analytique, CRAAP, indicateurs, orientations et
    signaux, criticité, corpus de mesure, orchestration, POC LangGraph, nettoyage.
14. **Tests** : fonctionnels (filtrage KEEP, preuves, reprise, idempotence, isolation,
    validation, criticité, CRAAP) et méthodologiques (corpus, kappa, précision/rappel/F1,
    faux positifs/négatifs).
15. **Limites et décisions humaines** : audit statique, absence de mesure LLM, choix du modèle
    de données, barèmes, sémantique des orientations, alertes, corpus, LangGraph, périmètre
    des documents `REVIEW`, gouvernance des tags, nettoyage legacy.

**Arrêt après remise des livrables** : aucun développement n'est commencé.

