# Audit et cadrage — Lot 4a : pipeline analytique VeilleAI

> Date : 2026-12-16
> Type : audit technique et fonctionnel, cadrage uniquement. **Aucune implémentation.**
> Périmètre : backend NestJS, Prisma, API, frontend React, tests, base locale `veille-db-1`.
> Référence E2E : `docs/AUDIT_E2E_WORKFLOW_DOCUMENTAIRE_2026-12-16.md`.
> Statuts utilisés : `PASS` / `PARTIEL` / `ABSENT` / `BLOQUÉ` / `NON VÉRIFIABLE`.

## 0. Documents de référence lus et constats de présence

| Document | Présence | Remarque |
|---|---|---|
| `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` | Oui | Architecture cible, cycle en 9 étapes, scores, matrice 5×5, phases P1–P13 |
| `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` | Oui (mis à jour Lot 3) | Architecture réellement déployée au 2026-12-05 |
| `docs/AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md` | Oui (2026-12-05) | Audit détaillé des fonctionnalités ; constat historique |
| `docs/PLAN_AMELIORATION_VEILLEAI.md` | Oui (historique) | Suivi de référence remplacé par `ETAT_AVANCEMENT` / `ROADMAP_GLOBALE` |
| `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` | Oui | 8 dimensions d'étiquetage, 4 niveaux, SMART, risques P×I |
| `SYSTEM.md` | **Absent** | Signalé sans invention de contenu |
| `docs/AUDIT_E2E_WORKFLOW_DOCUMENTAIRE_2026-12-16.md` | Oui | Enrichissement effectif `BLOQUÉ` (Mistral 403, Groq 404, Ollama `EAI_AGAIN`) |

Méthode : lecture du code applicatif, du schéma Prisma, des migrations, des routes HTTP, des pages frontend, des tests présents et comptage en lecture seule dans la base locale. Les tests n'ont pas été rejoués dans cette mission de cadrage ; le rapport distingue ce qui est lu dans le code de ce qui est vérifié en base ou par l'audit E2E précédent.

---

## 1. Synthèse exécutive

**Verdict global du pipeline analytique : socle déterministe solide jusqu'aux preuves et au QCV, mais chaîne stratégique incomplète.**

Ce qui fonctionne déjà et doit être réutilisé :
- collecte multicanale réelle (RSS, WEB HTTP + navigateur, PDF URL/upload, API JSON) ;
- traitement/nettoyage, qualité de contenu, publicité, quasi-doublons, taux de bruit mesuré ;
- qualification automatique `KEEP`/`REVIEW`/`EXCLUDE` + décision humaine append-only + éligibilité enrichissement ;
- enrichissement à deux étages validé par schéma, citations vérifiées mot pour mot, `Evidence` localisée (paragraphe/offsets/page), QCV pondéré avec statuts et motifs ;
- registre de fiabilité source A–E avec photographie sur chaque preuve ;
- schéma et service d'étiquetage multi-dimensions (`InformationTag`, `ProjectTagDefinition`) déjà présents.

Ce qui manque ou n'est pas branché :
- **P8 CRAAP contenu** : uniquement la fiabilité source existe ; pas de `CraapEvaluation`.
- **P9 étiquetage** : schéma et API présents, mais **0 étiquette en base**, aucun branchement au LLM ou à l'enrichissement, pas d'UI sur les preuves.
- **P10 croisement / signaux stratégiques** : pas de `StrategicSignal` ni `SignalEvidence`, pas de détection de convergences/contradictions structurée, pas de syndication sémantique.
- **P11 questions de veille sourcées** : pas de `ProjectQuestion`, pas de réponse RAG sourcée (`ai-copilot` générique).
- **P12 risques / matrice de criticité / recommandations / alertes expliquées** : pas de modèle `Risk`, `Recommendation`, `ObjectiveSmartEvaluation` ; les risques/opportunités/recommandations produits par le prompt 2 restent dans `EnrichedItem.raw_response` sans normalisation ni calcul P×I ; alertes basiques à seuils fixes.
- **P6 insights sourcés** : moteurs existants mais alimentés par les JSON LLM (`entities`/`topics`/`sentiment`), sans rattachement aux preuves vérifiées.
- **P13 évaluation méthodologique** : corpus annoté, précision/rappel, faux positifs de citation : absents.

Réponses directes aux trois questions demandées :

1. **Les fonctionnalités analytiques existantes peuvent-elles être réutilisées ?** Oui pour le socle : `Evidence`, vérification des citations, QCV, registre source, qualification, bruit, étiquetage (schéma/service), validation deux étages, rapports HTML. Non pour la conclusion stratégique : rien n'est encore normalisé au-delà de `EnrichedItem` et `HypothesisEvaluation`.
2. **Vraies dépendances entre QCV, preuves, signaux et hypothèses ?** Voir §3.3 : `Preuve vérifiée → étiquettes/CRAAP → QCV (par hypothèse) → croisement/signaux sourcés → risques P×I / recommandations → alertes/rapports` ; le QCV ne dépend pas des signaux, les signaux ne dépendent pas du QCV, mais tous deux dépendent des preuves vérifiées.
3. **Premier sous-lot réalisable sans enrichissement LLM validé ?** **4a-1 — Consolidation déterministe du socle Preuves/QCV/Étiquetage/Configuration**, recommandé en §11. Il ne déclenche aucun nouvel appel LLM et rend enfin configurables et exploitables les briques déjà en base.

État local observé (lecture seule, 2026-12-16) :

| Table | Lignes |
|---|---:|
| `Project` | 2 |
| `RawItem` / `ProcessedItem` | 29 / 29 |
| `DocumentQualification` / `DocumentQualificationReview` | 5 / 2 |
| `EnrichedItem` / `Evidence` | 25 / 4 |
| `InformationTag` / `ProjectTagDefinition` | 0 / 0 |
| `HypothesisEvaluation` | 1 |
| `WeakSignal` / `TrendPoint` / `Insight` | 20 / 160 / 26 |
| `Alert` / `SourceRegistry` | 0 / 4 |

---

## 2. État réel de chaque module

### 2.1 Modules backend inspectés

| Module | Rôle réel constaté | État | Preuves / limites |
|---|---|---|---|
| `processing` | Nettoyage HTML→texte, détection langue, stats, index de paragraphes, qualité de contenu, publicité, quasi-doublons, déclenchement qualification | **PASS** | `processing.service.ts` ; `metadata.paragraphs`, `metadata.content_quality`, `metadata.advertisement`, `metadata.duplicate` ; tests `processing/__tests__/*` |
| `qualification` | Moteur P3 (`KEEP/REVIEW/EXCLUDE`), géo, concurrents, scores, historique append-only, revue humaine `APPROVED/REJECTED`, éligibilité enrichissement | **PASS** | `qualification.controller.ts` (routes `/qualifications*`, `/review*`) ; `qualification-review.policy.ts` ; 16 suites `qualification/__tests__` ; configuration keywords/competitors CRUD ; **écriture `qualification_config` (auto_exclude) absente** |
| `qualification/configuration` | CRUD mots-clés et concurrents, GET config qualification | **PARTIEL** | `project-configuration.controller.ts` : pas de `PATCH qualification-config`, pas d'écriture `auto_exclude` ; `Project.qualification_config` lisible seulement |
| `qualification/tagging` | Définitions par projet (seed/crud), propositions d'étiquettes validées, validation humaine, localisation preuve | **PARTIEL** | `tagging.service.ts` + `tagging.controller.ts` ; `InformationTag=0` en base ; **aucun appelant applicatif hors controller** ; UI limitée aux définitions |
| `ai-enrichment` | Deux prompts (faits+citations puis analyse stratégique), `ProjectContext`, validation stricte, vérification exacte des citations, preuves localisées, QCV, versions, tentatives, retry-failed | **PASS (code) / BLOQUÉ (exécution)** | `ai-enrichment.service.ts` ; `two-stage-schema.ts` ; `project-context.service.ts` ; 9 suites ; E2E 2026-12-16 : `processed=0`, `failed=2` (LLM externe) |
| `evidence` | Lecture seule des preuves et résumé (vérifiées/exploitables/exclues/UNKNOWN/notes) | **PASS** | `evidence.controller.ts`, `evidence.service.ts`, `evidence.service.spec.ts` |
| `source-registry` | Notes A–E, historique de version, override projet, `qcv_config` en lecture | **PARTIEL** | `source-registry.controller.ts` ; **E3** pas d'historique des overrides ; **E4** pas d'API d'écriture `qcv_config` |
| `analyse` | Dashboard projet, stats, résultats paginés ; `analyseProject` stub renvoyant `analysed: 0` ; méthodes mortes (`detectSentiment`, `detectTrend`, `extractKeywords`) | **PARTIEL** | `analyse.service.ts` ; le frontend `AnalysePage.tsx` consomme les vraies API ; le stub doit être retiré ou implémenté |
| `insight-engine` | Tendances, signaux faibles, anomalies, insights d'hypothèse basés QCV, génération manuelle | **PARTIEL** | `insight-generator.service.ts`, `trend-detection.service.ts`, `weak-signal.service.ts`, `anomaly-detection.service.ts`, `hypothesis-insight.service.ts` ; sources = JSON `EnrichedItem`, pas `Evidence` ; `Insight` sans preuve rattachée ; génération manuelle uniquement |
| `alertes` | Cron horaire, alertes sur `relevance_score`/`hypothesis_impact`, envoi email par article | **PARTIEL** | `alertes.service.ts` ; seuils fixes `0.8/0.6` ; modèle `Alert` sans `type/severity/reason/dedupe_key/payload/evidence_ids` |
| `reports` | Rapport HTML projet (QCV, hypothèses, top items), téléchargement | **PARTIEL** | `reports.service.ts` ; pas de risques/criticité/CRAAP/bruit ; pas de preuve citée avec localisation |
| `ai-copilot` | `suggest`, `refine`, `project` (`generate`/`correct`/`chat`) génériques | **PARTIEL** | `ai-copilot.controller.ts` ; pas de RAG sourcé, pas de preuve vérifiée, pas de validation schéma complète |
| `noise` | Taux de bruit project/plan/période, lecture seule | **PASS** | `noise.service.ts`, `noise.calculator.ts`, `noise.controller.ts`, 3 suites, page `ProjectNoisePage.tsx` |
| `collection-engine` | RSS, WEB (HTTP + navigateur), PDF URL, upload, API JSON, déduplication par `(project_id, hash)` | **PASS** | `collection.manager.ts`, `connectors/*`, `source-router.service.ts` ; limites §2.5 |

