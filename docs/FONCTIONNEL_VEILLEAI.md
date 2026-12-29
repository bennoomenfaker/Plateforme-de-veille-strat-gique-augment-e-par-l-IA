# VeilleAI — Documentation fonctionnelle (état réel)

> **Date** : 2026-12-05
> **Périmètre** : application déployée `workSpace/veille` (NestJS + React + PostgreSQL + LLM).
> **Méthode** : lecture du code, du schéma Prisma, des routes et de la base locale. Aucune
> fonctionnalité n'est déclarée « existante » sur la seule base d'un type, d'une interface,
> d'un test ou d'un nom de service : chaque affirmation est rattachée à un fichier.
> **Statut** : document d'audit, lecture seule. Aucun développement n'a été réalisé.
>
> **Mise à jour Lot 3 (2026-12-15)** : les dates de publication absentes ou
> invalides ne sont plus remplacées par la date de collecte ; elles sont
> enregistrées à `null` avec la valeur brute dans les métadonnées. Le nettoyage,
> la détection de langue (`fr`/`en`/`ar`/`und`) et les transformations sont
> versionnés et visibles dans les métadonnées des documents traités. Le filtrage
> de collecte tient compte des accents, des limites de mots et des groupes de
> mots-clés du projet. Les décisions `KEEP / REVIEW / EXCLUDE` ne changent pas.

---

## 1. Objet de l'application

VeilleAI est une plateforme générique de **veille stratégique augmentée par l'IA**.
Elle permet de :

1. définir un **projet de veille** (problématique, type de veille, objectifs, axes, hypothèses) ;
2. **collecter** des informations depuis des sources web (RSS, pages web, PDF, API) ;
3. **nettoyer et normaliser** ces informations ;
4. **qualifier** la pertinence d'un document par rapport au périmètre du projet (module présent mais non branché — voir §9) ;
5. **enrichir** chaque information par un LLM (résumé, entités, thématiques, sentiment, pertinence, impact sur hypothèse, citations) ;
6. **vérifier** les citations et calculer une évaluation d'hypothèse (QCV) fondée sur des preuves ;
7. produire des **tendances, signaux faibles, anomalies et insights** ;
8. alimenter des **dashboards, rapports, alertes** et un **copilote IA** de rédaction.

La plateforme est **multi-projets et multi-domaines**. Aucun pays, secteur, entreprise ou
concurrent n'est imposé par le modèle : les valeurs métier (mots-clés, périmètres, concurrents)
sont des **données de projet**, pas des constantes applicatives. La seule exception notable est
une liste de noms de pays utilisée par le matcher géographique de qualification (voir §8 et
`AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md`).

---

## 2. Acteurs et rôles

| Rôle | Modèle / enum | Portée |
|---|---|---|
| Utilisateur individuel ou organisationnel | `User.type_utilisateur` = `INDIVIDUEL` \| `ORGANISATION` | Compte |
| Propriétaire d'organisation | `MembreOrganisation.role` = `PROPRIETAIRE` | Organisation |
| Manager | `MANAGER` | Organisation |
| Équipe de veille | `EQUIPE_VEILLE` | Organisation |
| Lecteur | `LECTEUR` | Organisation |
| Acteur interne d'un projet | `ProjectStakeholder.role` = `DECIDEUR` \| `ANALYSTE` \| `OBSERVATEUR` | Projet |

Les accès projet sont contrôlés par `OrgAccessService` (`assertProjectRead` /
`assertProjectWrite`) dans les modules qui l'utilisent (collecte, plans de collecte,
organisations…). **Tous les controllers ne l'appellent pas** : plusieurs endpoints sont
protégés seulement par `JwtAuthGuard`, sans vérification d'appartenance au projet. C'est un
point de sécurité fonctionnel à traiter (voir audit).

---

## 3. Structure d'un projet de veille

