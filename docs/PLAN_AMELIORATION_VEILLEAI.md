# Plan d'amélioration VeilleAI — suivi d'exécution

> **⚠️ Document historique (2026-12-06).** Le suivi des statuts est désormais tenu
> dans [`ETAT_AVANCEMENT_VEILLEAI.md`](./ETAT_AVANCEMENT_VEILLEAI.md) et le plan dans
> [`ROADMAP_GLOBALE_VEILLEAI.md`](./ROADMAP_GLOBALE_VEILLEAI.md). Ce document est
> conservé pour l'historique des décisions ; ne plus y cocher de tâches.

> Document de travail persistant. Cocher chaque case au fur et à mesure.
> Si la session s'arrête, reprendre ici : la première case non cochée est la prochaine tâche.
>
> - Dépôt : `Plateforme-de-veille-strat-gique-augment-e-par-l-IA`
> - Branche : `main` — base : `408b6dc`
> - Mode : **local uniquement** (`localhost`), aucun push, aucune modification de production.
> - Dernière mise à jour : 2026-12-04
>
> Documents de référence :
> - `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` (architecture, cycle, scores)
> - `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` (étiquetage, 4 niveaux, SMART, risques)
> - `docs/P3_AUDIT_SCHEMA_VEILLEAI.md` (audit P3.1 et proposition de schéma additive)
> - `docs/CONTEXTE_EXECUTION_P3_VEILLEAI.md` (état réel : fait / en cours / reste + prochaines actions)
> - `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md` (audit post-P3.1 lecture seule, points de transparence)
> - `docs/BRIEF_UX_EVALUATION_COEUR_METIER_VEILLEAI.md` (brief UX/UI cœur métier conservé, non démarré)

---

## 1. Règles non négociables

- [x] Travail en local uniquement, aucun commit/push tant que l'utilisateur ne le demande pas.
- [x] Aucune modification de production, aucune suppression de données sans autorisation explicite.
- [x] Vérifier les données réellement présentes en base **avant** toute migration ; sauvegarde obligatoire.
- [x] Ne pas supposer que la base locale et la production contiennent les mêmes données.
- [x] Le LLM propose, le backend vérifie, l'analyste valide.
- [x] Aucune donnée inventée : preuve non retrouvée dans le texte = preuve rejetée.
- [x] VeilleAI est **multi-projets et générique** : le projet « cellule de veille » est un cas de test, pas le modèle de l'application.
- [x] Aucun pays, secteur, concurrent ou mot-clé codé en dur dans le code métier.

---

## 2. Décisions validées par l'utilisateur

| Sujet | Décision |
|---|---|
| Politique géographique | **1a** — `DIRECT` → KEEP, `INDIRECT` → KEEP/REVIEW selon pertinence, `OUT_OF_SCOPE` → REVIEW (exclu des indicateurs et dashboards tant que non validé). **Configurable par projet.** |
| Prompts | **2a** — 2 prompts : (1) qualification + faits + citations vérifiables, (2) analyse stratégique (opportunités, menaces, risques, impacts, recommandations). Sorties validées par schéma backend. |
| Données existantes | **3a** — backfill `hypothesis_id`, recalcul QCV, ré-enrichissement progressif par lots. Anciennes analyses conservées avec `analysis_version = 1`. Aucune suppression. |
| Démarrage | **4a** — S0 (app locale fonctionnelle + projet de test) puis correction des 3 points de rupture `hypothesis_id`. |
| Volume | Commencer par `REVIEW`, pas d'exclusion automatique, tant que l'effet du filtrage n'est pas mesuré. |
| `RawItem.hash` | Étudier la contrainte actuelle et tester la modification sur une base de test. Isolation par projet obligatoire (un même article peut servir plusieurs projets). |
| Vision fonctionnelle | Validée le 2026-12-03 : hiérarchie projet → objectifs → axes → hypothèses → questions → plans ; cycle en 9 étapes ; étiquetage multi-dimensions ; 4 niveaux d'évaluation ; SMART facultatif ; matrice de criticité 5×5. |
| Corriger avant P3 | **E1** (confiance LLM ≠ soutien QCV), **E2** (`UNKNOWN` visible), **E6** (preuves totales vs exploitables). |
| Après P3 | **E3** (historique des overrides), **E4** (`qcv_config` configurable), **E7** (recalcul après réaffectation). |
| Avant automatisation | **E5** (limite de reprise, backoff, verrou, traçabilité `enrichPlan`) — ne pas automatiser les retries avant ces protections. |

### 2.1 Écarts P2 — décisions de correction

| # | Écart constaté | Décision | Priorité |
|---|---|---|---|
| E1 | `confidence` LLM et `evidence_count` affichés comme conclusion dans `hypothesis-insight.service.ts`, `insight-generator.service.ts`, `analyse.service.ts`, `reports.service.ts`, `AnalysePage.tsx`, `ProjectInsightDashboardPage.tsx`, kanban de `ProjectDetailPage.tsx`. | Remplacer par QCV + motif + preuves exploitables + sources indépendantes ; ne plus présenter la confiance LLM comme un soutien. | Haute — avant P3 |
| E2 | `UNKNOWN` distinct en base mais invisible ; aucune API de preuves. | Endpoint de preuves + résumé par note (dont `UNKNOWN`), catégorie et caractère officiel. | Haute — avant P3 |
| E3 | Override projet non historisé et non identifié dans le snapshot. | `override_id` / `override_version` + historique. | Moyenne — après P3 |
| E4 | `qcv_config` non modifiable ; seuils `0.4/0.1/-0.4` codés en dur. | Endpoint + UI ; seuils dans la configuration projet. | Moyenne — après P3 |
| E5 | Retry sans limite/backoff ; `enrichPlan` non tracé ; concurrence possible. | `max_attempts`, `next_retry_at`, verrou, tentative tracée. | Haute — avant automatisation |
| E6 | `evidence_count` inclut les preuves hors pertinence sans distinction. | Ajouter `exploitable_evidence_count` et `excluded_low_relevance_count` ; les afficher. | Haute — avant P3 |
| E7 | Réaffectation d'article : l'ancienne évaluation n'est pas recalculée. | Recalculer les deux hypothèses. | Moyenne — avec P9 |