### 2.2 Modèles de données

Existants et réutilisables (aucun doublon à créer) :
- `RawItem` (`source_type`, `source_name`, `source_url`, `article_url`, `file_path`, `published_at`, `fetched_at`, `collection_plan_id`, `metadata`, `hash`, unicité `(project_id, hash)`) ;
- `ProcessedItem` (contenu nettoyé, métadonnées paragraphes/qualité/doublon, identité `(project_id, id)`) ;
- `DocumentQualification` (append-only, `supersedes_id`, snapshot config, décision auto) ;
- `DocumentQualificationReview` (append-only, distinct de la décision auto) ;
- `EnrichedItem` + `EnrichedItemVersion` (versions archivées, `raw_response` contient les deux sorties validées) ;
- `Evidence` (citation exacte, `quote_hash`, polarité, poids, fiabilité figée, `paragraph_index`, `char_start`, `char_end`, `page_number`, unicité `(project_id, id)`) ;
- `InformationTag` + `ProjectTagDefinition` (8 dimensions, alias, définitions système, contraintes SQL anti-auto-validation LLM : test `tag-schema.spec.ts`) ;
- `SourceRegistry`, `SourceRegistryHistory`, `ProjectSourceOverride` ;
- `HypothesisEvaluation` (QCV pondéré, motifs, preuves vérifiées/exploitables/exclues/indépendantes) ;
- `WeakSignal`, `TrendPoint`, `Insight` (à conserver comme dérivés, pas comme source de vérité stratégique) ;
- `Alert`, `Report`, `EnrichmentAttempt`, `ProjectKeyword`, `Competitor`.