```
Project
├─ problematique, monitoring_type (22 valeurs), keywords[], frequency
├─ qcv_config (JSON)                       → seuils QCV du projet
├─ qualification_config (JSON)             → règles de qualification (dormant)
├─ ProjectPerimeter[]                      → périmètres GEOGRAPHIC / SECTORAL
├─ ProjectKeyword[]                        → REQUIRED / CONTEXT / EXCLUDED
├─ Competitor[]                            → concurrents DIRECT / INDIRECT
├─ ProjectObjective[]
│   └─ ProjectAxis[]
│       └─ ProjectHypothesis[]
│           ├─ HypothesisPerimeter[]
│           └─ CollectionPlan[]
│               ├─ CollectionPlanSource[]  → RSS / WEB / PDF / API / DOCUMENT
│               └─ CollectionPlanKeyword[]
├─ RawItem[]        → informations brutes collectées
├─ ProcessedItem[]  → informations nettoyées
├─ EnrichedItem[]   → analyse LLM
├─ Evidence[]       → citations exactes vérifiées
├─ HypothesisEvaluation[] → QCV par hypothèse
├─ WeakSignal[], TrendPoint[], Insight[]
├─ Alert[], Report[]
```

Le modèle est **hiérarchique et générique**. Une hypothèse porte des plans de collecte ; un
plan porte des sources et des mots-clés de collecte. La problématique, les objectifs et les
hypothèses sont saisis par l'utilisateur ou proposés par le copilote IA.

### 3.1 Types de veille (`MonitoringType`)

22 valeurs sont définies dans le schéma (`STRATEGIC`, `COMPETITIVE`, `SECTORAL`,
`COMMERCIAL`, `CUSTOMER`, `PRODUCT`, `TECHNOLOGICAL`, `INNOVATION`, `SCIENTIFIC`,
`REGULATORY_LEGAL`, `STANDARDIZATION`, `ENVIRONMENTAL`, `ECONOMIC`, `SOCIETAL`, `POLITICAL`,
`GEOPOLITICAL`, `REPUTATION`, `MEDIA_PRESS`, `SOCIAL_MEDIA`, `ORGANIZATIONAL`, `SUPPLY_CHAIN`,
`CYBERSECURITY`). Le type est **stocké et transmis au copilote**, mais il ne pilote pas de
règles d'analyse différenciées dans le code actuel : les mêmes détecteurs (tendances, signaux,
anomalies) s'appliquent à tous les types.

---

## 4. Le cycle de veille réel

Le cycle est **complet par étages** mais **piloté manuellement**, sauf la collecte et les
alertes qui tournent par cron horaire.

| # | Étage | Déclencheur réel | Sortie | Automatique ? |
|---|---|---|---|---|
| 1 | **Collecte** | `@Cron(EVERY_HOUR)` + `POST /collection-plans/:id/run` | `RawItem` | ✅ cron horaire |
| 2 | **Traitement** | `POST /projects/:id/process`, `POST /collection-plans/:id/process` | `ProcessedItem` | ❌ manuel |
| 3 | **Qualification** | **aucun appelant** | `DocumentQualification` (jamais écrit) | ❌ dormant |
| 4 | **Enrichissement IA** | `POST /projects/:id/enrich`, `POST /collection-plans/:id/enrich` | `EnrichedItem`, `Evidence`, `HypothesisEvaluation` | ❌ manuel |
| 5 | **Preuves / QCV** | calculé pendant l'enrichissement | `Evidence`, `HypothesisEvaluation` | ✅ (dans l'étage 4) |
| 6 | **Insights** | `POST /insight-engine/...` | `TrendPoint`, `WeakSignal`, `Insight` | ❌ manuel |
| 7 | **Analyse / rapports / alertes** | GET + `@Cron(EVERY_HOUR)` pour alertes | dashboards, HTML, `Alert` | ⚠️ alertes auto, reste manuel |

**Mise à jour 2026-12-15 (Lot 1)** : la collecte (cron horaire) et le
rattrapage `traitement → qualification` (cron minute 30) sont planifiés. Le
rattrapage ne reprend que les plans actifs non terminés et les documents de
moins de 30 jours ; il reprend aussi les documents en échec sous un plafond de
tentatives, sans créer de job vide. Les étages enrichissement → insights
restent lancés manuellement.

---

## 5. Ce que fait chaque étage

### 5.1 Collecte

- Sources supportées : `RSS`, `WEB`, `PDF`, `API`, `DOCUMENT` (upload PDF, DOCX, TXT, MD, CSV).
- Connecteurs : `RssService`, `WebService`, `PdfScraperService` (`backend/src/collection-engine/connectors/`).
- Le service web détecte les flux RSS déguisés (URL contenant `feed`, `rss`, `atom`) et
  délègue au connecteur RSS.