### Séquence unique d'exécution (consolide l'ordre validé + la vision métier)

Chaque phase ne démarre que si sa dépendance est vérifiée en base : on ne construit
jamais une conclusion sur une preuve non vérifiée, ni un score sur une source non
qualifiée.

| # | Phase | Dépend de | Pourquoi à ce moment |
|---|---|---|---|
| 1 | **P1** ✅ preuves + QCV | — | socle de tout calcul ultérieur |
| 2 | **P2** ✅ `SourceRegistry` (fiabilité A–E) | P1 | remplace le `0.5` provisoire du poids QCV et fournit `Authority` à CRAAP |
| 3 | **P2b** cohérence QCV (E1/E2/E6) | P1, P2 | aucun écran ne présente plus la confiance LLM comme un soutien |
| 4 | **P3** qualification (mots-clés, géographie, acteurs) | P1, P2b | produit le « hors périmètre » dont le calcul du bruit a besoin |
| 5 | **P7** bruit (statuts, raisons, taux) | P2, P3 | mesure ce que la qualification écarte, sans supprimer |
| 6 | **P8** CRAAP (source + contenu) | P2, P7 | sépare qualité de source et pertinence stratégique |
| 7 | **P4** deux prompts + `ProjectContext` + validation JSON | P2, P3, P8 | le schéma de sortie intègre CRAAP et les groupes de mots-clés |
| 8 | **P9** extraction paragraphe + étiquetage multi-dimensions | P1, P4 | transforme l'article en informations élémentaires étiquetées |
| 9 | **P10** croisement + syndication + `StrategicSignal` | P9 | ne conclut qu'à partir de preuves croisées et indépendantes |
| 10 | **P11** questions de veille sourcées | P9, P10 | répond avec preuves, ou dit « données insuffisantes » |
| 11 | **P12** risques `P×I`, recommandations, alertes expliquées | P10, P11 | fusionne l'ancien P5 (écrans Concurrents / Risques / Preuves) |
| 12 | **P6** Insight Engines réécrits sur les signaux sourcés | P10, P12 | les moteurs existants s'appuient enfin sur des preuves |
| 13 | **P13** évaluation méthodologique | toutes | précision/rappel, taux de bruit, faux positifs de citation |

> Détail du cycle, des scores, du modèle de données et des tests :
> `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`.

---

## 3. Audit multi-projets — éléments codés en dur

### 3.1 Ce qui est déjà générique (vérifié)

- [x] Aucune occurrence de `Tunisie`, `Algérie`, `France`, `tourisme`, `Booking`, `Traveltodo`, `Expedia` dans `backend/src` ni `frontend/src`.
- [x] `MonitoringType` couvre 22 types de veille (stratégique, concurrentielle, technologique, réglementaire, scientifique, réputationnelle…). `backend/prisma/schema.prisma:59-82`.
- [x] Un projet porte `problematique`, `monitoring_type`, `keywords`, `frequency`, `organisation_id`, `owner_user_id`.
- [x] Les périmètres existent en base (`ProjectPerimeter`, `GEOGRAPHIC`/`SECTORAL`) et sont rattachables aux hypothèses.

### 3.2 Ce qui suppose implicitement un seul type de veille (à corriger)

| # | Constat | Fichier:ligne | Impact multi-projets |
|---|---|---|---|
| A1 | `Project.keywords String[]` : **un seul groupe**, pas de distinction obligatoire / contextuel / exclu | `schema.prisma` (`model Project`) | Impossible de paramétrer finement la collecte par projet |
| A2 | Les périmètres sont transformés en mots-clés, pas utilisés comme périmètre | `collection.manager.ts:379-406` | Un projet réglementaire ou scientifique hérite d'un filtrage inadapté |
| A3 | Les 5 premiers mots (> 4 lettres) de l'objectif deviennent des mots-clés de collecte | `collection.manager.ts:379-406` | Bruit : « cette », « comment », « projet »… |
| A4 | Filtre `INCLUDE` = OR pur | `keyword.filter.ts:9-13` | Un seul mot suffit → hors-sujet massif |
| A5 | Aucune langue de collecte paramétrée par projet (détection auto seulement) | `processing.service.ts` | Un projet multi-langues n'est pas configurable |
| A6 | Aucun modèle `Competitor` : impossible de déclarer les acteurs à surveiller par projet | `schema.prisma` | La veille concurrentielle repose sur des mots-clés, pas des entités |
| A7 | Prompt toujours centré hypothèse : `hypothesis_impact` obligatoire, question de recherche par défaut | `enrichment.prompt.ts:1-30`, `ai-enrichment.service.ts:76` | Un projet sans hypothèse est artificiellement évalué |
| A8 | `enrichPlan()` passe `perimeters: []` et n'écrit aucun `hypothesis_id` | `ai-enrichment.service.ts:237, 249-264` | Perte de contexte projet |
| A9 | Le controller ignore `hypothesis_id` envoyé par le frontend | `ai-enrichment.controller.ts:15-21` | 3ᵉ point de rupture |
| A10 | Seuils d'alerte fixes (0,85 / 0,8), déduplication par `contains(message)` | `alertes.service.ts:68-105` | Non configurable par projet, spam email |
| A11 | `Stakeholders` réservés aux projets d'organisation | `stakeholders.service.ts:21` | Règle métier codée en dur |
| A12 | Lexiques sentiment/tendance français figés | `analyse.service.ts:483-530` | Non adapté aux projets non francophones |
| A13 | Libellés « veille stratégique » figés (rapports, mails, login) | `reports.service.ts:210`, `mail.service.ts:130` | Cosmétique, sans impact fonctionnel |

### 3.3 Modèles existants — anti-doublon (audit 2026-12-03)