Absents du schéma (à créer de façon additive dans le Lot 4a, selon sous-lots) :
- `CraapEvaluation` (P8 contenu) ;
- `StrategicSignal` + `SignalEvidence` (P10) ;
- `ProjectQuestion` (P11) ;
- `Risk` (+ justifications, preuves, historique d'évaluations, seuils projet) et `Recommendation` (P12) ;
- `ObjectiveSmartEvaluation` (SMART facultatif) ;
- champs de provenance analytique sur `Evidence` : `document_type`, `extraction_version`, `status` (`PERTINENT`/`OUT_OF_SCOPE`/`TO_REVIEW`/`REJECTED_NOISE`) — non présents ;
- champs `Alert` étendus : `type`, `severity`, `dedupe_key`, `reason`, `payload`, `evidence_ids` — non présents ;
- `Project.alert_config` et configuration de seuils de criticité (`risk_config`) — non présents (`Project.qcv_config`, `Project.qualification_config` existent).

### 2.3 Fonctionnalités analytiques demandées (15)

| # | Fonctionnalité | État réel | Fichier / constat principal |
|---:|---|---|---|
| 1 | Détection du bruit et des doublons | **PARTIEL** | Doublons exacts `(project_id, hash)`, qualité de contenu, publicité, quasi-doublons en métadonnées, `noise` API+UI ; manquent `InformationStatus`, syndication sémantique, exclusion automatique (volontairement absente) |
| 2 | Extraction des informations élémentaires | **PARTIEL** | Paragraphes/offsets dans `ProcessedItem.metadata.paragraphs`, Prompt 1 faits+citations, `Evidence` localisée ; nouvelle exécution LLM actuellement bloquée (fournisseurs) |
| 3 | Vérification des citations | **PASS (code)** | `quote-verification.ts`, `findExactQuote`, test exact, rejet des citations introuvables ; preuve = rejetée, jamais corrigée ; résultat nouvelle exécution `NON VÉRIFIABLE` |
| 4 | Classification et étiquetage multi-dimensions | **PARTIEL** | Schéma `InformationTag`/`ProjectTagDefinition`, service et routes prêts, règles testées ; **non branché** au pipeline (`InformationTag=0`), pas d'UI preuve |
| 5 | Évaluation de la pertinence | **PARTIEL** | Mots-clés `REQUIRED/CONTEXT/EXCLUDED`, périmètres, concurrents côté qualification ; `relevance_score` LLM validé 0..1 ; `Evidence.relevance` ; pas de calibration documentée |
| 6 | Évaluation CRAAP | **PARTIEL** | Source : `SourceRegistry` A–E + `UNKNOWN` explicite + snapshot preuve = PASS ; **contenu : ABSENT** (aucun modèle, Currency/Relevance/Authority/Accuracy/Purpose non évalués comme `CraapEvaluation`) |
| 7 | Calcul QCV | **PASS (code) / PARTIEL (configuration)** | `qcv-status.ts` pondéré + motifs + indépendance + seuils `qcv_config` lus ; seuils de décision `0.4/0.1/-0.4` codés en dur (E4), `qcv_config` non modifiable par API/UI |
| 8 | Croisement des preuves | **ABSENT** | Pas de regroupement structuré par acteur/axe/hypothèse/événement ; seuls les compteurs par hypothèse existent |
| 9 | Convergences et contradictions | **ABSENT** | Polarités `SUPPORT`/`CONTRADICT`/`NEUTRAL` conservées et comptées par hypothèse ; pas de détection de convergence/contradiction entre preuves |
| 10 | Tendances et signaux faibles | **PARTIEL** | Moteurs existants (fréquence/thème/entité, seuils) et stockage `WeakSignal`/`TrendPoint`/`Insight` ; non adossés aux `Evidence` ; pas de `StrategicSignal` |
| 11 | Évaluation des hypothèses | **PARTIEL** | QCV par hypothèse + motif + preuves exploitables/indépendantes ; pas de lacunes explicites ni liste de preuves liées dans l'évaluation ; E7 (recalcul après réaffectation) non traité |
| 12 | Évaluation des objectifs | **ABSENT** | CRUD objectifs seulement ; pas d'évaluation SMART |
| 13 | Risques et opportunités | **PARTIEL (génération) / ABSENT (modèle)** | Prompt 2 produit `opportunities/threats/risks/advantages` avec `factIds` validés, stockés uniquement dans `raw_response` ; aucun modèle `Risk`, aucune probabilité/impact, aucune matrice, aucune validation humaine |
| 14 | Recommandations | **PARTIEL / ABSENT** | Prompt 2 produit `recommendations` avec `factIds`, stockées dans `raw_response` ; pas de modèle, pas de statut `PROPOSED/VALIDATED/REJECTED`, pas d'écran |
| 15 | Alertes et rapports | **PARTIEL** | Alertes basiques + rapport HTML QCV ; alertes sur seuils fixes LLM, sans sévérité/déduplication/raison/preuves ; rapport sans risques/CRAAP/bruit |

### 2.4 Frontend

Pages qui appellent réellement les API (aucune donnée fictive détectée dans les pages inspectées) :
- `DashboardPage.tsx` : dashboard utilisateur, insights, signaux faibles, tendances, anomalies, alertes, copilote.
- `ProjectInsightDashboardPage.tsx` : onglets `overview`/`hypotheses`/`feed`/`evidence`/`synthese` ; preuves et résumé via `evidenceService` ; QCV via `getHypothesisEvaluations` ; job via `getJobs`.
- `AnalysePage.tsx` : dashboard, stats, résultats enrichis ; export rapport HTML.
- `ProjectNoisePage.tsx`, `ProjectSourceReliabilityPage.tsx`, `ProjectTagDefinitionsPage.tsx`, `ProjectQualificationsPage.tsx`, `ProjectReviewPage.tsx`, `ProjectQualificationConfigPage.tsx`, `ProjectProcessedItemsPage.tsx`, `ProjectEnrichedItemsPage.tsx`, `AlertesPage.tsx`, `GraphPage.tsx`.

Écrans manquants :
- matrice de criticité 5×5 et liste des risques ;
- signaux stratégiques sourcés / convergences / contradictions ;
- recommandations et validation analyste ;
- questions de veille et réponses sourcées ;
- évaluation CRAAP contenu (par document) ;
- étiquettes sur preuves (proposer/valider/afficher) : seule la gestion des définitions existe ;
- restitution des opportunités/menaces/risques/recommandations issus de l'étage 2 ;
- éventuel écran historique des overrides source (E3) et configuration QCV (E4).

Indicateurs potentiellement trompeurs :
- `ProjectEnrichedItemsPage.tsx` et le fil `ProjectInsightDashboardPage.tsx` affichent `hypothesis_impact`, `relevance_score`, `sentiment` issus du LLM par document comme des indicateurs d'analyse, sans rappel systématique que seul le QCV conclut (E1 partiellement corrigé, encore présent au niveau document) ;
- `Insight` porte un champ `confidence` heuristique (fréquence, sévérité) affiché dans le flux d'insights du dashboard ; ce n'est **pas** une confiance fondée sur les preuves ;
- alertes déclenchées sur `relevance_score ≥ 0.8` et `hypothesis_impact` LLM : ce sont des indicateurs documentaires, pas un niveau de soutien QCV (le message le précise mais la règle reste fixe et non configurable) ;
- `AnalysePage` présente « Analyse stratégique » mais `analyseProject` est un stub (`analysed: 0`) ; aucune analyse stratégique sourcée n'est produite par cette route.

### 2.5 Collection Engine multicanale (audit séparé)

| Canal | Collecte réelle | Extraction / normalisation | Déduplication | Provenance conservée | Erreurs / mises à jour | Qualification → enrichissement | Tests | Verdict |
|---|---|---|---|---|---|---|---|---|
| **PDF / fichiers** | Upload PDF/DOCX/TXT (`upload`) + PDF découvert par URL (`pdf-scraper`) | Extraction texte (pas d'OCR), pages dans `metadata.pdf`, `RawItem.content_raw` | Hash octets / URL scopé `(project_id, hash)` | `source_type` PDF/UPLOAD/DOCUMENT, `source_url`, `article_url`, `file_path`, `metadata.pdf`, `published_at`, `fetched_at`, `collection_plan_id` | Échecs d'extraction tracés, pas de suppression ; pas de re-extraction automatique | Même chaîne `ProcessedItem → Qualification → Enrichment` ; E2E 2026-12-16 PASS jusqu'à l'enrichissement | `upload-extraction`, `pdf-extraction/*`, `pipeline-pdf`, `collection-pdf-extraction` | **PASS** (limite OCR) |
| **WEB** | `WebService` (HTTP + `cheerio`) + `SourceRouter` (bascule Playwright encadrée : budget, SSRF, robots) | Extraction texte d'articles, détection de flux RSS déguisé | Hash `sha256(titre + url)` scopé projet | `source_type=WEB`, `source_url`, `article_url`, `metadata.provenance` (`connector`, `rendering`, `reason`) | Échec HTTP = échec de source compté ; mode AUTO/HTTP_ONLY/BROWSER | Même chaîne ; pas de spec dédiée à la collecte WEB complète (seul `browser-connector.spec.ts` + fixtures) | **PARTIEL** (connecteur réel, extraction fragile, tests partiels) |
| **RSS** | `RssService` (`rss-parser`), option scrape article | Titre/lien/contenu, normalisation des dates UTC (`published-date.ts`) | Hash `sha256(titre+lien)` scopé projet | `source_type=RSS`, `source_name`, `source_url`, `article_url`, `published_at`, `metadata.published_date`, `feedTitle` | `pubDate` absente → `null`, jamais inventée ; erreurs de source journalisées | Même chaîne | Tests `published-date`, `collection-quality-lot3`, `keyword.filter`, `collection-manager-dedup` ; pas de spec RSS dédiée isolée | **PARTIEL** (connecteur réel, couverture de test limitée) |
| **API** | `CollectionManager.fetchApiSource` (GET/POST via `PoliteHttp`, en-têtes + `api_key` en `metadata`) | JSON tableau, `items`, `data` ou objet unique → titre/contenu/url ; date normalisée | Hash `sha256(titre+contenu+url)` scopé projet | `source_type=API`, `source_url` (= URL endpoint), `article_url`, `source_name`, `collection_plan_id` ; **pas d'identifiant de connecteur/source dédié sur `RawItem`** | Même `PoliteHttp` (SSRF, robots, cadence, 2 Mo max, redirections revalidées) ; pas de pagination/auth avancée | Même chaîne | Test `collection-pdf-extraction.spec.ts` (source API via `PoliteHttp`) | **PASS avec limites** (pas de mapping/pagination, clé API dans métadonnées source à sécuriser) |

Constat transverse multicanale :
- le **modèle commun** `RawItem`/`ProcessedItem` est bien partagé par les 4 canaux et conserve le type de source, les URL, les dates et le plan de collecte ;
- le **taux de bruit** et la **déduplication** sont communs ; la déduplication exacte est scopée par projet ;
- **écart de provenance** : `RawItem` ne porte pas l'identifiant de `CollectionPlanSource` (le « connecteur »), seulement `collection_plan_id`, `source_name`, `source_type` ; aucune référence au contenu original au-delà de `content_raw` / `file_path` ; `Evidence` ne porte aucune provenance de canal directe (elle est reconstituable par jointure `EnrichedItem → ProcessedItem → RawItem`, non exposée dans l'API preuve) ;
- pas de champ `connector_id` ni de snapshot de la source ; pas de test E2E navigateur des canaux RSS/WEB/API dans cet audit ; seul l'upload PDF a été déroulé en vrai navigateur le 2026-12-16.

### 2.6 Tests existants

- Backend : **87 fichiers `*.spec.ts`** (dont 3 tests d'intégration conditionnels base/MinIO). Couverture notable : qualification (16 suites), enrichissement deux étages (9 suites), processing (14 suites), tagging (3 suites), noise (3 suites), source registry, evidence, auth, storage, upload, collection.
- Frontend : **aucun runner de test** (`package.json` : `dev`, `build`, `lint`, `preview`). Le script Playwright de l'audit E2E est ponctuel, non commité.
- Les tests n'ont pas été rejoués dans cette mission d'audit ; ils constituent la base de non-régression à conserver et à étendre.

---

## 3. Cartographie des flux et dépendances

### 3.1 Flux actuel réel

```
Collecte (RSS / WEB / PDF-URL / API) + Upload PDF
        │
        ▼
RawItem (hash scopé projet, provenance)
        │  POST /projects/:id/process  ou cron rattrapage
        ▼
ProcessedItem (nettoyage, paragraphes, qualité, publicité, quasi-doublon)
        │  déclenchement automatique après DONE (+ routes qualification)
        ▼
DocumentQualification (KEEP / REVIEW / EXCLUDE, append-only)
        │  file REVIEW + décision humaine
        ▼
DocumentQualificationReview (APPROVED / REJECTED, append-only)
        │  POST /projects/:id/enrich  (sélection KEEP + REVIEW approuvé)
        ▼
AiEnrichmentJob ──> EnrichmentAttempt
        │  LLM étage 1 (faits + citations) → validation → citations vérifiées
        │  LLM étage 2 (analyse) → validation
        ▼
EnrichedItem (+ EnrichedItemVersion) + raw_response {factual, strategic}
        ├──> Evidence (citation exacte, localisation, polarité, poids)
        └──> HypothesisEvaluation (QCV pondéré, motif)

WeakSignal / TrendPoint / Insight  ← moteurs actuels sur EnrichedItem JSON
Alert / Report                     ← cron alertes (seuils fixes) / HTML
```

Aucun orchestrateur ne chaîne Collecte → Traitement → Qualification → Enrichissement. La qualification est déclenchée après traitement ; l'enrichissement est explicite (UI/API). Les étapes `InformationTag`, `CraapEvaluation`, `StrategicSignal`, `Risk`, `Recommendation` n'existent pas dans le flux.

### 3.2 Appels réels entre modules

| Appelant | Appelé | Preuve |
|---|---|---|
| `processing` | `QualificationService` (après `ProcessedItem DONE`) | `processing.service.ts` (T-5.11) |
| `ai-enrichment` | `ProjectContextService`, `LlmProviderService`, `SourceRegistryService`, `Qualification` (éligibilité via `DocumentQualificationReview`) | `ai-enrichment.service.ts` |
| `evidence` | `SourceRegistryService` (seuils QCV en lecture) | `evidence.service.ts` |
| `insight-engine` | `EnrichedItem`, `HypothesisEvaluation` | services insight |
| `alertes` | `EnrichedItem`, `Alert`, mail | `alertes.service.ts` |
| `reports` | `EnrichedItem`, `HypothesisEvaluation`, structure projet | `reports.service.ts` |
| `noise` | `RawItem`, `ProcessedItem`, `DocumentQualification`, `CollectionJob` | `noise.service.ts` |
| `tagging` | **aucun appelant applicatif** (seulement controller + tests) | grep `InformationTag` |
| `analyse` | `EnrichedItem`, `HypothesisEvaluation`, `RawItem`, `ProcessedItem` | `analyse.service.ts` |

### 3.3 Dépendances cibles entre preuves, QCV, signaux et hypothèses

```
Document (ProcessedItem)
   │
   ▼
Evidence vérifiée (citation exacte + localisation + polarité)
   ├──> Étiquettes multi-dimensions (InformationTag validées)      [P9]
   ├──> CRAAP contenu (CraapEvaluation) + fiabilité source         [P8]
   │
   ▼
HypothesisEvaluation (QCV pondéré = Σ(w·p)/Σw, motifs, indépendance) [P1/P2]
   │
   ▼
Croisement / signaux stratégiques (StrategicSignal ← Evidence)       [P10]
   ├──> convergences / contradictions / évolutions / répétitions
   ├──> sources indépendantes distinctes du nombre de preuves
   │
   ├──> Réponses sourcées aux questions de veille (ProjectQuestion)   [P11]
   │
   ▼
Risques (P, I justifiés ; criticité = P×I calculée backend)            [P12]
Recommandations (PROPOSED → VALIDATED/REJECTED par l'analyste)         [P12]
   │
   ▼
Alertes expliquées + rapports + Insights dérivés                       [P12/P6]

Évaluation SMART des objectifs : indépendante, facultative, non bloquante [P11/P12]
```

Règles de dépendance à respecter :
- le **QCV** dépend des preuves vérifiées, de la fiabilité source, du seuil de pertinence et de `qcv_config` ; il ne dépend ni des signaux ni des risques ;
- les **signaux** dépendent des preuves étiquetées et de la mesure d'indépendance (syndication), pas du QCV ;
- un **risque** dépend d'un signal ou d'un ensemble de preuves identifié ; sans P et I justifiés, **aucune criticité** n'est calculée ;
- une **alerte** dépend d'un signal, d'un risque ou d'une règle projet configurable ;
- les **insights** (`Insight`) sont une vue dérivée des signaux/preuves, jamais une source de vérité parallèle ;
- les sorties LLM brutes actuelles (`raw_response.strategic.risks/recommendations`) ne sont **pas** une table métier et ne doivent pas être consommées telles quelles comme conclusion.

---

## 4. Écarts entre architecture cible et code réel

### 4.1 Par phase

| Phase | Contenu cible | État réel | Écart principal |
|---|---|---|---|
| **P1/P2** | Preuves, citations, QCV, registre source A–E | **PASS** (code) | Aucun sur le calcul ; configuration QCV non modifiable (E4) |
| **P2b** | E1/E2/E6 (confiance LLM ≠ soutien, UNKNOWN visible, preuves exploitables) | **PARTIEL** | Corrigé dans insights/rapports/écrans de conclusion ; reste l'affichage de `hypothesis_impact`/`relevance_score` LLM au niveau document (`ProjectEnrichedItemsPage`, flux insights) |
| **P3** | Qualification, revue humaine, configuration | **PASS** (moteur + revue) / **PARTIEL** (config) | Écriture `qualification_config` (`auto_exclude`, `gate_collection`) absente en API/UI |
| **P7** | Bruit, statuts, raisons, taux | **PARTIEL** | Mesure du bruit + quasi-doublons + publicité présents ; `InformationStatus` / `Evidence.status` absents ; pas de syndication sémantique |
| **P8** | CRAAP source + contenu, repli UNKNOWN | **PARTIEL** | Source A–E + UNKNOWN + snapshot = PASS ; **bloc 5 critères + `CraapEvaluation` absent** |
| **P4** | Deux prompts, `ProjectContext`, validation JSON, citations | **PASS (code) / BLOQUÉ (exécution)** | Mise en œuvre T-5.9 complète et testée ; E2E réel bloqué par les fournisseurs LLM (Mistral 403, Groq 404, Ollama `EAI_AGAIN`) |
| **P9** | Extraction paragraphe/offsets/page, étiquetage multi-dimensions, `ProjectTagDefinition` | **PARTIEL** | Localisation preuve + schéma + service présents ; **étiquetage non branché au pipeline, 0 étiquette en base**, pas d'UI preuve, `Evidence.status` absent |
| **P10** | Croisement, syndication, `StrategicSignal`, `SignalEvidence` | **ABSENT** | Aucun modèle, aucune détection de convergence/contradiction, aucune agrégation par sources indépendantes au-delà de `independence_key` |
| **P11** | `ProjectQuestion`, réponses sourcées par dimension | **ABSENT** | Pas de modèle de question, pas de RAG sourcé ; `ai-copilot` générique non sourcé |
| **P12** | `Risk` (P×I), `Recommendation`, `Alert` typée + digest, matrice 5×5 | **ABSENT** (génération brute non normalisée) | Prompt 2 sort des risques/recommandations dans `raw_response` ; aucun modèle, aucun calcul P×I, aucune matrice, aucun écran ; `Alert` basique à seuils fixes |
| **P6** | Insight Engines réécrits sur signaux sourcés | **PARTIEL** | Moteurs existants mais alimentés par JSON LLM, sans preuve rattachée ; génération manuelle |
| **P13** | Corpus annoté, précision/rappel, faux positifs citations | **ABSENT** | Aucun corpus de mesure ni rapport reproductible |

### 4.2 Écarts E3 à E7

| # | Écart | État réel |
|---|---|---|
| E3 | Historique des overrides source | **ABSENT** : `ProjectSourceOverride` sans table d'historique, pas d'identifiant/version dans le snapshot preuve |
| E4 | `qcv_config` modifiable + seuils paramétrables | **PARTIEL** : `qcv_config` lu par les services ; pas d'API/UI d'écriture ; seuils `0.4/0.1/-0.4` codés en dur dans `qcv-status.ts` |
| E5 | Retry borné, backoff, verrou, tentative tracée | **PARTIEL** : `EnrichmentAttempt` et `retry-failed` existent ; pas de `max_attempts`/`next_retry_at`/backoff configurés |
| E6 | Preuves vérifiées vs exploitables | **PASS** : champs `exploitable_evidence_count`, `excluded_low_relevance_count`, exposés et affichés |
| E7 | Recalcul après réaffectation d'hypothèse | **ABSENT** : pas de réaffectation multi-hypothèses ni recalcul double |

### 4.3 Complément obligatoire — Matrice de criticité des risques

Audit de l'existant :
- aucun modèle de risque, aucune probabilité/impact, aucun calcul `P × I`, aucune matrice 5×5, aucun historique d'évaluation, aucun seuil configurable par projet ;
- le prompt stratégique produit déjà des `risks` avec `statement`, `rationale` et `factIds` vérifiés, mais sans dimension P/I et sans persistance dédiée : **non exploitable pour une priorisation** ;
- `Alert` n'a ni `severity` ni `type` ; les anciens `Anomaly.severity` et `hypothesis_impact` ne sont pas des criticités.

Cible à intégrer au Lot 4a (sous-lot 4a-6) :
- échelles entières **P 1–5** et **I 1–5**, chacune avec justification écrite ;
- calcul **déterministe backend** `criticité = P × I` (1–25), jamais fourni par le LLM ; le LLM peut proposer P, I et les justifications, le backend valide les bornes/entiers et recalcule ;
- matrice **5×5** interactive et seuils **configurables par projet** (défauts proposés : `1–4 faible`, `5–9 modéré`, `10–14 élevé`, `15–25 critique`) stockés dans une configuration projet additive (`risk_config`) ;
- preuves rattachées (**relation risque ↔ `Evidence`**), source du risque lisible ;
- **historique des évaluations** (append-only) et **validation humaine** (`PROPOSED` → `VALIDATED` / `REJECTED`) ; jamais de criticité sans risque identifié et justifié ;
- aucune confusion autorisée entre **confiance LLM**, **qualité des preuves** et **probabilité du risque**.

### 4.4 Complément obligatoire — Évaluation de LangChain et LangGraph

Constat sur le code réel :
- aucune dépendance LangChain/LangGraph dans `backend/package.json` ni dans le frontend, aucun service Python, aucun orchestrateur externe ;
- orchestration actuelle **native NestJS** : `CollectionManager`, `ProcessingService`, `QualificationService`, `AiEnrichmentService` (deux étages, `ProjectContext`, validation stricte, vérification backend des citations), `LlmProviderService` (Mistral → Groq → Ollama, appels HTTP directs, retries 429/5xx, lots de 5 séquentiels, contenu tronqué à 3 000 caractères) ;
- état et traçabilité déjà en base : `CollectionJob`, `ProcessingJob`, `AiEnrichmentJob`, `EnrichmentAttempt`, `EnrichedItemVersion`, `DocumentQualificationReview`, `Evidence` ;
- prompts et sorties JSON validés par des validateurs TypeScript dédiés (`two-stage-schema.ts`, `enrichment-schema.ts`).

| Option | Avantages | Limites / coûts | Verdict pour le Lot 4a |
|---|---|---|---|
| **Conserver l'orchestration NestJS actuelle** | Un seul langage, un seul déploiement, règles et calculs déjà côté backend, traçabilité en base, aucun risque de duplication Python/NestJS, maintenance maîtrisée | Workflows multi-étapes à état (reprise, humain dans la boucle, branches) à coder explicitement ; pas de graphe visuel | **Recommandé** pour le Lot 4a |
| **LangChain pour composants LLM/RAG** | Prompts, outils, récupération documentaire, intégrations, sorties structurées ; utile si RAG documentaire complexe en P11 | Introduit un second écosystème ; les validations métier et calculs doivent rester côté NestJS ; bénéfice non démontré tant que les prompts actuels passent déjà la validation stricte | **Non retenu maintenant** ; réévaluation possible pour le RAG de P11 si besoin réel |
| **LangGraph pour workflows IA complexes** (éventuellement avec LangChain) | Graphe à état, conditions, boucles, reprise après erreur, validation humaine, agents ; pertinent si les étapes P10–P12 deviennent un enchaînement long avec branches et pauses analyste | Service Python ou JS supplémentaire, dépendances et surface de maintenance accrues ; risque de dupliquer la logique métier NestJS et de sortir le calcul du backend | **Option d'architecture à évaluer plus tard**, pas une obligation ; aucun ajout pendant le Lot 4a |

Comparaison avec les besoins réels : les étapes actuelles sont majoritairement **déterministes et séquentielles** (collecte → traitement → qualification → enrichissement explicite). Les besoins de reprise existent déjà partiellement (`EnrichmentAttempt`, `retry-failed`, `DocumentQualificationReview`). La valeur de LangGraph n'est démontrée que si un workflow multi-agents ou un graphe conditionnel complexe avec pauses humaines devient nécessaire. **Recommandation : rester en NestJS natif pour le Lot 4a**, et réexaminer LangChain/LangGraph formellement après P10–P11 avec des critères (nombre d'étapes, reprises, coût de maintenance, performance, déploiement).

Contraintes d'architecture maintenues, quelle que soit l'option :
- le backend reste responsable des règles métier et de tous les calculs (QCV, P×I, seuils, vérification des citations) ;
- l'IA ne valide jamais seule une décision stratégique ;
- les workflows conservent leur état et leur traçabilité (base, historique, versions) ;
- une erreur LLM est récupérable sans perte de données ;
- multicanal PDF/Web/RSS/API conservé ;
- pas de dépendance inutile ni de duplication NestJS/Python.

---

## 5. Risques techniques et méthodologiques

| # | Risque | Nature | Impact | Mitigation / règle |
|---:|---|---|---|---|
| R1 | Fournisseurs LLM indisponibles (Mistral 403, Groq 404, Ollama `EAI_AGAIN`) | Externe / environnement | Enrichissement effectif et nouvelles preuves bloqués ; QCV non vérifiable sur nouveaux documents | Ne pas déclarer l'enrichissement validé ; prévoir fournisseur local ou clés valides avant les sous-lots dépendant du LLM ; les sous-lots déterministes passent en premier |
| R2 | Aucune donnée `InformationTag`, `CraapEvaluation`, `StrategicSignal`, `Risk`, `Recommendation` en base | Structurel | Impossible de tester les parcours aval sur données réelles actuelles | Sous-lots progressifs avec migrations additives, tests unitaires/intégration, jeux de données de test locaux |
| R3 | Sorties stratégiques LLM (`raw_response`) non normalisées | Méthodologique | Risque de confondre génération LLM et connaissance validée | Ne pas lire `raw_response` comme conclusion ; normaliser en `StrategicSignal`/`Risk`/`Recommendation` avec validation backend + analyste |
| R4 | Confusion `confidence` LLM / soutien QCV / probabilité de risque encore visible sur certains écrans document | Méthodologique | Décision erronée | Étiqueter explicitement « confiance de génération » ou masquer au niveau document ; afficher QCV + motif pour toute conclusion |
| R5 | `hypothesis_impact`/`relevance_score` LLM utilisés par alertes et pages enrichies | Méthodologique | Alertes non fondées sur des preuves ni un risque | Remplacer progressivement les règles d'alerte par signaux/risques/preuves ; configurer les seuils par projet |
| R6 | Seuils QCV codés en dur (`0.4/0.1/-0.4`), `qcv_config` et `qualification_config` non modifiables | Technique / produit | Non-généricité, non-conformité multi-projets | 4a-1 : API + UI de configuration, valeurs par défaut neutres, tests multi-projets |
| R7 | Syndication non détectée au-delà du quasi-doublon de traitement | Méthodologique | Dix reprises d'une même dépêche pourraient être comptées comme sources distinctes | P10 : détection de syndication + `independent_sources` distinct du nombre de preuves ; conserver `independence_key` par domaine |
| R8 | Provenance multicanale partielle sur `Evidence` (pas de `connector_id`, type de source non figé sur la preuve) | Technique / auditabilité | Citation non rattachable directement à son canal et à son plan source | Ajouter des champs/additions de provenance ou une vue de jointure exposée ; ne jamais inventer les métadonnées manquantes |
| R9 | `analyseProject` = stub et méthodes mortes à lexiques français codés en dur | Technique / généricité | Fausse impression de fonctionnalité ; hardcodes secteur/langue | Retirer/mettre derrière un flag ou implémenter dans un sous-lot dédié ; supprimer les hardcodes avec validation |
| R10 | Pas de runner de test frontend ; script E2E ponctuel non versionné | Qualité | Régressions UI non détectées en CI | Ne pas créer d'infrastructure lourde sans accord ; prévoir tests ciblés ou campagne E2E manuelle documentée par sous-lot |
| R11 | Alertes créées par article, sans déduplication ni raison structurée | Produit / méthodologique | Bruit, emails multiplies, absence de justification | P12 : `Alert` étendue, `dedupe_key`, `reason`, `payload`, `evidence_ids`, digest |
| R12 | `Project.keywords` et `Scope` historiques coexistent avec `ProjectKeyword`/`ProjectPerimeter` | Technique | Dérive de source de vérité | Ne pas alimenter `Scope` ; documenter `ProjectKeyword`/`ProjectPerimeter` comme référence |
| R13 | `api_key` des sources API stockée dans `CollectionPlanSource.metadata` | Sécurité | Exposition potentielle si non masquée | Vérifier le masquage à l'exposition, limiter l'accès, envisager un stockage dédié dans un lot sécurité (hors Lot 4a si non autorisé) |
| R14 | `EnrichedItem` peut rester en version 1 / partiellement traité après erreurs LLM | Exploitation | Analyses hétérogènes | Conservé sans perte ; afficher l'état des tentatives ; ne pas recalculer silencieusement |

---

## 6. Périmètre recommandé du Lot 4a

### 6.1 Dans le périmètre

Le Lot 4a couvre la **chaîne analytique après qualification**, dans l'ordre des dépendances réelles :
1. rendre configurable et exploitable le socle existant (`qcv_config`, `qualification_config`, preuves localisées, étiquetage, recalcul) ;
2. compléter l'évaluation CRAAP contenu (P8) ;
3. brancher l'étiquetage multi-dimensions au pipeline (P9) ;
4. construire le croisement et les signaux stratégiques sourcés (P10) ;
5. ajouter les questions de veille sourcées (P11) ;
6. ajouter risques P×I / matrice 5×5, recommandations et alertes expliquées, plus SMART objectifs (P12) ;
7. dériver les insights des signaux sourcés (P6) ;
8. poser la mesure méthodologique reproductible (P13).

### 6.2 Hors périmètre / à ne pas faire prématurément
- ne pas ajouter LangChain ni LangGraph ;
- ne pas reconstruire `Evidence`, QCV, registre source, qualification, bruit, extraction PDF/Web/RSS/API, `InformationTag`/`ProjectTagDefinition` ;
- ne pas implémenter P10–P12 avant P8–P9 stabilisés (les preuves étiquetées sont la matière première) ;
- ne pas basculer les conclusions vers `raw_response` ou `hypothesis_impact` LLM ;
- ne pas activer d'exclusion automatique supplémentaire sans mesure avant/après ;
- ne pas modifier la logique de qualification ni les décisions humaines append-only existantes ;
- ne pas créer de doublons de modèles (`StrategicSignal` ≠ nouveau `Insight` ; `Risk` ≠ `Anomaly` ; `ProjectQuestion` reprend `CollectionPlan.question`).

### 6.3 Tables existantes à réutiliser

| Besoin | Table existante | Usage dans le Lot 4a |
|---|---|---|
| Document / contenu | `RawItem`, `ProcessedItem` | source de preuve et provenance |
| Sélection | `DocumentQualification`, `DocumentQualificationReview` | statut et éligibilité inchangés |
| Preuve | `Evidence` | extension additive uniquement |
| Fiabilité source | `SourceRegistry`, `SourceRegistryHistory`, `ProjectSourceOverride` | P8 source déjà couvert |
| Étiquette | `InformationTag`, `ProjectTagDefinition` | brancher le pipeline et exposer l'UI |
| Hypothèse | `ProjectHypothesis`, `HypothesisEvaluation` | QCV, recalcul E7, lacunes |
| Cadrage | `ProjectObjective`, `ProjectAxis`, `CollectionPlan.question` | source des questions de veille avant `ProjectQuestion` |
| Alertes / rapports | `Alert`, `Report` | extension additive pour P12 |
| Insights | `WeakSignal`, `TrendPoint`, `Insight` | à dériver des signaux en P6 ; ne pas dupliquer |
| Config projet | `Project.qcv_config`, `Project.qualification_config` | exposer l'écriture ; ajouter `risk_config`/`alert_config` en additif |

### 6.4 Extensions de schéma prévues (toutes additives, aucune suppression)

| Sous-lot | Extension proposée | Justification |
|---|---|---|
| 4a-1 | aucune migration de schéma obligatoire (API/UI + logique) ; éventuel index si besoin de lecture | configuration et exploitation du socle |
| 4a-2 | modèle `CraapEvaluation` (+ index document/version) | CRAAP contenu, une ligne par document et version d'analyse |
| 4a-3 | `Evidence.status` (nouvel enum `InformationStatus`) si retenu ; éventuelles colonnes de provenance preuve (`document_type`, `extraction_version`) | statut d'information et provenance par canal |
| 4a-4 | modèles `StrategicSignal`, `SignalEvidence` (+ enums type/statut) | connaissance stratégique sourcée, anti-doublon avec `Insight` |
| 4a-5 | modèle `ProjectQuestion` (reprise de `CollectionPlan.question`, sans suppression) | questions de veille rattachées, réponses sourcées |
| 4a-6 | modèles `Risk`, `RiskEvaluation` (historique append-only), `RiskEvidence`, `Recommendation`, `ObjectiveSmartEvaluation` ; colonnes `Alert` (`type`, `severity`, `dedupe_key`, `reason`, `payload`, `evidence_ids`) ; `Project.risk_config`, `Project.alert_config` | matrice P×I, validation humaine, alertes expliquées, SMART facultatif |
| 4a-7 | liaison `Insight.signal_id` (ou dérivation sans colonne si préféré) | sources de vérité uniques |

Aucune migration ne sera écrite dans la mission de cadrage actuelle. Toute migration future devra être additive, testée localement et ne supprimer aucune donnée.

### 6.5 API et écrans nécessaires (vue d'ensemble)

- **4a-1** : `PATCH /projects/:id/qcv-config`, `PATCH /projects/:id/qualification-config` ; UI preuve (citation, localisation, canal), UI tags preuve, configuration QCV/qualification.
- **4a-2** : lecture/écriture `CraapEvaluation` par document ; UI « qualité du contenu » séparée de la fiabilité source.
- **4a-3** : propositions d'étiquettes branchées à l'enrichissement/au pipeline ; validation analyste ; affichage multi-dimensions.
- **4a-4** : `GET /projects/:id/signals`, détail signal + preuves ; écran signaux/croisement.
- **4a-5** : `/projects/:id/questions`, `POST …/questions/:id/answer` sourcé ; écran questions.
- **4a-6** : `/projects/:id/risks`, matrice 5×5, `/recommendations` + validation, alertes expliquées ; écrans Risques et Recommandations.
- **4a-7** : insights dérivés, écran existant ajusté sur les signaux.

### 6.6 Dépendances bloquantes

1. **Fournisseurs LLM** : tant qu'ils sont indisponibles, les fonctionnalités qui exigent une nouvelle génération (nouveaux faits/citations, propositions CRAAP/étiquettes/risques par LLM) ne peuvent pas être démontrées de bout en bout ; les briques déterministes et les parcours analyste doivent avancer sans les attendre.
2. **Validation humaine des interprétations** : avant d'activer les conclusions stratégiques et les alertes, décision requise sur les niveaux de validation (voir §10).
3. **Configuration projet** : sans API d'écriture `qcv_config`/`qualification_config`, les seuils restent figés et non génériques.
4. **Étiquetage non branché** : P10 ne peut pas être fiable sans preuves étiquetées.

---

## 7. Découpage en sous-lots ordonnés

### 4a-1 — Consolidation déterministe du socle Preuves/QCV/Étiquetage/Configuration (sans LLM)

- **Objectif** : rendre enfin configurables et exploitables les briques déjà présentes ; ne déclenche aucun nouvel appel LLM.
- **Fichiers concernés** : `backend/src/source-registry/*`, `backend/src/qualification/configuration/*`, `backend/src/qualification/tagging/*`, `backend/src/ai-enrichment/ai-enrichment.service.ts`, `backend/src/evidence/evidence.service.ts`, `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx`, `ProjectEnrichedItemsPage.tsx`, `ProjectQualificationConfigPage.tsx`, `ProjectTagDefinitionsPage.tsx`, `frontend/src/services/api.ts`.
- **Changements backend** :
  - API/UI d'écriture `qcv_config` (E4) et `qualification_config` (`auto_exclude`, `gate_collection`, pondérations) avec validation et journal de version ;
  - sortir les seuils QCV codés en dur (`0.4/0.1/-0.4`) vers `qcv_config` avec valeurs par défaut inchangées ;
  - exposer la provenance de preuve (jointure sécurisées `EnrichedItem → ProcessedItem → RawItem`, citation localisée paragraphe/page/offsets) ;
  - sécuriser et exposer les étiquettes sur preuves (`GET/POST /evidences/:id/tags`, validation analyste), **sans appel LLM** ; permettre un étiquetage manuel/analyste et un seed des définitions ;
  - recalcul QCV à la réaffectation d'hypothèse (E7) si le périmètre le permet sans nouvelle table.
- **Changements frontend** : panneau de configuration QCV/qualification ; détail de preuve avec citation, localisation et provenance de canal ; édition/validation des étiquettes sur preuve ; clarification E1 sur pages document.
- **Migrations** : aucune migration destructive ; éventuelle migration additive mineure uniquement si un champ/index est indispensable (à valider).
- **Tests attendus** : API config (valeurs valides/invalides, isolation projet), QCV avec seuils projet (deux projets → deux résultats), preuve localisée/provenance, étiquettes manuelles + validation + refus d'auto-validation LLM, recalcul E7, non-régression qualification/revue humaine.
- **Risques** : modification de comportement QCV par défaut ; exposition d'écriture réservée aux rôles autorisés ; migration inutile.
- **Critères PASS** : un analyste configure les seuils QCV et `auto_exclude` par API/UI ; les décisions automatiques et humaines existantes restent inchangées et traçables ; une preuve existante affiche sa citation localisée et son canal ; une étiquette analyste est créée/validée sans LLM ; deux projets avec des seuils différents donnent des QCV distincts ; aucune régression sur les suites existantes.

### 4a-2 — CRAAP contenu et séparation source/contenu (P8)

- **Objectif** : produire une évaluation CRAAP de contenu distincte de la fiabilité source.
- **Fichiers concernés** : nouveau service `backend/src/analytics/craap*` (ou module dédié), `backend/prisma/schema.prisma`, `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx` (onglet Preuves), API.
- **Changements backend** : modèle `CraapEvaluation` (Currency, Relevance, Authority, Accuracy, Purpose + justification + version + modèle) ; composantes déterministes calculables (dates, citation vérifiée, pertinence) ; propositions LLM validées par schéma sans invention de note ; repli explicite `UNKNOWN` ; aucune confusion avec la note source A–E.
- **Changements frontend** : affichage « qualité du contenu » distincte de « fiabilité de la source », justification par critère.
- **Migrations** : additive `CraapEvaluation`.
- **Tests attendus** : schéma/validation, séparation source/contenu, `UNKNOWN` visible, recalcul par version sans réécriture destructive, validation des bornes.
- **Risques** : dépendance LLM pour la partie sémantique ; ne pas inventer de score sans preuve.
- **Critères PASS** : chaque document évalué (ou explicitement `UNKNOWN`) possède une ligne CRAAP justifiée ; la note source A–E n'est pas mélangée au contenu ; aucune note inventée hors barème validé.

### 4a-3 — Branchement de l'étiquetage multi-dimensions (P9)

- **Objectif** : faire passer l'étiquetage de « schéma prêt » à « fonctionnalité utilisée ».
- **Fichiers concernés** : `ai-enrichment` (schémas/prompts de propositions), `qualification/tagging/*`, `Evidence`/pipeline de persistance, frontend preuves.
- **Changements backend** : proposition d'étiquettes par le LLM (ou règles déterministes) à partir des faits/preuves vérifiés ; passage obligé par `validateTagProposal` ; interdiction de `VALIDE` par le LLM ; ajout éventuel de `Evidence.status`/`document_type`/`extraction_version` ; traçabilité auteur/justification.
- **Changements frontend** : affichage des étiquettes par preuve, validation analyste, filtres.
- **Migrations** : additive (`Evidence.status`, colonnes de provenance) si validée.
- **Tests attendus** : valeurs inconnues refusées si `requireDefinition`, alias résolus, multi-valeurs/multi-rattachements, LLM ne peut pas valider, preuve d'un autre projet refusée, étiquettes sur preuves existantes.
- **Risques** : dépendance LLM encore bloquée ; ne pas transformer le LLM en source de vérité d'étiquetage.
- **Critères PASS** : les preuves enrichies portent des étiquettes tracées (`LLM`/`ANALYSTE`/`RULE`) et justifiées ; toute étiquette `VALIDE` a une validation humaine ou une règle explicite ; aucune preuve hors périmètre supprimée.

### 4a-4 — Croisement des preuves et signaux stratégiques sourcés (P10)

- **Objectif** : créer la connaissance stratégique sourcée, multi-preuves et multi-sources indépendantes.
- **Fichiers concernés** : nouveau module `backend/src/analytics/signals*`, `backend/prisma/schema.prisma`, `frontend` écran signaux, `evidence`/`ai-enrichment` en lecture.
- **Changements backend** : modèles `StrategicSignal` + `SignalEvidence` ; regroupement par acteur/axe/hypothèse/événement/période à partir des preuves vérifiées et étiquetées ; convergences/contradictions/répétitions/évolutions ; détection de syndication (similarité, URL canonique, même dépêche) ; compteur de sources indépendantes distinct du nombre de preuves ; conservation des contradictions et des preuves hors périmètre ; confiance fondée sur les preuves, pas sur la confiance LLM.
- **Changements frontend** : liste/détail des signaux, preuves composantes, sources indépendantes, contradictions visibles.
- **Migrations** : additive `StrategicSignal`, `SignalEvidence`.
- **Tests attendus** : 10 reprises d'un même communiqué = 1 source indépendante ; contradictions conservées ; preuves hors périmètre non supprimées ; isolation multi-projets ; aucun signal sans preuve.
- **Risques** : similarité approximative ; seuils de syndication à calibrer ; volume de données actuel faible (4 preuves).
- **Critères PASS** : un signal créé est toujours relié à au moins une preuve vérifiée ; les sources indépendantes sont comptées distinctement ; aucune conclusion sans preuves.

### 4a-5 — Questions de veille et réponses sourcées (P11)

- **Objectif** : répondre aux questions de veille avec preuves ou expliciter l'insuffisance de données.
- **Fichiers concernés** : nouveau module `questions`, schéma Prisma, `ai-copilot` ou service RAG dédié, frontend.
- **Changements backend** : `ProjectQuestion` rattachée aux axes/hypothèses, reprise des `CollectionPlan.question` ; endpoint de réponse par dimension à partir des seules preuves `verified` et non rejetées ; chaque constat porte `evidence_id` + citation + URL + date (+ page PDF) ; dimension vide → « données insuffisantes » + lacunes ; réponse jamais inventée.
- **Changements frontend** : écran des questions, réponse sourcée avec liens preuves.
- **Migrations** : additive `ProjectQuestion` (aucune suppression des questions existantes des plans).
- **Tests attendus** : réponse sans preuve = « données insuffisantes » ; chaque constat remonte à une preuve ; pas de citation inventée ; dimension vide explicite.
- **Risques** : dépendance à P10 et à la qualité du RAG ; ne pas laisser le LLM conclure sans preuve.
- **Critères PASS** : aucune réponse sourcée ne contient d'affirmation sans `evidence_id` vérifiable ; les lacunes sont listées explicitement.

### 4a-6 — Risques (matrice 5×5), recommandations, alertes expliquées et SMART (P12)

- **Objectif** : aider à la décision avec des risques priorisés par P×I calculé backend, des recommandations validables et des alertes justifiées.
- **Fichiers concernés** : nouveaux modules `risks`, `recommendations`, `objectives` (SMART), `alertes`, schéma Prisma, `reports`, frontend.
- **Changements backend** :
  - modèles `Risk`, `RiskEvaluation` (historique append-only), `RiskEvidence` ; champs `probability` et `impact` entiers 1–5 avec justifications ; `criticality` **calculée backend** `P × I` ; jamais de criticité sans risque justifié ;
  - LLM peut proposer P, I et justifications ; backend valide bornes/entiers et recalcule ; le LLM ne fournit jamais la criticité ni les seuils ;
  - seuils par projet dans `risk_config` (défauts 1–4 / 5–9 / 10–14 / 15–25) avec interprétation/couleur configurables ;
  - validation humaine append-only du risque (`PROPOSED`/`VALIDATED`/`REJECTED`) et historique ;
  - `Recommendation` (constat sourcé, interprétation, conséquences, actions, priorité, horizon, responsables proposés, KPI, statut `PROPOSED`/`VALIDATED`/`REJECTED`) ;
  - `Alert` étendue (`type`, `severity`, `dedupe_key`, `reason`, `payload`, `evidence_ids`), règles par projet dans `alert_config`, digest email (plus d'email par article) ;
  - `ObjectiveSmartEvaluation` facultative et non bloquante (proposition de reformulation, l'utilisateur conserve son objectif).
- **Changements frontend** : matrice interactive 5×5 (clic case → risques, preuves, sources, hypothèses, actions), liste des risques et historique, écran recommandations avec validation analyste, écran SMART objectifs.
- **Migrations** : additive uniquement (`Risk`, `RiskEvaluation`, `RiskEvidence`, `Recommendation`, `ObjectiveSmartEvaluation`, colonnes `Alert`, `Project.risk_config`, `Project.alert_config`).
- **Tests attendus** : P/I hors bornes refusés ; LLM qui fournit une criticité est ignoré/rejeté ; P×I calculé partout identique ; aucun risque sans P/I justifiés n'a de criticité ; seuils par projet ; historique conservé ; une alerte contient raison + preuves + lien ; une recommandation non validée reste `PROPOSED` ; objectif non SMART jamais bloqué.
- **Risques** : complexité de migration ; empressement à activer les alertes automatiques ; ne pas confondre probabilité du risque et confiance LLM/qualité de preuve.
- **Critères PASS** : matrice 5×5 fonctionnelle sur données réelles ; chaque criticité affichée est exactement P×I calculée en base ; changement de seuils projet modifie l'interprétation sans changer le score ; aucune automalité sans justification.

### 4a-7 — Insight Engines sourcés sur les signaux (P6)

- **Objectif** : réécrire les moteurs existants pour qu'ils s'appuient sur les signaux/preuves et non sur les JSON LLM.
- **Fichiers concernés** : `backend/src/insight-engine/*`, schéma Prisma si lien `signal_id`, frontend dashboard/insights.
- **Changements backend** : tendances, signaux faibles, anomalies et insights d'hypothèse dérivés des `StrategicSignal`/`Evidence`/`HypothesisEvaluation` ; conservation des entités/thèmes seulement comme métadonnées ; pas de duplication de `StrategicSignal` ; provenance preuve/signal dans `Insight.metadata`.
- **Changements frontend** : flux d'insights indiquant le signal/preuve source, sans afficher une confiance heuristique comme conclusion.
- **Migrations** : additive éventuelle (`Insight.signal_id`), sinon dérivation par métadonnée.
- **Tests attendus** : un insight pointe vers un signal/preuve ; pas d'insight sans source ; suppression des dépendances aux JSON LLM pour les conclusions.
- **Risques** : dépendance à P10 ; risque de casser les indicateurs existants.
- **Critères PASS** : aucun insight de conclusion n'est créé sans signal/preuve source traçable.

### 4a-8 — Évaluation méthodologique (P13)

- **Objectif** : rendre la qualité mesurable et reproductible.
- **Fichiers concernés** : dossiers `docs/` (protocole + rapport), éventuels scripts de mesure, tests.
- **Changements backend/frontend** : aucun changement de comportement ; éventuelles routes de statistiques en lecture uniquement.
- **Migrations** : aucune.
- **Tests attendus** : protocole reproductible, corpus annoté (~50 documents), précision/rappel de qualification, taux de bruit avant/après, taux de faux positifs de citation, traçabilité conclusion → citation → URL.
- **Risques** : charge d'annotation humaine ; ne pas publier de métrique sans dénominateur ni protocole.
- **Critères PASS** : rapport de mesure reproductible avec chiffres et dénominateurs explicites ; échantillon revu par un humain.

---

## 8. Critères d'acceptation

### 8.1 Critères transverses du Lot 4a

| Critère | Mesure attendue |
|---|---|
| Séparation des rôles | Toute conclusion expose QCV/signal/risque + preuves ; aucune conclusion produite par le LLM seul n'est acceptée |
| Traçabilité | Toute connaissance stratégique remonte à au moins une `Evidence` vérifiée (citation exacte, URL, date, localisation quand disponible) |
| Généricité multi-projets | Aucun pays/secteur/concurrent/seuil codé en dur ; deux projets configurent des seuils différents |
| Non-destruction | Aucune suppression de preuve, décision, qualification, analyse ou version ; rejets conservés avec statut/raison |
| Calculate déterministe | QCV, taux de bruit, criticité P×I, seuils et comptages sont calculés côté backend et vérifiés par tests |
| Réutilisation | Aucun modèle existant dupliqué ; les ajouts sont additifs |
| Multicanale | Les 4 canaux (PDF, Web, RSS, API) alimentent la même chaîne sans perdre leur provenance |
| Traçabilité historique | Toute décision humaine et toute évaluation de risque sont append-only et conservent auteur/date/motif |
| Erreurs LLM | Une erreur reste récupérable (tentative tracée, données antérieures conservées) |
| Non-régression | Suites backend existantes vertes + nouvelles suites par sous-lot ; aucune régression E2E sur le workflow documentaire |

### 8.2 Critères d'acceptation spécifiques à la matrice de criticité

- P et I sont des entiers 1 à 5 ; toute valeur hors bornes ou non justifiée est refusée.
- La criticité affichée est exactement `probability × impact`, calculée côté backend ; si le LLM fournit une criticité, elle est ignorée.
- Aucun risque sans probabilité et impact justifiés n'a de criticité.
- Les seuils (faible/modéré/élevé/critique) sont lus depuis la configuration du projet ; les modifier change l'interprétation, pas le score.
- Chaque risque expose ses preuves, ses sources et son historique d'évaluation.
- La validation humaine est requise avant de considérer un risque comme validé.

---

## 9. Tests à prévoir

### 9.1 Tests unitaires (par sous-lot)

- **4a-1** : validation et persistance `qcv_config`/`qualification_config` ; calcul QCV avec seuils variables ; refus des rôles non autorisés ; E7 recalcul ; règles d'étiquetage (alias, dimension, cible, preuve d'un autre projet).
- **4a-2** : validation CRAAP (bornes, justifications obligatoires, `UNKNOWN` explicite, versionnement) ; séparation source/contenu.
- **4a-3** : propositions d'étiquettes LLM validées/rejetées ; interdiction `VALIDE` par LLM ; multi-étiquettes ; filtre par dimension.
- **4a-4** : regroupement, syndication (10 reprises = 1 source), convergence/contradiction conservées, aucun signal sans preuve.
- **4a-5** : réponse sourcée uniquement sur preuves vérifiées ; aucune affirmation sans `evidence_id` ; lacunes explicites.
- **4a-6** : P/I bornes, `P×I` recalculé, rejet d'une criticité fournie par LLM, seuils projet, historique append-only, validation analyste, alerte avec raison+preuves, SMART non bloquant.
- **4a-7** : insights dérivés uniquement de signaux/preuves.
- **4a-8** : métriques avec dénominateur explicite, protocole reproductible.

### 9.2 Tests d'intégration

- Pipeline `ProcessedItem → Qualification → Enrichissement simulé/validé → Evidence → QCV → Signal → Risque` sur base locale de test.
- Persistance et isolation multi-projets sur chaque nouvelle table.
- Migrations additives : vérifier l'absence de perte de données et l'idempotence.
- Non-régression qualification (14/15/16), enrichissement deux étages, evidence, noise.

### 9.3 Tests E2E / navigateur

- Réutiliser le scénario E2E documentaire existant sans le modifier (PASS attendu maintenu).
- Rejouer un parcours navigateur par sous-lot UI (configuration QCV, tags preuve, matrice 5×5, alertes justifiées).
- Ne pas créer d'infrastructure frontend lourde sans accord ; un script Playwright ponctuel documenté par sous-lot est acceptable.
- Prévoir un jeu de données de test local avec preuves, signaux et risques (aucune donnée de production).

---

## 10. Décisions nécessitant validation humaine

| # | Décision | Pourquoi | Proposition de l'audit |
|---:|---|---|---|
| D1 | Choix du premier sous-lot et ordre global | Engagement de dette et périmètre | Valider 4a-1 en premier, puis l'ordre 4a-2 → 4a-3 → 4a-4 → 4a-5 → 4a-6 → 4a-7 → 4a-8 |
| D2 | Utilisation de LangChain / LangGraph | Architecture, dépendances, maintenance | Rester en NestJS natif pour le Lot 4a ; réévaluer après P10–P11 avec critères objectifs |
| D3 | Seuils par défaut de criticité | Paramètre métier | Retenir 1–4 / 5–9 / 10–14 / 15–25, configurable par projet |
| D4 | Statut du risque et validation analyste | Gouvernance | `PROPOSED` par LLM/analyste, `VALIDATED`/`REJECTED` uniquement par analyste, historique conservé |
| D5 | Ajout de `Evidence.status` (InformationStatus) et champs de provenance | Schéma | Ajouter de façon additive si retenu en 4a-3 ; ne rien supprimer |
| D6 | Écriture `qualification_config.auto_exclude` et `qcv_config` par API/UI | Sécurité/configuration | Exposer aux rôles d'écriture projet, journaliser les changements |
| D7 | Stratégie CRAAP contenu si LLM encore indisponible | Méthodologie | Livrer d'abord les composantes déterministes, la partie LLM derrière un flag ; ne jamais inventer de note |
| D8 | Réaffectation multi-hypothèses (E7) | Fonctionnel | Inclure le recalcul double en 4a-1 ou dans 4a-3 selon complexité |
| D9 | Sort des sorties stratégiques déjà stockées dans `raw_response` | Données | Ne pas les convertir silencieusement ; toute reprise future doit être explicitement autorisée et versionnée |
| D10 | Alerte email / digest | Produit | Remplacer l'email par article par une alerte expliquée + regroupement, configurable par projet |
| D11 | Périmètre de l'écran SMART objectifs | Produit | Facultatif et non bloquant, uniquement dans 4a-6 |
| D12 | Validation des fonctionnalités dépendant du LLM | Qualité/E2E | Ne pas considérer l'enrichissement effectif comme validé tant qu'un fournisseur LLM ne produit pas de preuve réelle |

---

## 11. Recommandation finale

**Implémenter en premier le sous-lot 4a-1 — Consolidation déterministe du socle Preuves/QCV/Étiquetage/Configuration.**

Pourquoi :
1. il ne dépend d'aucun enrichissement LLM validé et peut être démontré avec les preuves déjà en base et des tests déterministes ;
2. il corrige deux blocages structurels déjà constatés (E4 : configuration QCV figée ; `auto_exclude` non exposé) et rend le socle réellement multi-projets ;
3. il branche enfin l'étiquetage (`InformationTag`) et la provenance de preuve, qui sont les prérequis directs de P10/P11/P12 ;
4. il réduit les ambiguïtés méthodologiques (E1, E7) avant toute conclusion stratégique ;
5. il ne crée aucune dette d'architecture et n'ajoute ni LangChain ni LangGraph.

Après validation de ce sous-lot, enchaîner 4a-2 (CRAAP contenu) et 4a-3 (étiquetage) ; P10 (signaux), P11 (questions) et P12 (matrice de criticité, recommandations, alertes) ne doivent être ouverts qu'une fois les preuves étiquetées disponibles. La matrice de criticité est intégrée au cadrage comme fonctionnalité du moteur analytique (sous-lot 4a-6), avec calcul P×I déterministe backend et validation humaine ; LangChain/LangGraph restent des options d'architecture à évaluer ultérieurement, sans intégration automatique.

---

## 12. Confirmation de mission

- Aucun code applicatif modifié ; aucun schéma Prisma modifié ; aucune migration créée.
- Aucune donnée supprimée ou modifiée ; lecture seule de la base locale.
- `.env`, `backend/.env`, `backend/.env.dev` non modifiés ; aucun secret affiché.
- Aucun commit, push, déploiement, SSH ou action de production.
- Les modifications locales antérieures sont préservées.
- L'enrichissement E2E n'est pas considéré comme validé.
- Seul livrable créé : `docs/AUDIT_CADRAGE_LOT_4A_PIPELINE_ANALYTIQUE.md`.