- Chaque élément est dédupliqué par un **hash SHA-256** stocké dans `RawItem.hash` (contrainte
  `@unique`). La base du hash varie selon la source :
  - RSS : `title + link`
  - WEB : `title + url`
  - PDF scrapé : `title + pdfUrl`
  - Upload PDF : octets du fichier
- Un doublon est compté dans les statistiques de collecte, pas réinséré.
- Le filtre de mots-clés de collecte (`KeywordFilter`) peut écarter des éléments avant
  écriture (voir code pour la règle exacte).

### 5.2 Traitement

- `ProcessingService` nettoie le HTML (`cheerio`), retire `script/style/nav/footer/header/aside/iframe/noscript`,
  normalise les espaces, détecte la langue (comptage de caractères arabes / mots français /
  mots anglais), calcule `word_count`, `char_count`, `content_excerpt`.
- Écrit `ProcessedItem` avec `processing_status = DONE`, `SKIPPED` (contenu vide/
  inexploitable) ou `FAILED` (erreur technique, reprise automatique plafonnée).
- Un lot est `DONE`, `PARTIAL` (certains éléments en échec, `logs.outcome` et
  `error` explicites) ou `FAILED` (tous en échec).
- Un seul traitement à la fois par plan/projet ; un job vide n'est pas créé.
- **Pas d'OCR** : un PDF scanné sans couche texte ne produit pas de contenu exploitable.
- Les paragraphes et offsets sont conservés dans `ProcessedItem.metadata.paragraphs`.

### 5.2 bis Stockage et documents (Lot 2)

- Les fichiers sont stockés via le `StorageService` commun : local (`uploads/`)
  ou MinIO privé (`minio://bucket/clé`), avec URL présignée temporaire côté MinIO
  et route authentifiée côté local.
- Un document importé conserve son fichier original, son hash SHA-256, le texte
  extrait, le nombre de pages et les offsets lorsqu'ils existent, ainsi que la
  source et l'URL d'origine.
- Un upload lié à une qualification (`DocumentQualification`) **ne peut pas être
  supprimé** : le serveur répond `409` avec un message clair et conserve le
  document, sa qualification et son historique. Un upload non qualifié peut être
  supprimé par son propriétaire.
- Un PDF scanné sans couche texte est signalé « OCR nécessaire » ; aucun texte
  n'est inventé et aucune OCR n'est exécutée.
- Un rapport de contrôle en lecture seule permet de vérifier les références de
  stockage (fichier absent, inaccessible, métadonnées incohérentes) sans supprimer
  aucun fichier et sans exposer de chemin interne dans l'API.
- Les réponses API n'exposent plus les chemins internes ni les clés/bucket ;
  l'interface affiche un simple nom de fichier.

### 5.3 Qualification

La qualification est automatique après chaque `ProcessedItem` persisté (`DONE`),
avec le déclencheur `COLLECTION` et la configuration du projet. La décision
`KEEP` / `REVIEW` / `EXCLUDE` est historisée dans `DocumentQualification` et
consultable/relançable via l'API de qualification.

Règles du moteur (pour mémoire) :
- `KEEP` exige un signal fort (`REQUIRED` présent, ou concurrent si `strong_signal_competitor`)
  **et** une géographie `DIRECT` (ou `INDIRECT` si `allow_indirect_geo_keep`).
- `EXCLUDE` seulement si un terme `EXCLUDED` est présent, `auto_exclude` actif,
  `REQUIRED` non satisfait et géographie ≠ `DIRECT`.
- Sinon `REVIEW`. Sans `REQUIRED` configuré, `KEEP` est impossible.

### 5.4 Enrichissement IA

- `AiEnrichmentService` sélectionne les `ProcessedItem` non enrichis (ou force la ré-analyse),
  construit un prompt unique, appelle le LLM, parse le JSON et écrit `EnrichedItem`.
- Champs produits par le LLM : `answer`, `summary`, `entities[]`, `topics[]`, `sentiment`,
  `relevance_score`, `hypothesis_impact`, `confidence_score`, et des candidats `evidence`.