| Besoin | Existant | Décision |
|---|---|---|
| Projet / objectif / axe / hypothèse | `Project`, `ProjectObjective`, `ProjectAxis`, `ProjectHypothesis` | conserver, extension additive |
| Question de veille | `CollectionPlan.question` | `ProjectQuestion` en P11 avec reprise, pas de doublon immédiat |
| Plan / sources / mots-clés de plan | `CollectionPlan`, `CollectionPlanSource`, `CollectionPlanKeyword` | conserver |
| Périmètre | `ProjectPerimeter`, `HypothesisPerimeter` | conserver ; `Scope` redondant, ne plus alimenter |
| Mots-clés projet | `Project.keywords` | transition vers `ProjectKeyword`, sans suppression |
| Acteurs internes | `ProjectStakeholder` | conserver ; ne pas y mettre des concurrents |
| Concurrents | aucun | `Competitor` en P3 |
| Fiabilité source | `SourceRegistry`, `SourceRegistryHistory`, `ProjectSourceOverride` | conserver (P2) |
| Preuve / version | `Evidence`, `EnrichedItemVersion` | conserver, extension additive |
| Évaluation hypothèse | `HypothesisEvaluation` | conserver, ajouter preuves exploitables et lacunes |
| Signaux / tendances | `WeakSignal`, `TrendPoint`, `Insight` | conserver ; `StrategicSignal` (P10) devient la source de vérité, `Insight` en dérive |
| Alerte | `Alert` | conserver, étendre |
| Risque / recommandation | aucun | créer en P12 |
| Étiquetage | JSON `entities` / `topics` | ne pas utiliser comme base métier ; `InformationTag` en P9 |
| CRAAP contenu | aucun | `CraapEvaluation` en P8 |
| Qualification document | aucun | `DocumentQualification` en P3 |