- **Aucune validation de schéma** (pas de zod/class-validator/ajv) sur la sortie LLM. Les
  champs sont stockés avec des valeurs par défaut ; seul `sentiment` est normalisé.
- Le contenu transmis au modèle est tronqué à **3 000 caractères**.
- Traitement par lots de **5**, séquentiel. Chaîne de fournisseurs : **Mistral → Groq → Ollama**.
- `EnrichedItemVersion` archive l'ancienne analyse avant ré-écriture ; `analysis_version`
  s'incrémente.

### 5.5 Preuves et QCV

- Le LLM propose des citations ; le backend vérifie qu'elles existent **mot pour mot** dans le
  texte nettoyé (`findExactQuote`). Une citation introuvable est rejetée et non stockée.
- Chaque preuve reçoit :
  - `reliability` = note du registre de sources (A=0.9, B=0.75, C=0.6, D=0.4, E=0.2, UNKNOWN=0.5) ;
  - `relevance` = `relevance_score` LLM borné [0,1] ;
  - `weight = reliability × relevance` ;
  - `independence_key` = domaine de l'URL (ou nom de source) ;
  - `quote_hash` = SHA-256 de la citation.
- Le QCV calcule `E = Σ(wᵢ·pᵢ) / Σwᵢ` avec `p ∈ {-1, 0, +1}`, après exclusion des preuves dont
  la pertinence est inférieure au seuil projet (`minRelevance`, défaut 0.5).
- L'indépendance est comptée par **union-find** : deux domaines qui citent le même
  `quote_hash` comptent pour **une seule voix**.
- Statuts : `SUPPORTED` (E ≥ 0.4), `PARTIALLY_SUPPORTED` (E ≥ 0.1), `CONTRADICTED` (E ≤ -0.4),
  sinon `NEEDS_MORE_RESEARCH`, avec un **motif stable** (`NO_EVIDENCE`,
  `LOW_RELEVANCE_ONLY`, `SINGLE_SOURCE_ONLY`, `MIXED`, etc.).
- Le QCV n'est calculé que si le nombre de sources indépendantes atteint `minIndependent`
  (défaut 3), sauf exception « source officielle unique » (grade A par défaut).

### 5.6 Signaux et insights

- **Tendances** : comparaison 30 jours vs 30 jours précédents sur les `entities`/`topics` des
  `EnrichedItem`. `variationPercent > 20` = tendance montante ; `previousFreq = 0` = émergence.
- **Signaux faibles** : fenêtre courante 14 j vs 14 j précédents, lookback 60 j ;
  `score = novelty×0.3 + growth×0.3 + crossSource×0.25 + frequency×0.15`, seuil 0.3.
- **Anomalies** : pic de volume (> 1.5× la moyenne quotidienne), changement de sentiment
  (> 0.2), explosion de volume (> 3× la veille).
- **Insights d'hypothèse** : résumé fondé **exclusivement** sur le QCV stocké ; la confiance
  LLM n'est jamais utilisée comme niveau de soutien.
- Les insights sont persistés dans `Insight` avec un `type` (`TREND`, `ANOMALY`,
  `WEAK_SIGNAL`, `HYPOTHESIS`).

### 5.7 Analyse, rapports, alertes, copilote

- **Dashboards** : `AnalyseService.getProjectDashboard`, `getStats`, `getResults` lisent
  réellement `RawItem`, `ProcessedItem`, `EnrichedItem`, `HypothesisEvaluation`.
- **`analyseProject`** est un **stub** : il renvoie `analysed: 0` et un message invitant à
  lancer l'enrichissement. Il ne produit aucune analyse.
- **Rapports** : `ReportsService.generateProjectReport` produit un HTML à partir du projet, de
  ses objectifs/axes/hypothèses/plans/sources, des 50 meilleurs `EnrichedItem` et des
  évaluations d'hypothèses. Pas d'appel LLM.
- **Alertes** : cron horaire ; seuils codés en dur sur `relevance_score` (≥ 0.8 « score élevé »,
  ≥ 0.6 + `SUPPORTED` « contenu pertinent ») et sur `hypothesis_impact === 'CONTRADICTED'`.
- **Copilote IA** : suggère/raffine des hypothèses et génère/corrige un projet à partir d'une
  description. Les prompts sont construits inline dans le controller ; pas de validation de
  schéma de la sortie.

---

## 6. Indicateurs affichés et leur signification

| Indicateur affiché | Source réelle | Nature |
|---|---|---|
| Pertinence (`relevance_score`) | JSON LLM | **Jugement LLM**, non calculé déterministiquement |
| Confiance (`confidence_score`) | JSON LLM | **Confiance de génération**, pas un niveau de soutien |
| Sentiment | JSON LLM, normalisé | Jugement LLM |
| Impact sur hypothèse (`hypothesis_impact`) | JSON LLM | Jugement LLM par article |
| QCV (`weighted_score`, `status`, `status_reason`) | Calcul déterministe backend | **Indicateur de preuve** |
| Preuves vérifiées / exploitables / exclues | Calcul déterministe backend | **Traçabilité** |
| Sources indépendantes | Union-find sur domaine + quote_hash | **Corroboration** |
| Notes de fiabilité A–E | Registre de sources | **Qualité de source** |
| Tendances / signaux / anomalies | Calculs déterministes | **Analyse statistique** |
| Criticité (Probabilité × Impact) | **Absent** | Non implémenté |
| Taux de bruit | **Absent** | Non implémenté |

Le point crucial : **le LLM produit la pertinence, la confiance, le sentiment et l'impact
par article** ; le backend ne calcule que le QCV, les preuves, l'indépendance, les tendances,
les signaux faibles et les anomalies. La documentation existante décrit une cible plus riche
(criticité 5×5, CRAAP, bruit, extraction par paragraphe) qui **n'est pas encore implémentée**.

---

## 7. Multi-projets et configuration