> Détail : `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §14.3.

---

## 4. Adaptations architecturales génériques

Principe : **le domaine est une configuration de projet, pas du code**.

- [ ] `Project` : ajouter `languages String[]`, `relevance_config Json?`, `qualification_config Json?`, `alert_config Json?`, `is_geographic Boolean @default(true)`.
- [ ] Remplacer le `keywords String[]` par une table `ProjectKeyword { project_id, term, group: REQUIRED|CONTEXT|EXCLUDED, weight }` (migration additive, `keywords` conservé le temps de la transition).
- [ ] `ProjectPerimeter` : utiliser `type` (`GEOGRAPHIC`/`SECTORAL`) dans le filtrage au lieu de le convertir en mot-clé ; ajouter `normalized_value`, `aliases`, `level`, `iso_code`.
- [x] Table `SourceRegistry` globale (`domain @unique`, `reliability_grade A–E`, `is_official`) + override optionnel par projet (P2).
- [ ] Table `Competitor { project_id, name, aliases, type DIRECT|INDIRECT }` + `CompetitorMention`.
- [x] Table `Evidence { enriched_item_id, hypothesis_id, claim, quote, polarity, weight, verified }` — créée (P1). Extension prévue : `paragraph_index`, `char_start/char_end`, `page_number`.
- [ ] Table `InformationTag` multi-dimensions (nature, force, orientation, effet, thématique, rattachement, temporalité, statut) + `ProjectTagDefinition` + `Evidence.status` (`PERTINENT` / `OUT_OF_SCOPE` / `TO_REVIEW` / `REJECTED_NOISE`).
- [ ] Table `CraapEvaluation { document_id, version, currency, relevance, authority, accuracy, purpose, justification }` — évaluation contenu distincte de la note source.
- [ ] Table `StrategicSignal` + `SignalEvidence` (connaissance stratégique sourcée, plusieurs preuves, sources indépendantes).
- [ ] Table `Risk { probability 1–5, impact 1–5, criticality = P×I, justification }` — jamais de criticité sans risque identifié.
- [ ] Table `Recommendation { finding, interpretation, consequences, actions, priority, horizon, status }` — proposition à valider par l'analyste.
- [ ] Table `ProjectQuestion` (questions de veille) + réponses sourcées ; reprise de `CollectionPlan.question`.
- [ ] Table `ObjectiveSmartEvaluation` (SMART facultatif, non bloquant) + suggestion de reformulation.
- [ ] Table `DocumentQualification` (décision, géographie, mots-clés trouvés, raisons, version de config, snapshot).
- [ ] Détection de **syndication** (similarité de texte / même dépêche) : dix reprises d'un communiqué ≠ dix preuves indépendantes.
- [ ] `ProjectContext` DTO passé aux prompts : type de veille, question, hypothèses, groupes de mots-clés, périmètres, concurrents, langues, schéma de sortie attendu.
- [ ] Presets par type de veille (concurrentiel, réglementaire, technologique, scientifique…) : **facultatifs**, ils ne remplacent jamais la configuration du projet.
- [ ] Aucune règle métier dans les services : tout seuil/poids utilisé pour un projet vient de `relevance_config` / `qcv_config` / `qualification_config` / `alert_config`, avec valeurs par défaut neutres.

> Vue d'ensemble, formules, matrice 5×5 et audit détaillé :
> `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`.

---

## 5. Phases d'exécution

### S0 — Socle local (terminé)

- [x] Backend démarre sur `localhost:3000` (base locale `localhost:5434`, sans Ollama).
- [x] Frontend démarre sur `localhost:5173` (proxy `/api`).
- [x] Inscription / connexion fonctionnelle.
- [x] Création d'un projet de test (type de veille générique, pays configurables).
- [x] Collecte réelle sur 2–3 sources déclarées.
- [x] Enrichissement réel sur les articles collectés.
- [x] Relevé de l'état réel (compteurs collectés / nettoyés / enrichis) consigné dans le journal.

### P0 — `hypothesis_id` : 3 points de rupture (terminé, vérifié en base)

- [x] `ai-enrichment.controller.ts` : lire `hypothesis_id` (body ou query) et le transmettre.
- [x] `api.ts` : envoyer `hypothesis_id` au bon endroit (body).
- [x] `enrichProject()` : écrire `hypothesis_id` depuis le plan (`plan.hypothesis_id`).
- [x] `enrichPlan()` : écrire `hypothesis_id` + périmètres issus de l'hypothèse.
- [x] Recalcul de `HypothesisEvaluation` déclenché avec le bon identifiant.
- [x] Vérification en base : `HypothesisEvaluation` > 0 preuve pour l'hypothèse testée.

### P1 — `Evidence` et QCV pondéré (terminé, vérifié en base)

- [x] Migration `Evidence` (+ enums `EvidencePolarity`).
- [x] Écriture des preuves depuis l'enrichissement, citations vérifiées par recherche exacte dans le texte nettoyé (rejet des citations reformulées/inventées).
- [x] Backfill `hypothesis_id` sur les lignes existantes (script idempotent `backend/scripts/backfill-hypothesis-id.js`, `--dry-run`).
- [x] Recalcul QCV pondéré `E = Σ(wᵢ·pᵢ)/Σwᵢ`, `w = fiabilité × pertinence` (l'indépendance est comptée séparément).
- [x] Garde-fous : minimum de sources indépendantes (3 par défaut, désormais configurable par projet via `Project.qcv_config` en P2), preuves contradictoires conservées.
- [x] Anciennes analyses conservées : `EnrichedItemVersion` archive la version précédente avant réécriture ; `force` n'efface plus rien.
- [x] Vérification en base : run final **18/25** articles passés en `analysis_version = 2` (7 échecs réseau Groq `ETIMEDOUT`, articles restés en v1 sans perte), **4 preuves vérifiées** sur 2 domaines indépendants, toutes `NEUTRAL` → `weighted_score = 0.000`, statut `NEEDS_MORE_RESEARCH` par garde-fou (corpus de test hors sujet, comportement attendu).

### P2 — `SourceRegistry` (implémenté et vérifié en local)

- [x] Migration additive + seed des sources connues (note A–E justifiée par écrit, versionnée).
- [x] Fiabilité lue depuis le registre, **jamais demandée au LLM** (`resolveForUrl`).
- [x] Repli explicite (`UNKNOWN = 0.5`) si domaine absent, affiché comme tel.
- [x] Historisation : chaque changement de note incrémente `version` et écrit `SourceRegistryHistory` (vérifié : 3 versions conservées).
- [x] Surcharge par projet (`ProjectSourceOverride`) prioritaire sur le registre global, sans modifier le registre global.
- [x] Photographie de la fiabilité sur chaque `Evidence` : `source_registry_id`, `registry_version`, `source_category`, `is_official`, `reliability_evaluated_at`.
- [x] Seuils QCV configurables par projet (`Project.qcv_config`) : `min_independent`, `allow_single_official`, `official_min_grade`, `min_relevance`.
- [x] Motif explicite du statut (`status_reason`) : aucune preuve ≠ preuves neutres ≠ preuves hors sujet ≠ sources insuffisantes ≠ preuves contradictoires.
- [x] Preuve non pertinente conservée mais exclue du calcul (`min_relevance`) ; reprises d'un même communiqué regroupées par citation identique (détection sémantique complète prévue en P10).
- [x] Tentatives d'enrichissement explicites (`SUCCESS` / `FAILED_RETRYABLE` / `FAILED_PERMANENT` / `PENDING`) + relance ciblée `retry-failed` (test réel `limit=1`, aucune version 3 créée).
- [x] Tests locaux : 8 cas QCV (dont les cinq cas de discernement), 6 tests registre/snapshot, résolution réelle sur la base locale.
- [ ] Interface d'administration complète du registre (liste, édition, historique) — endpoints disponibles, UI dédiée reportée.
- [ ] Détection de syndication sémantique (paraphrases, même dépêche reformulée) — P10 ; P2 ne regroupe que les citations identiques.

### P2b — Cohérence QCV : E1 / E2 / E6 (fait le 2026-12-03, avant P3)

- [x] **E1** : retirer `confidence` LLM et `evidence_count` des lectures de conclusion.
  - [x] `hypothesis-insight.service.ts` : conclusion fondée sur `status` / `status_reason` / `weighted_score`, plus sur `support_count > against_count * 2`.
  - [x] `insight-generator.service.ts` : ne plus propager la confiance LLM comme confiance d'hypothèse.
  - [x] `analyse.service.ts` : renvoyer QCV + motif + preuves exploitables + sources indépendantes.
  - [x] `reports.service.ts` : remplacer « X % confiance · N preuves » par le QCV et son motif.
  - [x] `AnalysePage.tsx` : afficher le QCV, pas un pourcentage de confiance LLM.
  - [x] `ProjectInsightDashboardPage.tsx` : idem.
  - [x] `ProjectDetailPage.tsx` (kanban) : supprimer « Conf: X % » mélangé au QCV.
- [x] **E2** : rendre `UNKNOWN` et la fiabilité visibles.
  - [x] Endpoint `GET /projects/:projectId/evidence` (filtres hypothèse, note, polarité, vérifiée, pertinence).
  - [x] Endpoint `GET /projects/:projectId/evidence/summary` (total, vérifiées, exploitables, `UNKNOWN`, note A–E, catégorie, officielle).
  - [x] UI : onglet « Preuves » avec badge de note (`A`–`E`, `UNKNOWN`) + libellé « Fiabilité non évaluée ».
- [x] **E6** : distinguer preuves vérifiées et exploitables.
  - [x] `HypothesisEvaluation.exploitable_evidence_count` + `excluded_low_relevance_count` (migration additive + script de réalignement idempotent).
  - [x] Afficher « N preuves vérifiées dont M exploitables, X exclues pour pertinence ».
- [x] Tests : `UNKNOWN` ≠ `C`, preuve sous seuil conservée mais exclue, aucun écran ne présente la confiance LLM comme un soutien (20/20).
- [x] Vérification sur la base locale : 4 preuves `UNKNOWN / 0.5`, 0 exploitable, 4 exclues pour pertinence, `weighted_score=null`, motif `LOW_RELEVANCE_ONLY`.

> Limites connues à ce stade : `confidence` reste stockée pour audit interne,
> mais n'est plus affichée comme conclusion ; les seuils de décision QCV restent
> codés en dur jusqu'à E4 ; les overrides de source ne sont pas encore historisés
> (E3) ; les retries ne sont pas automatiques tant que E5 n'est pas traité.

### P3 — Qualification multi-projets (mots-clés, géographie, acteurs)

> P3 n'est pas un simple filtre `REQUIRED` / `CONTEXT` / `EXCLUDED`. C'est la
> qualification du document par rapport au cadrage complet du projet, avec décision,
> motif, historique et mesure — sans suppression.

**Audit préalable (2026-12-03, avant code)** — modèles existants à réutiliser / ne pas dupliquer :
- `Project.keywords` (`String[]`) : existe déjà → rétro-remplissage idempotent vers `ProjectKeyword` type `CONTEXT`, sans suppression.
- `ProjectPerimeter` (`type`/`value`, lié projet/objectif/axe) : existe → **étendre** (aliases, normalisation, niveau, iso_code, actif) ; ne pas recréer.
- `Scope` : existe mais gelé (A4) → ne plus enrichir, migrer les lectures vers `ProjectPerimeter`.
- `CollectionPlanKeyword` : lié à un plan, pas au projet → conserver pour la collecte ; `ProjectKeyword` sera la référence de qualification projet.
- `ProjectStakeholder` : existe (acteur déclaré) ; `Competitor` reste à créer en P3 pour la veille concurrentielle (nom/aliases/type/statut), distinct des stakeholders organisationnels.
- `ProcessedItem` : porte le contenu/titre/source/langue à qualifier ; aucun champ de qualification actuellement.
- Aucun modèle `DocumentQualification` / `ProjectKeyword` / `Competitor` en base → créations additives uniquement, après validation du schéma exact.
- Prérequis respecté : E1/E2/E6 corrigés ; E5 non résolu → **pas d'automatisation des retries** pendant P3.

**P3.1 appliquée localement le 2026-12-04** (autorisation explicite) : migration additive `20261204170000_p3_qualification_schema` (8 enums, 3 tables, extension `Project`/`ProjectPerimeter`, FK composite `ON DELETE RESTRICT`), sauvegarde préalable, compteurs métier inchangés, `prisma validate/generate` OK. Migration conservée dans `backend/prisma/migrations/` pour exécution future en production. Audit post-migration : `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md`.

- [x] Audit P3.1 : schéma actuel, données réelles, contraintes/index, services existants, sauvegarde et proposition additive documentés.
- [x] **P3.1 migration additive appliquée localement** : enums/tables/colonnes/index/FK, `prisma generate`, compteurs inchangés, tables P3 vides. Aucun DROP/DELETE/UPDATE métier. Migration conservée pour la prod.
- [x] `ProjectKeyword` (REQUIRED / CONTEXT / EXCLUDED) + pondération, alias, langue, mode de correspondance (schéma).
- [x] Rétro-remplissage idempotent de `Project.keywords` vers `CONTEXT`, sans suppression. **(P3.2 exécuté localement le 2026-12-04 — 6 créés, 0 doublon, 0 `MANUAL` altéré)**
- [x] `ProjectPerimeter` étendu : `normalized_value`, `aliases`, `level` (`COUNTRY`/`REGION`/`CITY`/`MARKET`/`CUSTOM`), `iso_code`, `is_active` (schéma).
- [ ] `GeographicResolver` **par projet** : pays, régions, villes, marchés, alias multilingues déclarés par le projet ; aucun dictionnaire global imposé.
- [ ] `CompetitorMatcher` paramétré par projet (`Competitor` + alias).
- [ ] `DocumentQualification` : décision `KEEP` / `REVIEW` / `EXCLUDE`, `geo_decision` `DIRECT` / `INDIRECT` / `OUT_OF_SCOPE` / `UNKNOWN`, scores, termes trouvés, raisons, version et snapshot de configuration.
- [ ] Matrice de décision : `REQUIRED` non satisfait → `REVIEW` ; `EXCLUDED` → `REVIEW` par défaut ; géographie `UNKNOWN` → `REVIEW` ; aucun mot-clé → aucun rejet.
- [ ] `auto_exclude=false` et `gate_collection=false` par défaut (observation seule).
- [ ] Mesure avant/après du volume qualifié avant toute exclusion automatique.
- [ ] API : mots-clés, périmètres, concurrents, configuration de qualification, relance `dry_run`, liste et statistiques.
- [ ] UI : trois groupes de mots-clés, périmètres avec alias, badges `KEEP` / `REVIEW` / `EXCLUDE` + raison.
- [ ] Tests : deux projets différents qualifient différemment le même article ; alias multilingue reconnu ; `REQUIRED` non satisfait + contexte riche → `REVIEW` ; `UNKNOWN` géographique → `REVIEW` ; aucune suppression.

### P4 — Deux prompts, validation JSON, citations

- [ ] Prompt 1 : qualification + faits + citations.
- [ ] Prompt 2 : analyse stratégique (opportunités, menaces, risques, impacts, recommandations).
- [ ] DTO + validation de schéma backend (`class-validator`).
- [ ] Vérification systématique des citations.
- [ ] `max_tokens` relevé et testé sur Mistral **et** Groq.
- [ ] `ProjectContext` injecté dans les deux prompts.

### P5 — Risques, alertes typées, écrans *(fusionné dans P12)*

> Conservé pour mémoire : ces cases sont reprises et complétées en **P12**
> (risques `P×I`, recommandations, alertes expliquées, écrans Concurrents / Risques / Preuves).
> Ne pas compter cette section deux fois dans l'avancement.

- [ ] `StrategicRisk` : probabilité × gravité, matrice 5×5, valeurs brutes conservées.
- [ ] `Alert` : `type`, `severity`, `dedupe_key @unique`, `payload`, lien article.
- [ ] Emails en digest, plus d'email par article.
- [ ] Écran « Concurrents » (mouvements par axe).
- [ ] Écran « Risques » (matrice).
- [ ] Filtres zone / concurrent / axe / décision / validation sur la liste enrichie.
- [ ] Bloc « Preuves » avec citations exactes + Valider / Rejeter.

### P6 — Insight Engines et évaluation scientifique

- [ ] `weak-signal` : conserver le type entité/sujet, corriger l'univers des thèmes.
- [ ] `trend-detection` : corriger `if (currentFreq > 0)`.
- [ ] `anomaly-detection` : baseline calendaire cohérente, pas de « sentiment amélioré » sur période vide.
- [ ] Chaque insight porte les `enriched_item_id` qui le justifient.
- [ ] Jeu annoté (≈ 50 articles) + precision / recall de la qualification.

### P7 — Gestion du bruit et qualification

- [ ] Statuts de rejet (`PERTINENT` / `OUT_OF_SCOPE` / `TO_REVIEW` / `REJECTED_NOISE`) + raison lisible.
- [ ] Détection : doublons, contenus incomplets, publicités, hors sujet, contenu vide/tronqué.
- [ ] Taux de bruit par lot de collecte : `(doublons + incomplets + pubs + hors périmètre) / collectés`.
- [ ] Taux d'informations pertinentes après qualification, historique conservé.
- [ ] Aucune suppression : les rejets restent consultables et réexaminables.
- [ ] Mesure avant/après du filtrage avant toute exclusion automatique.

### P8 — Qualification CRAAP

- [ ] `SourceRegistry` (P2) branché : note A–E lue, jamais demandée au LLM.
- [ ] `CraapEvaluation` contenu : Currency / Relevance / Authority / Accuracy / Purpose + justification.
- [ ] Séparation explicite source ↔ contenu dans l'API et l'UI.
- [ ] Repli `UNKNOWN` affiché comme tel, jamais transformé en note implicite.
- [ ] Accuracy adossée aux citations vérifiées (pas de corroboration inventée).

### P9 — Extraction paragraphe et étiquetage multi-dimensions

- [ ] Segmentation en paragraphes avec offsets (`char_start`, `char_end`) et `page_number` pour les PDF.
- [ ] Extension `Evidence` : `paragraph_index`, `char_start`, `char_end`, `page_number`, `document_type`.
- [ ] Table `InformationTag` : nature, force du signal, orientation, type d'effet, thématique, rattachement (objectif/axe/hypothèse/question), temporalité, statut.
- [ ] Table `ProjectTagDefinition` : valeurs autorisées, alias, description, catégories personnalisées par projet.
- [ ] Information sans rattachement fiable → `TO_REVIEW` / `OUT_OF_SCOPE`, jamais inventée ni supprimée.
- [ ] Information pertinente sans hypothèse → classée sur un axe et proposée à l'analyste.
- [ ] `ProjectQuestion` (questions de veille) rattachables aux axes/hypothèses ; reprise de `CollectionPlan.question`.
- [ ] Le LLM ne peut proposer que `A_EXAMINER` / `A_CONFIRMER` ; validation humaine pour `VALIDE` / `REJETE`.

### P10 — Croisement des informations et signaux faibles

- [ ] Détection de syndication (même dépêche/communiqué) : similarité de texte, URL canonique.
- [ ] Compteur `independent_sources` distinct du nombre brut de preuves.
- [ ] Regroupement par acteur / axe / hypothèse / question / événement / produit / marché / période.
- [ ] Convergences, contradictions, répétitions et évolutions identifiées explicitement.
- [ ] Table `StrategicSignal` + `SignalEvidence` : preuves composantes, dates, confiance, incertitudes.
- [ ] Chaque signal affiche opportunités/menaces possibles, conséquences et recommandations à envisager.

### P11 — Questions de veille et synthèse sourcée

- [ ] Endpoint de réponse aux questions par projet (`ProjectQuestion`).
- [ ] Réponse structurée par dimension (ex. marketing mix 4P) à partir des preuves vérifiées.
- [ ] Chaque constat porte `evidence_id` + citation + URL + date (+ page PDF).
- [ ] Si une dimension est vide : l'écrire explicitement et lister les informations manquantes.
- [ ] Aucune comparaison avec l'organisation sans données internes disponibles.

### P12 — Risques, recommandations et notifications intelligentes

- [ ] `Risk` : probabilité 1–5, impact 1–5, criticité `P×I`, justifications conservées.
- [ ] Aucune criticité calculée sans risque réel ou potentiel identifié.
- [ ] `Recommendation` : constat, interprétation, conséquences, actions, priorité, horizon, responsables proposés, KPI.
- [ ] Statut de recommandation `PROPOSED` / `VALIDATED` / `REJECTED` (validation analyste).
- [ ] `Alert` : `type`, `severity`, `dedupe_key @unique`, `reason`, `payload`, `evidence_ids`.
- [ ] Règles de notification configurables par projet (pertinence × importance × urgence × criticité).
- [ ] Digest email : une notification explique sa raison et pointe vers les preuves.

### P13 — Évaluation méthodologique

- [ ] Corpus annoté (≈ 50 articles) : précision / rappel de la qualification.
- [ ] Mesure du taux de bruit avant/après filtrage.
- [ ] Taux de rejet des citations (faux positifs) revu sur échantillon.
- [ ] Traçabilité : chaque conclusion remonte à une citation et une URL.
- [ ] Rapport de mesure reproductible (protocole + chiffres) avant soutenance.

> Correspondance avec la vision métier détaillée :
> `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` (§3 cycle, §4 scores, §8 croisement, §15 plan).

---

## 6. Journal de session

| Date | Étape | Résultat |
|---|---|---|
| 2026-12-02 | Audit multi-projets | Aucun pays/secteur codé en dur ; 13 points d'architecture à rendre configurables (A1–A13). |
| 2026-12-02 | Plan persisté | Ce document créé ; cases à cocher = source de vérité de l'avancement. |
| 2026-12-02 | Démarrage local | `veille_db` locale vide (0 projet), 11 migrations appliquées, pas d'Ollama, Mistral/Groq configurés. Le sourcing direct de `.env.dev` échoue (`SMTP_PASS` non échappé) → démarrage par extraction ciblée de `DATABASE_URL`. |
| 2026-12-02 | S0 vérifié | Projet de test `COMPETITIVE` créé par API (perimètres pays/secteur configurables), 2 sources RSS (L'Économiste Maghrébin, Leaders), 1 objectif / 1 axe / 1 hypothèse / 1 plan + 6 mots-clés. Résultat : 25 collectés, 25 nettoyés, 25 enrichis. |
| 2026-12-02 | P0 vérifié en base | `EnrichedItem.hypothesis_id` renseigné sur 25/25 ; `HypothesisEvaluation` de l'hypothèse testée = 25 preuves, confiance 0.95. `force` ne supprime que l'hypothèse ciblée. |
| 2026-12-02 | Chaîne LLM | Mistral renvoie `402 billing_no_api_budget_configured` (clé valide, quota épuisé) ; bascule sur Groq `qwen/qwen3.8-27b`. Palier gratuit limité à 8000 TPM → premiers lots en échec (10/10, puis 6/10). Corrigé par `LLM_DELAY_MS=15000`, retry 429 déjà présent, et `describeError()` pour des logs lisibles (HTTP + message API au lieu de chaîne vide). |
| 2026-12-02 | P1 vérifié en base | Ré-enrichissement `force` terminé : **18/25** en `analysis_version = 2`, 18 versions archivées (aucune suppression), **4 preuves vérifiées** mot pour mot sur 2 domaines indépendants, polarité `NEUTRAL` → `weighted_score = 0.000`, statut `NEEDS_MORE_RESEARCH` par garde-fou. 3 citations rejetées (introuvables). 7 articles non traités : `Groq: ETIMEDOUT` (réseau, Ollama indisponible), restés en v1 intacts. |
| 2026-12-02 | Documentation vision métier | `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` créé : 3 niveaux (Document / Preuve / Connaissance), cycle en 15 étapes, scores distincts, CRAAP, extraction par paragraphe, étiquetage multi-labels, croisement et signaux faibles, questions sourcées, alertes expliquées, recommandations, modèle de données cible. Phases P7–P13 ajoutées à ce plan. |
| 2026-12-02 | Plan consolidé | Séquence unique P1 → P2 → P3 → P7 → P8 → P4 → P9 → P10 → P11 → P12 → P6 → P13 : une seule liste ordonnée par dépendances, remplace les deux listes précédentes. L'ancien P5 (risques/alertes/écrans) est explicitement fusionné dans P12. |
| 2026-12-03 | P2 vérifié en local | Migration additive `20261203120000_source_registry_attempts_status_reason` (aucune suppression). Registre seedé : 4 sources justifiées (2 officielles A, 2 médias C) ; historisation vérifiée sur 3 versions. `resolveForUrl` réel : `legislation.tn` A/0.9, `leaders.com.tn` C/0.6, domaine inconnu UNKNOWN/0.5. 25 tentatives reconstituées (18 `SUCCESS`, 7 `FAILED_RETRYABLE`). Relance ciblée `limit=1` : 1 article repris, `analysis_version=2`, aucune version 3. Statut QCV recalculé avec motif `LOW_RELEVANCE_ONLY` (4 preuves de pertinence 0,1–0,3 exclues du calcul). 14 tests ajoutés, 28/29 au total (1 échec préexistant sans lien). |
| 2026-12-03 | Audit ciblé P2 | Calcul QCV unique (`qcv-status.ts` via `updateHypothesisEvaluation`) ; aucune réécriture des preuves historiques. Écarts : E1 (confiance LLM affichée comme conclusion), E2 (`UNKNOWN` invisible), E3 (override non historisé), E4 (`qcv_config` non modifiable), E5 (retry sans limite), E6 (preuves totales vs exploitables), E7 (réaffectation non recalculée). Aucune correction appliquée pendant l'audit. |
| 2026-12-03 | Documentation vision | `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` créé : hiérarchie métier, 8 dimensions d'étiquetage, 4 niveaux d'évaluation, conclusion d'hypothèse explicable, SMART facultatif, matrice 5×5. `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` mis à jour (cycle 9 étapes, anti-doublon, E1–E7). Plan réordonné : P2b avant P3. |
| 2026-12-03 | P2b vérifié en local | E1/E2/E6 corrigés (local uniquement). Migration additive `20261203140000_qcv_evidence_visibility` + backfill idempotent `scripts/backfill-qcv-visibility.js` (1 évaluation réalignée). API preuves `GET /projects/:projectId/evidence` + `/summary` ; UI onglet Preuves + QCV/motif/exploitables/exclues ; rapport sans « % confiance ». Vérification réelle projet `78232924-3c2b-4a02-9fa6-9c37c4dfa5d1` : 4 preuves `UNKNOWN`, 0 exploitable, 4 exclues (pertinence 0,1–0,3 < 0,5), statut `NEEDS_MORE_RESEARCH / LOW_RELEVANCE_ONLY`, `weighted_score=null`. 20/20 tests ciblés, `tsc --noEmit` backend/frontend OK. Aucune donnée supprimée, aucun push. |
| 2026-12-04 | Audit P3.1 (avant migration) | `docs/P3_AUDIT_SCHEMA_VEILLEAI.md` créé : 1 projet, 25 `ProcessedItem`/`RawItem`/`EnrichedItem`, 4 `Evidence`, 4 `ProjectPerimeter`, 6 `CollectionPlanKeyword`, 0 `Scope`/stakeholder ; contraintes `RawItem.hash` global, FK `HypothesisPerimeter`, index existants ; compatibilité confirmée pour `perimeters`, `projects`, `collection.manager`, prompts. Sauvegarde `pg_dump` : `/tmp/opencode/veille_db_pre_p3_20261204.sql` (SHA-256 `5bd1569485343fc97cce24c61f1ed75ad418474cef544f83c1357667b9cdf3b5`). Proposition : `ProjectKeyword`, extension additive de `ProjectPerimeter`, `Competitor`, `DocumentQualification` append-only avec snapshot/version, `auto_exclude=false`, `gate_collection=false`. Aucune migration ni code P3 appliqués. |
| 2026-12-04 | Audit UX / frontend / backend cœur métier | `docs/AUDIT_UX_COEUR_METIER_VEILLEAI_2026-12-04.md` créé (lecture seule). Diagnostic réel : React/Vite + Recharts/ReactFlow, API Evidence/QCV/analyse existantes, mais OTAN info 1–6, criticité 5×5, graphe preuves, redondance, historique évaluations, annotations de référence et efficacité absents. Proposition : 9 vues par projet, dimensions fiabilité/crédibilité/pertinence/preuve-criticité séparées, DTO backend avant UI, prototypes DÉMO étiquetés avant branchement. Aucun code/migration/donnée modifié. |
| 2026-12-04 | P3.1 appliquée localement | Migration additive `20261204170000_p3_qualification_schema` appliquée sur autorisation explicite, après sauvegarde `/tmp/opencode/veille_db_pre_p3_1_apply_20261204_170020.sql` (SHA-256 `792c507bfca9da50c0ab07ffc898b17631c29d005d726ab09eda67c0ec4bca7a`). SQL SHA-256 `71ec3ba68acd2f9c660d071137dee72d5ad6bf1f5f247ecafeab9b1e32db1d28`. 8 enums, 3 tables, extension `Project`/`ProjectPerimeter`, FK composite `(project_id, processed_item_id) -> ProcessedItem(project_id,id)` `ON DELETE RESTRICT`, self-FK `SET NULL`, aucun unique `(project_id, processed_item_id)`. Compteurs métier identiques, `prisma validate/generate` OK, `migrate status` à jour (15 migrations). Migration conservée pour la prod. Enregistrement `_prisma_migrations` par SQL contrôlé (URL `.env` non joignable depuis l'hôte) — tracé, à ne pas reproduire en prod (`migrate deploy`). |
| 2026-12-04 | Audit post-P3.1 + correctifs | `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md` créé. Correctif `frontend/src/services/api.ts` : `GET /sources/project/:projectId`, `DELETE /collection-plans/sources/:sourceId`, `DELETE /collection-plans/keywords/:keywordId` ; `tsc --noEmit` frontend OK (test HTTP d'intégration restant). `.github/workflows/ci.yml` préparé (backend/frontend), non exécuté (aucun push). Aucun P3.2/P3.3, aucune donnée modifiée, aucun commit/push. |
| 2026-12-04 | P3.2 backfill exécuté localement | `backend/scripts/backfill-project-keywords.js` créé et exécuté (autorisation explicite). Sauvegarde `/tmp/opencode/veille_db_pre_p3_2_20261204_171723.sql` (SHA-256 `2ebdde66dffe28fe527ecd150abd9d86ee68dc10ea2f4fb55718c20399faed1c`). 1 projet, 6 mots-clés sources, **6 `ProjectKeyword` CONTEXT/BACKFILL créés**, 0 `MANUAL` avant/après, 0 conflit, 0 doublon. Normalisation identique à `normalizeForMatch` (accents conservés). Idempotence : 2e passage `created=0`. `Project.keywords`, RawItem, ProcessedItem, Evidence, CollectionPlanKeyword inchangés. `prisma validate` OK. Rapport : `docs/P3_2_BACKFILL_PROJECT_KEYWORDS_2026-12-04.md`. Aucun P3.3/P3.4, aucun commit/push. |
| 2026-12-04 | P3.3 plan technique (sans code) | `docs/P3_3_PLAN_TECHNIQUE_ET_TESTS_2026-12-04.md` créé : architecture `qualification/` (moteur pur + service append-only), contrat d'entrée/sortie, lecture exclusive de `ProjectKeyword`/`ProjectPerimeter`/`Competitor`, normalisation + folding accents au matching, modes `WORD`/`CONTAINS`/`EXACT`, règles de décision conservatrices (« un mot-clé CONTEXT ne suffit jamais à KEEP »), scores bornés, codes de raison, `config_hash` SHA-256 canonique (ids exclus), idempotence `hash + document_fingerprint`, verrou consultatif, 9 tests (dont isolation inter-projets et « Tunisie seule → REVIEW »). **Aucun code, aucune migration, aucune écriture DB, aucun commit/push.** |
| 2026-12-04 | P3.3 plan révisé après validation | D1–D5 validées ; D6 validée sous condition (empreinte sur contenu documentaire stable, verrou transactionnel tenu avant lecture, test de concurrence) ; D7 validée sous réserve (seuil `diagnostic_relevance` = classement uniquement, dimension non configurée neutralisée avec poids renormalisés, jamais notée 0). Diagnostic `NO_REQUIRED_CONFIGURED` en sévérité `CONFIG` (pas une erreur moteur). Variante `SCORE_GATE` abandonnée. **Implémentation toujours non autorisée** ; aucun code, aucune écriture DB, aucun commit/push. |

---

## 7. Risques suivis

- [ ] Gate géographique trop strict → perte de volume : rester en `REVIEW`.
- [x] JSON enrichi > `max_tokens: 1000` : relevé à 2 500 (Mistral et Groq) avec prompt 2.0 ; sur Groq gratuit, l'espacement `LLM_DELAY_MS` reste nécessaire (8000 TPM).
- [ ] `RawItem.hash` unique global : migration testée sur base seedée + isolation projet (un même article peut servir plusieurs projets).
- [ ] `entities` passé de `string[]` à objets : adapter le frontend en même temps.
- [x] Recalcul QCV : pondéré et vérifié sur le projet de test local (P1) ; recalcul à refaire sur le corpus de production avant soutenance, après accord explicite.
- [ ] Syndication : dix médias reprenant un communiqué ne doivent pas compter dix preuves → P2 regroupe les citations identiques ; détection sémantique des paraphrases à prévoir (P10).
- [ ] Multi-labels : une information peut toucher plusieurs axes/hypothèses → table de jointure obligatoire, pas de colonne unique (P9).
- [x] P2 — snapshot de fiabilité : les nouvelles preuves portent note, version et catégorie ; les 4 preuves antérieures à P2 restent volontairement en `UNKNOWN / 0.5` (valeur réellement utilisée lors de leur analyse), sans réécriture rétroactive.
- [ ] Coût / temps LLM : un appel par article ne suffit plus (paragraphes, croisement, questions) → prévoir lotissement et cache par version d'analyse.