- Chaque projet possède ses propres mots-clés, périmètres, concurrents, plans et seuils.
- `Project.qcv_config` permet de régler `min_independent`, `allow_single_official`,
  `official_min_grade`, `min_relevance` (avec repli sur variables d'environnement).
- `Project.qualification_config` / `qualification_config_version` existent mais ne sont pas
  exploités en runtime (module dormant).
- `Project.keywords[]` reste utilisé par la collecte / l'affichage ; `ProjectKeyword[]` est la
  source prévue pour la qualification.
- Aucun pays, secteur ou concurrent n'est imposé par le schéma. Les seules valeurs « en dur »
  sont techniques (liste de pays du matcher géographique, seuils d'alertes, seuils QCV par
  défaut) et sont documentées dans l'audit.

---

## 8. Généricité : ce qui est réellement paramétrable

| Élément | Paramétrable ? | Remarque |
|---|---|---|
| Problématique, objectifs, axes, hypothèses | ✅ | Saisis par l'utilisateur / copilote |
| Mots-clés de collecte | ✅ | `CollectionPlanKeyword` |
| Mots-clés de qualification | ✅ (schéma) | `ProjectKeyword` — moteur non branché |
| Périmètres géographiques / sectoriels | ✅ | `ProjectPerimeter` |
| Concurrents | ✅ (schéma) | `Competitor` — utilisé seulement par le moteur dormant |
| Seuils QCV | ✅ | `Project.qcv_config` + env |
| Seuils de qualification | ✅ (schéma) | `qualification_config` — dormant |
| Seuils d'alerte | ❌ | Codés en dur (0.8 / 0.6) |
| Seuils de tendance / signal / anomalie | ❌ | Codés en dur |
| Liste des pays connus (matcher géo) | ❌ | Liste statique courte |

---

## 9. Ce qui existe réellement (synthèse honnête)

### ✅ Réel et fonctionnel (souvent déclenché manuellement)
- Collecte RSS / WEB / PDF / API avec déduplication SHA-256 et cron horaire.
- Traitement HTML → texte, détection de langue, statistiques.
- Enrichissement LLM avec fallback Mistral → Groq → Ollama.
- Vérification exacte des citations, preuves, QCV pondéré, indépendance des sources.
- Registre de fiabilité des sources A–E avec overrides projet.
- Tendances, signaux faibles, anomalies, insights d'hypothèses.
- Dashboards, rapports HTML, alertes, copilote IA.
- Frontend de lecture et déclencheurs manuels.

### ⚠️ Partiel / stub
- `AnalyseService.analyseProject` : ne fait rien (`analysed: 0`).
- Pipeline ETL legacy (`EtlService`, modèles `RawData`/`WatchResult`) : cron commenté,
  endpoint non gardé, double pipeline mort.
- Alertes : simples seuils, pas de typage, pas de sévérité, pas de déduplication robuste. *(Complément CH-8 du 2026-12-29 : l'explication de diffusion et l'évaluation méthodologique descriptive existent côté API ; les seuils restent fixes.)*

### ✅ Ajouté depuis la rédaction initiale (CH-5 → CH-9, PR #30 du 2026-12-29)
- Explication des décisions de qualification (scores persistés, preuves, ambiguïtés, éligibilité) : `GET /projects/:projectId/qualifications/:id/explain`.
- Matrice de criticité Probabilité × Impact **expliquée** (`explainCriticality()`, prévisualisation `POST .../risks/criticality-preview`, `criticality_explanation` dans le détail de risque).
- Diffusion expliquée (`GET /alertes/project/:projectId/:id/explanation`) et évaluation méthodologique descriptive (`.../methodological-evaluation`).
- Orchestration **à la demande** traitement → IA explicite (`POST /collection-plans/:planId/orchestrate`) ; healthchecks `/health/live` et `/health/ready` ; RLS défensive permissive (migration additive).

### ❌ Présent dans le schéma/code mais jamais exécuté en production
- Qualification P3.3 : `DocumentQualification` jamais écrit, aucun endpoint, aucun appelant. *(Correction 2026-12-29 : la qualification est branchée dans le pipeline réel depuis T-5.11 — `ProcessingService` appelle `QualificationService` après chaque `ProcessedItem` persisté ; API T-5.7 et explication CH-5 disponibles. Cette ligne décrivait l'état antérieur à T-5.11.)*
- `Competitor` : 0 ligne en base locale, utilisé uniquement par le moteur dormant.

### ❌ Absent
- Matrice de criticité Probabilité × Impact. *(Correction 2026-12-29 : la matrice P×I existe dans `decision/` et son calcul est expliqué depuis CH-6 ; seuls importance/nouveauté/urgence — T-6.3 — restent absents.)*
- Taux de bruit, statut de rejet, raison de rejet.
- CRAAP de contenu (seule la fiabilité de source existe).
- Extraction par paragraphe / offsets / page PDF.
- Étiquetage multi-dimensions (`InformationTag`).
- Croisement / corroboration structurée au-delà de l'indépendance QCV.
- Risques et recommandations.
- Métriques précision / rappel / F1, corpus annoté, KPI de bruit.
- Orchestration automatique du pipeline. *(Précision 2026-12-29 : l'orchestration **à la demande** existe (CH-7) ; l'orchestration **automatique par cron** reste absente — l'IA n'est jamais déclenchée sans activation explicite.)*

---

## 10. Limites fonctionnelles à connaître

1. **Le pipeline n'est pas autonome** : l'utilisateur doit enchaîner les étapes.
2. **La qualification ne protège pas encore la collecte** : aucun document n'est écarté par
   `REQUIRED`/`EXCLUDED` en production.
3. **La pertinence et la confiance sont des opinions LLM**, pas des mesures vérifiées.
4. **Pas de garantie anti-hallucination sur le texte narratif** (`answer`, `summary`) : seule la
   citation est vérifiée, pas la fidélité du `claim` à la citation.
5. **Pas de mesure de qualité globale** (bruit, précision, rappel) : impossible de savoir si la
   veille rate des informations ou en collecte trop.
6. **Criticité risque limitée** *(mis à jour 2026-12-29)* : la criticité P×I existe et est expliquée (CH-6), mais importance, nouveauté et urgence ne sont pas encore calculées (T-6.3) ; la priorisation reste donc fondée sur P et I seulement.
7. **Les seuils d'alerte et de détection sont fixes**, non calibrés par projet.
8. **L'analyse reste au niveau de l'article**, pas du paragraphe ou du fait.

---

## 11. Renvois

- Méthodologie scientifique : `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`
- Formules et indicateurs : `FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md`
- Architecture technique : `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`
- Audit détaillé et matrice : `AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md`
- Roadmap : `ROADMAP_ANALYSE_SCIENTIFIQUE_VEILLEAI.md`
