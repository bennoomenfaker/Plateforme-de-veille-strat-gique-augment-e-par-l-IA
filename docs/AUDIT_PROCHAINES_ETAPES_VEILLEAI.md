# Audit des prochaines étapes — VeilleAI

> **Date** : 2026-12-12 (révision 3 — P7 validé sur lot contrôlé, voir §14) ;
> révision 2 du 2026-12-11 14 h 30 en §12
> **Nature** : audit **lecture seule** du code, des tests, du schéma et de la
> documentation. Aucune migration, aucun changement de base, aucun commit, aucun
> push, aucun déploiement. Les modifications locales antérieures sont préservées.
> **But** : établir l'état réellement implémenté / testé / exposé / utilisé, puis
> recommander la prochaine tâche **sans la commencer**.
> **Livrable unique** : ce document. La seule autre écriture autorisée est une
> correction factuelle de la roadmap (voir §8.3).

---

## 0. Résumé exécutif

| Sujet | Verdict |
|---|---|
| **T-5.7 — API + UI de qualification** | ✅ Implémenté, testé, exposé. 6 routes scopées projet, DTO bornés, UI complète (liste, filtres, résumé, re-qualification, détail/historique). |
| **T-5.11 — branchement pipeline** | ✅ Branché dans `ProcessingService` après persistance, échec non bloquant. ✅ **Exercé le 2026-12-12** sur lot contrôlé : 6 décisions `COLLECTION` persistées avec `metadata.qualification` ; la base réelle ne contient toujours que la ligne `MANUAL` antérieure. |
| **T-5.12 — géographie configurable** | ✅ `geo_reference_terms` lu depuis `Project.qualification_config`, intégré au `config_hash`, testé (dont isolation). |
| **T-5.10 — étiquetage + offsets** | ✅ Migration appliquée en local, services/contrôleur câblés, 12 tests d'intégration. ⚠️ **0 étiquette et 0 définition en base locale** : jamais exercé sur données réelles. |
| **Moteur KEEP / REVIEW / EXCLUDE** | ✅ Règles et codes de raisons complets, `CONTEXT` seul jamais `KEEP`, conflits gérés. |
| **Mots-clés REQUIRED / CONTEXT / EXCLUDED** | ✅ **CRUD `T-5.13` livré localement (2026-12-12)** : 9 routes scopées projet, normalisation/unicité serveur, version de configuration incrémentée par transaction, UI dédiée. Données locales encore **6 mots-clés tous `CONTEXT`**, aucun REQUIRED/EXCLUDED : à remplir via l'écran avant un lot réel. |
| **Isolation projets** | ✅ Scoping service + contrôleur (`orgAccess`), FK composites, tests d'isolation et HTTP. |
| **Acteurs / concurrents / périmètres** | ⚠️ Périmètres ✅ (CRUD + 4 lignes), **concurrents : CRUD livré localement `T-5.13` (2026-12-12)** mais **0 ligne en base** — à alimenter via l'écran, acteurs = `ProjectStakeholder` (membres de l'org, pas « acteurs » métier d'un document). |
| **P7 — bruit** | ✅ **Validé sur lot contrôlé local (2026-12-12)** : `T-4.4`, `T-4.5`, `T-6.2` exécutés de bout en bout (collecte RSS locale → processing → qualification `COLLECTION` → `noise-stats`), **18/18 contrôles**. 6 décisions réelles (`KEEP=2`, `REVIEW=3`, `EXCLUDE=1`), 2 `SKIPPED` motivés, 1 quasi-doublon `SUSPECTED`, `noise.total=7/9`, `technical=0`. UI présente (Freebuff). Reste : lot réel web/PDF. Preuves : `docs/RAPPORT_VALIDATION_PIPELINE_ET_FINALISATION_P7.md`. |
| **T-5.8 — CRAAP** | ❌ **Non implémenté** : aucun modèle `CraapEvaluation`, aucun code CRAAP. Le registre source A–E existe et est branché côté enrichissement. |
| **Collecte** | 🟡 3 connecteurs (RSS, HTML statique, PDF) + API JSON partielle. **Pas de Playwright**, ni SPA, lazy loading, scroll infini, Shadow DOM, iframes. Pas de `robots.txt`, ni rate limiting par hôte, ni budget global. |
| **n8n / Hexabot** | 📄 Étude seulement. Aucune installation, aucune dépendance ajoutée. |

**Conclusion (révisée le 2026-12-12)** : la qualification est un **noyau solide
désormais observé de bout en bout** sur un lot contrôlé : collecte, traitement,
décisions `COLLECTION` et mesure de bruit y ont été prouvés (§14). Il reste
deux conditions avant CRAAP : **rendre la configuration de qualification
éditable** (aucun CRUD REQUIRED/EXCLUDED/concurrent) et **valider un lot réel**
(sources web hétérogènes, PDF) — le lot contrôlé n'utilise qu'un flux RSS local.

---

## 1. Méthode et preuves

### 1.1 Périmètre inspecté

- `backend/src/qualification/` (moteur, service, contrôleur, DTO, étiquetage) ;
- `backend/src/processing/`, `backend/src/etl/`, `backend/src/collection-engine/` ;
- `backend/src/source-registry/`, `backend/src/ai-enrichment/` ;
- `backend/src/scheduler/`, `backend/src/app.module.ts` ;
- `backend/prisma/schema.prisma` et les 17 migrations appliquées ;
- `frontend/src/pages/projects/ProjectQualificationsPage.tsx`, `ProjectDetailPage.tsx`,
  `frontend/src/services/api.ts` ;
- `docs/ROADMAP_GLOBALE_VEILLEAI.md`, `docs/ETAT_AVANCEMENT_VEILLEAI.md`,
  `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`,
  `docs/PLAN_AMELIORATION_VEILLEAI.md`,
  `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md`.

### 1.2 Preuves d'exécution (lecture seule)

- Base locale `veille-db-1` (`127.0.0.1:5434`) : **17 migrations appliquées**
  (18 entrées dans `prisma/migrations/`, dont `migration_lock.toml`).
- Comptages relus le 2026-12-11 après implémentation P7 : `Project` 1,
  `RawItem` 25, `ProcessedItem` 25 (tous `DONE`, 0 `SKIPPED`, 0 `FAILED`),
  `DocumentQualification` **1** (`MANUAL`), `ProjectKeyword` 6 (tous `CONTEXT`),
  `Competitor` 0, `ProjectTagDefinition` 0, `InformationTag` 0, `Evidence` 4,
  `SourceRegistry` 4. `qualification_config` du projet : `NULL`.
  **Après le lot E2E du 2026-12-12**, ces comptages sont **inchangés** : les
  fixtures `p7e2e-*` ont été supprimées et seuls des documents de test isolés
  ont porté les métadonnées P7 (§14).
- Tests backend (2026-12-12) : **43 suites / 326 tests PASS**.
- Tests frontend : **0** fichier de test.
- `tsc` backend/frontend : 0 erreur (dernier état documenté) ;
  `nest build` + `vite build` OK.
- Worktree : 71 chemins modifiés/non suivis, **aucun commit/push**
  (`HEAD = 6318888`).

### 1.3 Photographie de la base locale

| Table | Lignes | Interprétation |
|---|---:|---|
| `Project` | 1 | un seul projet de test |
| `ProjectKeyword` | 6 | **tous `CONTEXT`**, aucun REQUIRED/EXCLUDED |
| `Competitor` | 0 | concurrence non configurée |
| `ProjectPerimeter` | 4 | périmètres présents |
| `RawItem` | 25 | **tous `RSS`** |
| `ProcessedItem` | 25 | tous `DONE` |
| `DocumentQualification` | **0** | **qualification jamais exécutée sur données réelles** |
| `SourceRegistry` | 4 | A=2, C=2 |
| `Evidence` | 4 | preuves QCV existantes |
| `InformationTag` | **0** | étiquetage jamais exercé |
| `ProjectTagDefinition` | **0** | amorçage jamais lancé |
| `CollectionJob` | 2 | deux lots de collecte |

> **Lecture critique** : 25 documents traités mais **0 qualification**. Deux
> explications possibles : (a) les documents ont été traités avant le branchement
> T-5.11, ou (b) la qualification a échoué silencieusement (le `try/catch` est
> volontairement non bloquant). Sans log de qualification, on ne peut pas
> trancher. **C'est le premier point à lever avant de déclarer la chaîne
> « opérationnelle »** : rejouer un lot neuf et vérifier que
> `DocumentQualification` se remplit.

---

## 2. État réel par domaine

### 2.1 T-5.7 — API + UI

**Routes** (`backend/src/qualification/qualification.controller.ts`), toutes
préfixées `projects/:projectId`, protégées par `JwtAuthGuard` **et**
`OrgAccessService` :

| Méthode | Route | Accès | Rôle |
|---|---|---|---|
| `GET` | `qualifications` | read | liste paginée, filtres `decision`, `geo_decision`, recherche |
| `GET` | `qualifications/summary` | read | compteurs par décision + taux de couverture |
| `POST` | `qualifications/run` | write | re-qualification bornée (`limit`, `onlyStale`) |
| `GET` | `qualifications/:id` | read | détail + historique du document |
| `GET` | `processed-items/:id/qualification` | read | dernière décision courante |
| `POST` | `processed-items/:id/qualify` | write | qualification unitaire `MANUAL` |

- DTO bornés et énumérés (`qualification.dto.ts`) : pas de champ libre.
- **Aucune route PATCH/DELETE** : la décision est append-only, l'historique est
  conservé par `supersedes_id`.
- UI `ProjectQualificationsPage.tsx` : badges KEEP/REVIEW/EXCLUDE, filtres
  décision + géo + recherche, cartes de synthèse, bouton « re-qualifier les
  obsolètes » et « re-qualification forcée », tiroir de détail avec historique.
- `qualificationService` présent dans `frontend/src/services/api.ts`.
- Route frontend `/projects/:id/qualifications` déclarée.

**Verdict** : ✅ exposé et utilisable. Le seul manque fonctionnel visible est
l'**absence d'édition de la configuration de qualification dans cet écran** (les
mots-clés/concurrents/périmètres ne s'éditent pas là).

### 2.2 T-5.11 — branchement réel dans le pipeline

- `ProcessingService` injecte `QualificationService` (`processing.module.ts`
  importe `QualificationModule`).
- Après persistance d'un `ProcessedItem` `DONE`, appel
  `qualifyPersistedItem(project_id, created.id)` (`processing.service.ts:197-200`),
  qui délègue à `qualifyDocument(..., 'COLLECTION')`.
- `try/catch` isolé : un échec de qualification ne perd pas le document traité.
- Tests : unitaires de câblage + 5 tests d'intégration + 1 test de module Nest.

**Verdict** : ✅ branché **au niveau code et tests**. ⚠️ **non démontré sur un
lot réel** (0 ligne en base, cf. §1.3). À vérifier par une exécution contrôlée
`POST /projects/:id/process` sur des `RawItem` neufs.

### 2.3 T-5.12 — géographie configurable

- `qualification-config.ts` lit `Project.qualification_config.geo_reference_terms`
  (JSON, aucune migration) avec défaut générique dans `geo-reference.ts`.
- Les termes sont normalisés et **inclus dans le `config_hash`** : un changement
  de pays invalide bien les décisions obsolètes.
- `geo-matcher.ts` est paramétré (plus de liste de 24 pays codée en dur hors
  défaut).
- Tests `06-geography.spec.ts` : 8 cas, dont (h) isolation inter-projets et (e)
  impact sur le hash.

**Verdict** : ✅ conforme. Aucune action.

### 2.4 T-5.10 — étiquetage et offsets

- Migration `20261210120000_t5_10_information_tags_and_evidence_offsets`
  **appliquée en local** : `TagDimension`/`TagSource`/`TagTargetType`,
  `ProjectTagDefinition`, `InformationTag` (FK composites projet), offsets
  `Evidence` (`paragraph_index`, `char_start`, `char_end`, `page_number`,
  `document_type`), CHECK métier.
- `common/quote-range.ts` (citation exacte + offsets) et
  `common/paragraph-index.ts` (segmentation, hash, recalcul pour documents
  existants, localisation de citation).
- `TaggingService` + `TaggingController` : définitions par projet, amorçage
  idempotent de la convention, résolution valeur/alias, validation analyste,
  mise à jour des offsets.
- `ai-enrichment.service.ts` persiste le paragraphe et les offsets des citations
  vérifiées.
- 12 tests d'intégration réels (isolation, FK composites, CHECK, offsets,
  historique `NULL`).

**Verdict** : ✅ implémenté et testé. ⚠️ **non exercé en base locale**
(`InformationTag = 0`, `ProjectTagDefinition = 0`) : l'amorçage
`seedSystemDefinitions` et la proposition LLM n'ont jamais tourné sur le projet
réel. À couvrir par un test manuel de bout en bout.

### 2.5 Moteur de décision

Règles confirmées dans `qualification.engine.ts` :

| Situation | Décision |
|---|---|
| mot-clé `REQUIRED` trouvé | `KEEP` (`required_direct_keep`) |
| seulement `CONTEXT` | `REVIEW` (`context_only`) — **jamais `KEEP`** |
| `EXCLUDED` + `autoExclude` + `requiredConfigured` | `EXCLUDE` |
| `EXCLUDED` sans `autoExclude` | `REVIEW` |
| `REQUIRED` + `EXCLUDED` simultanés | `REVIEW` (conflit) |
| géo `GEO_DIRECT` | `KEEP` |
| hors périmètre géographique | `OUT_OF_SCOPE` bloque |
| concurrent trouvé | score, pas décision binaire |

Chaque décision persiste : `decision`, `geo_decision`, scores, `found_*`,
`matches`, `reasons`, `config_version`, `config_hash`, `config_snapshot`,
`trigger`, `supersedes_id`. **Les motifs de rejet sont bien conservés** au niveau
document (pas encore agrégés par lot, cf. §4).

**Verdict** : ✅ moteur solide et auditable.

### 2.6 Mots-clés REQUIRED / CONTEXT / EXCLUDED

- Modèle `ProjectKeyword` complet (`group`, `weight`, `language`, `aliases`,
  `match_mode`, `source`, `is_active`), unicité
  `(project_id, normalized_phrase, group, language)`.
- Le moteur ne lit que `ProjectKeyword` (`qualification.service.ts:171-188`).
- **Aucune écriture `projectKeyword.*` dans `backend/src`** : ni la création, ni
  la modification de projet n'alimentent la table. `Project.keywords` (tableau de
  chaînes historique) est écrit, mais **n'est pas la source du moteur**.
- Le seul écrivain est `backend/scripts/backfill-project-keywords.js`, exécuté
  manuellement, qui insère en `group=CONTEXT`.
- Conséquence : un projet créé ou édité via l'UI **ne verra jamais ses mots-clés
  entrer dans la qualification** sans relancer le backfill, et **ne pourra jamais
  avoir de REQUIRED/EXCLUDED** par l'application.
- En base locale : 6 mots-clés, **tous CONTEXT** ⇒ aucun `KEEP` par mot-clé
  possible aujourd'hui.

**Verdict** : ⚠️ **écart fonctionnel majeur**. `T-5.5` est « DONE » pour le
backfill de l'existant, pas pour le maintien de la configuration. C'est le
principal frein à l'exploitation réelle de la qualification.

### 2.7 Isolation inter-projets

- Scoping systématique `project_id` dans le service (`findFirst` avec
  `{ id, project_id }`) et dans le contrôleur (`orgAccess.assertProjectRead/Write`).
- FK composites (`@@unique([project_id, id])`) sur les tables liées à la preuve
  et à l'étiquette.
- Tests : `01-isolation.spec.ts` (refus d'un document du projet A sous le projet
  B, sans écrire), `12-http.spec.ts` (5 cas), test d'intégration des FK
  composites.
- La liste et le résumé ne peuvent pas fuiter : le `where` inclut toujours le
  projet.

**Verdict** : ✅ isolation défendue à trois niveaux (service, contrôleur, base).

### 2.8 Règles géographiques et acteurs

- **Géographie** : `ProjectPerimeter` est la source unique des périmètres
  (`perimeters.controller.ts` : create/list, lien hypothèse, delete). Le moteur
  combine périmètre et `geo_reference_terms`. ✅
- **Concurrents** : modèle `Competitor` (`name`, `normalized_name`, `aliases`,
  `type`, `website`), lu par le moteur et par `ProjectContext`. **Aucun
  contrôleur/service d'écriture identifié**, 0 ligne en base. La correspondance
  se fait sur nom/alias/hostname (jamais le chemin), avec preuves d'occurrence. ⚠️
- **Acteurs** : `ProjectStakeholder` lie des **utilisateurs de l'organisation**
  (`user_id`, `role`), ce n'est **pas** un référentiel d'acteurs métier
  (entreprise, personne citée, institution) extraits des documents. Le futur
  « acteur concerné » de l'architecture cible n'existe pas encore comme entité
  d'analyse. ⚠️

---

## 3. Écarts documentation ↔ code

| Affirmation documentaire | Réalité code/base | Gravité |
|---|---|---|
| « Qualification terminée / prochaine tâche CRAAP » | `DocumentQualification = 1`, mais `MANUAL` ; le trigger `COLLECTION` n'a jamais tourné | **Élevée** (risque de sur-promesse) |
| `T-5.5` backfill DONE | table alimentée **uniquement** par script manuel ; aucun CRUD ; `Project.keywords` n'alimente pas le moteur | **Élevée** |
| Configuration mots-clés/concurrents éditable | aucun endpoint d'écriture `ProjectKeyword`/`Competitor` ; UI d'édition absente | **Élevée** |
| « Pays configurables » | ✅ conforme (aucun écart) | — |
| `T-4.4` / `T-4.5` / `T-6.2` | la roadmap les portait `TODO` alors que le code et les tests existaient depuis le 2026-12-11 14 h ; **corrigé en `🟡 local` par cette révision** | Moyenne (écart de suivi, résolu) |
| `SourceRegistry` A–E | ✅ présent, branché côté enrichissement (`saveEvidence`, QCV) ; repli `UNKNOWN` (score 0.5) | — |
| CRAAP | **aucun** `CraapEvaluation` ni code CRAAP ; docs parlent de cible P8 | Moyenne (assumé `TODO`) |
| Taux de bruit | **code + API + UI + validation sur lot contrôlé** (`noise/`, page `ProjectNoisePage`) : `7/9`, `technical=0` (2026-12-12) ; reste un lot réel web/PDF | Faible (reste conditions réelles) |
| Playwright / SPA | absent de `package.json` et de `src` ; `puppeteer` présent dans `node_modules` mais non utilisé | Moyenne |
| Rate limiting | `ThrottlerModule` configuré **uniquement sur les routes auth** ; rien sur la collecte | Moyenne |
| Tests frontend | 0 test | Moyenne |

---

## 4. P7 (bruit) et dépendances de CRAAP

### 4.1 Ce que le code fait réellement depuis l'implémentation P7 (2026-12-11)

> Cette sous-section remplace le constat initial (« P7 non commencé »). Le code
> a été ajouté entre 13 h 52 et 14 h 06, **après** la première rédaction de cet
> audit ; il est vérifié ici par lecture et tests purs.

- **T-4.4 — `processing/content-quality.ts`** : classification pure
  `EMPTY`, `TITLE_ONLY`, `TOO_SHORT`, `BOILERPLATE`, `EXTRACTION_FAILED`, `OK`,
  avec seuils versionnés (`t4.4-v1`), motifs explicites et
  `excludedFromQualification`. `ProcessingService` persiste le document
  (jamais de suppression) en `SKIPPED` + `error_message = content_quality:<statut>`
  + `metadata.content_quality`. La distinction absence de contenu / échec
  d'extraction existe (`EMPTY` vs `EXTRACTION_FAILED`).
- **T-4.5 — `processing/near-duplicate.ts`** : normalisation, doublon exact de
  contenu, titre exact, Jaccard de shingles (taille 3, seuil 0,8), combinaison
  titre+contenu (0,6/0,4, seuil 0,8), version `t4.5-v1`. Résultat stocké dans
  `metadata.duplicate` (`status: SUSPECTED`, `of_processed_item_id`, `score`,
  `method`) : **suspicion, jamais suppression ni requalification**. Comparaison
  bornée aux 500 derniers `DONE` du **même projet**.
- **T-6.2 — `noise/`** : `detectAdvertisement` (marqueurs forts/faibles + appel à
  l'action, `t6.2-v1`) ; `computeNoise` (pur) agrège doublons exacts
  (`CollectionJob.logs.duplicates`), quasi-doublons, incomplets, publicités,
  hors périmètre (`EXCLUDE` ou `geo_decision=OUT_OF_SCOPE`), **et isole les
  erreurs techniques** (`PROCESSING_FAILED`, `QUALIFICATION_FAILED`) hors du
  taux de bruit. Résultat par projet, par plan et par période ; motifs comptés ;
  `methodology.version = t6.2-v1`. API `GET /projects/:projectId/noise-stats`
  (lecture seule, `orgAccess.assertProjectRead`).
- **Limites après la validation du 2026-12-12** : la chaîne est prouvée sur un
  lot contrôlé local (RSS + HTML) ; les 25 documents existants n'ont toujours
  pas de métadonnées P7 (pas de rétro-remplissage) ; le lot réel web/PDF, la
  performance au-delà de 500 `DONE` et la validation navigateur restent à faire.

### 4.2 Ce qui reste pour dire P7 « validé en conditions réelles »

| Élément P7 | État | Preuve |
|---|---|---|
| Détection doublons exacts | ✅ | `(project_id, hash)`, compté dans `CollectionJob.logs` ; lot contrôlé : 1 |
| Détection quasi-doublons | ✅ validé lot contrôlé | `near-duplicate.ts` ; `SUSPECTED` 0,844 `CONTENT_SHINGLE` (§14) |
| Détection contenus vides/incomplets | ✅ validé lot contrôlé | `content-quality.ts` ; 2 `SKIPPED` (`TITLE_ONLY`, `EXTRACTION_FAILED`) |
| Détection publicités | ✅ validé lot contrôlé | `advertisement.ts` ; `advertisement=true`, document conservé |
| Détection hors périmètre comptée | ✅ | `computeNoise` lit la qualification courante ; 2 `out_of_scope` |
| Taux de bruit par lot et par période | ✅ API + UI | `noise.calculator.ts` / `noise.controller.ts` ; page `ProjectNoisePage` |
| Motifs de rejet conservés et consultables | ✅ | `reasons[]` + `metadata` + `noise.reasons` |
| Aucune suppression ; rejets réexaminables | ✅ | append-only + `SKIPPED` conservé |
| Mesure avant/après filtrage (baseline) | ❌ | pas de comparaison de lots |
| Validation sur lot contrôlé (RSS+HTML local) | ✅ | 18/18 contrôles, `docs/RAPPORT_VALIDATION_PIPELINE_ET_FINALISATION_P7.md` |
| Validation sur lot réel (web/PDF, volume) | ❌ | PDF non converti, connecteur WEB non exercé |
| Interface de consultation du bruit | ✅ | `ProjectNoisePage.tsx` (Freebuff), build OK, non exercée en navigateur |

### 4.3 Registre de sources A–E (déjà là, ne pas refaire)

- `GRADE_SCORES` : A 0.90, B 0.75, C 0.60, D 0.40, E 0.20, `UNKNOWN` 0.50.
- `resolveForUrl` : override projet → registre global → `UNKNOWN` explicite,
  sans exception.
- Branché dans `ai-enrichment.service.ts` (fiabilité portée par `Evidence`/QCV).
- En base locale : 4 entrées (A=2, C=2).

⇒ **Le volet « fiabilité de la source » de CRAAP est prêt.** Il ne faut pas le
reconstruire ; il faut l'exposer dans l'UI CRAAP et empêcher qu'il soit confondu
avec l'évaluation de contenu.

### 4.4 Périmètre exact proposé pour T-5.8 (à ne pas démarrer maintenant)

1. Modèle `CraapEvaluation` : une ligne par `(processed_item_id, analysis_version)`,
   cinq sous-scores (`currency`, `relevance`, `accuracy`, `authority`, `purpose`),
   justification par critère, modèle utilisé, `created_at`.
2. **Authority / Purpose source** lus depuis `SourceRegistry` (jamais demandés au
   LLM) ; `UNKNOWN` affiché comme tel, jamais converti en note implicite.
3. **Accuracy** adossée aux citations déjà vérifiées (`Evidence` + offsets) ;
   aucune corroboration inventée.
4. **Currency** calculée sur `published_at` vs date d'analyse (règle déterministe).
5. **Relevance** distincte de la pertinence stratégique de la qualification :
   ne pas réutiliser `relevance_score` du moteur de qualification.
6. **Pas de score unique** : cinq axes + un statut de complétude.
7. API + UI séparant explicitement « qualité de la source » et « qualité du
   contenu ».

**Prérequis réels** : P7 **validé sur un lot** (pas seulement écrit) et une
configuration de qualification alimentée (sinon on évalue la qualité de contenus
qui n'auraient jamais dû entrer).

---

## 5. Collecte et Playwright

### 5.1 Matrice de couverture

| Type de source | Support | Détail | Limite |
|---|---|---|---|
| RSS / Atom | ✅ `rss.service.ts` | `rss-parser`, timeout 15 s, User-Agent explicite ; récupère l'article si le contenu < 200 car. | dépend du flux ; pas de pagination de flux |
| HTML statique | ✅ `web.service.ts` | `axios` + `cheerio` | pas de JS exécuté |
| PDF par URL | 🟡 `pdf-scraper.service.ts` | découvre et **télécharge** les liens PDF (plafond **20**) ; le texte n'est **pas extrait** dans ce chemin (`content = null`) | l'extraction `pdf-parse` n'existe que pour l'**upload** ; un PDF collecté par plan reste sans contenu texte |
| API JSON | 🟡 `collection.manager.fetchApiSource` | branche générique | pas de contrat par source (`T-1.4` `PARTIAL`) |
| SPA / JS | ❌ | **Playwright absent** | `T-1.5` `TODO` |
| Lazy loading / scroll infini | ❌ | — | `T-1.6` `TODO` |
| DOM virtualisé | ❌ | — | aucune stratégie |
| Shadow DOM / iframes | ❌ | — | aucune stratégie |
| Détection de changement de structure | ❌ | — | `T-1.7` `TODO` |

### 5.2 Limites opérationnelles

- **Pas de `robots.txt`** : aucune occurrence hors liste de mots de passe.
- **Pas de rate limiting par hôte** : `ThrottlerModule` ne protège que les routes
  d'authentification ; la collecte n'est pas throttlée.
- **Pas de backoff/retry** : `CollectionJob` porte des statuts, pas de politique
  de reprise (`T-1.8` `PARTIAL`).
- **Pas de budget global** temps/mémoire/concurrence : collecte séquentielle par
  plan, plafonds locaux seulement (20 PDF).
- **Déduplication exacte** à la collecte (`(project_id, hash)`) ; **quasi-doublons** détectés après traitement (`near-duplicate.ts`, suspicion stockée) — **exercés sur lot contrôlé** le 2026-12-12 (`SUSPECTED` 0,844), avec UI.
- **Traçabilité partielle** : `logs` par source (`collected/duplicates/failed`),
  mais les erreurs d'articles web sont avalées silencieusement (pas de motif
  structuré).
- **Scheduler** : `EVERY_HOUR`, **collecte seulement** ; le traitement,
  l'enrichissement et la qualification restent déclenchés manuellement par
  endpoints. L'orchestrateur `T-7.1` est `TODO`.

### 5.3 Playwright : recommandation technique

- **Ne pas l'installer dans cette étape.** `T-1.5`/`T-1.6` sont `TODO` et
  nécessitent un prototype comparatif (coût CPU/RAM, temps par page, taux
  d'extraction, blocage anti-bot).
- Si le besoin SPA est confirmé : Chromium headless dans un **service séparé**
  (conteneur dédié, pool de contextes, budget temps par page, cache), jamais dans
  le processus API principal.
- Prévoir dès le prototype : `robots.txt`, délai par domaine, limite de
  profondeur, capture des échecs, et **un flag par source** (`STATIC` vs `SPA`).

---

## 6. n8n et Hexabot — étude, sans intégration

> Aucune installation, aucun conteneur, aucune dépendance ajoutée. Les chiffres
> de version/licence doivent être revérifiés au moment d'une décision.

### 6.1 n8n

| Critère | Évaluation |
|---|---|
| Rôle | orchestrateur visuel de workflows (déclencheurs cron/webhook, nœuds HTTP, RSS, e-mail, Slack…) |
| Avantages | planification et notifications sans code ; reprise/erreurs visibles ; écosystème de nœuds ; self-hostable |
| Limites | ne remplace **ni** le Collection Engine (extraction, dédup, normalisation) **ni** le scheduler NestJS ; duplication de la logique métier si on y déplace des règles ; surface d'exploitation supplémentaire (BDD, workers, mises à jour) ; licence non OSI à vérifier |
| Ressources | processus Node + base + workers ; à dimensionner et superviser séparément |
| Maintenance | mises à jour régulières, sauvegarde de la base n8n, gestion des secrets |
| Intégration recommandée | **complémentaire** : n8n appelle les endpoints VeilleAI existants (`POST /collection-plans/:id/run`, `POST /projects/:id/process`) et envoie des notifications ; il **ne lit pas** la base métier et **ne réimplémente pas** les règles |

**Verdict** : utile pour l'**orchestration et les notifications**, pas pour le
cœur métier. À étudier après `T-7.1` (orchestrateur interne), pour éviter deux
sources de vérité de planification.

### 6.2 Hexabot

| Critère | Évaluation |
|---|---|
| Rôle | plateforme open source de construction de chatbots / agents conversationnels (NLU, canaux, scénarios) |
| Avantages | interface conversationnelle clé en main, canaux multiples, gestion des intentions |
| Limites | **doublon fonctionnel** avec le copilote VeilleAI (`ai-copilot`) et le futur RAG (`T-7.4`) ; dépendance à un NLU externe ; personnalisation métier limitée sans développement ; charge d'exploitation et de maintenance |
| Ressources | service Node + base(s) + éventuel moteur NLU ; à isoler |
| Maintenance | mises à jour, modèles NLU, migration de schéma propre à l'outil |
| Intégration recommandée | **seulement si** une interface conversationnelle distincte du copilote est voulue (support, onboarding, FAQ) ; dans ce cas, Hexabot appelle une API VeilleAI en lecture, jamais la base directement |

**Verdict** : **ne pas intégrer maintenant**. Le copilote et le RAG couvrent déjà
le besoin ; Hexabot ajouterait un second système conversationnel sans valeur
métier démontrée.

### 6.3 Décision d'architecture

- n8n : **étude complémentaire** (orchestration/notifications), pas de
  remplacement.
- Hexabot : **différé**, conditionné à un besoin d'interface distincte.
- **Ne pas intégrer les deux en même temps.** Une seule dépendance
  d'orchestration à la fois, sinon la traçabilité des lots et des décisions se
  dilue.

---

## 7. Verdicts de synthèse

| Question | Réponse |
|---|---|
| La qualification est-elle « terminée » ? | **Non au sens produit.** Le moteur, l'API, l'UI et le branchement sont faits et testés ; la configuration réelle (REQUIRED/EXCLUDED, concurrents) et l'exécution sur données réelles manquent. |
| Peut-on enchaîner sur CRAAP ? | **Pas encore.** CRAAP dépend d'une configuration de qualification éditable (CRUD absent) et d'un lot réel ; le lot contrôlé est fait. |
| P7 est-il terminé ? | **Validé sur lot contrôlé local, pas en conditions réelles.** 18/18 contrôles E2E, 6 décisions `COLLECTION`, mesure `t6.2-v1` ; restent CRUD de configuration, PDF/web réel, volume. |
| Le registre A–E est-il prêt ? | **Oui** pour la fiabilité de source ; il ne faut pas le refaire. |
| La collecte couvre-t-elle le web moderne ? | **Non.** Statique + RSS + PDF ; pas de SPA/scroll/Shadow DOM/iframes, pas de `robots.txt` ni de rate limiting. |
| n8n / Hexabot ? | **Étude seulement.** n8n = complément d'orchestration ; Hexabot = doublon probable, différé. |

---

## 8. Ordre recommandé et cohérence documentaire

### 8.1 Séquence recommandée (révisée après implémentation P7)

1. **P0 — Valider la chaîne sur un lot neuf** (aucun développement produit, un
   test d'exécution) :
   - collecter puis traiter ≥ 5 documents représentatifs (pertinent, hors
     contexte, incomplet, pub, source différente) ;
   - vérifier que `DocumentQualification` est créée avec `trigger=COLLECTION`
     et `metadata.qualification` ;
   - vérifier les métadonnées `content_quality`, `duplicate`, `advertisement`,
     `paragraphs` ;
   - appeler `GET /noise-stats` et vérifier les compteurs/motifs ;
   - vérifier qu'un échec de qualification est tracé et non bloquant.
2. **Configuration de qualification éditable** (endpoints + UI pour
   `ProjectKeyword` REQUIRED/CONTEXT/EXCLUDED et `Competitor`) — sans quoi P7
   mesure un système mal configuré.
3. **UI de consultation du bruit** (consommer `noise-stats` ; lots, période,
   motifs), si l'étape 1 confirme les compteurs.
4. **T-5.8 — CRAAP** (périmètre du §4.4).
5. Ensuite seulement : Playwright (`T-1.5`/`T-1.6`) si le besoin SPA est prouvé,
   puis `T-7.1` (orchestrateur) et `T-6.4` (criticité).

> `T-4.4`, `T-4.5` et `T-6.2` ne sont **plus à écrire** : ils sont à **valider**.
> Les marquer `DONE` avant l'étape 1 serait une sur-promesse.
> L'étape 2 reste un prérequis fonctionnel, pas un « nice to have ».

### 8.2 Contradiction relevée dans la documentation

- `ETAT_AVANCEMENT_VEILLEAI.md` et `ROADMAP_GLOBALE_VEILLEAI.md` (§ constat après
  T-5.10) affirment : **« T-5.8 (CRAAP) devient la prochaine tâche locale. »**
- Mais la même roadmap (§ ordre détaillé) indique : **« T-6.2 — bruit, puis
  T-5.8 CRAAP »**, et la ligne `T-5.8` porte **« Concevoir après T-6.2 »**.
- Le plan d'amélioration ordonne explicitement **P7 avant P8**.

Il s'agit d'une **incohérence de séquencement**, pas d'un désaccord de fond :
CRAAP ne peut pas être évalué sérieusement avant que le bruit ne soit mesuré et
que la configuration de qualification soit alimentée.

### 8.3 Correction factuelle appliquée

Conformément à la consigne (« corriger factuellement, sans changer un statut sans
preuve »), seule la phrase de « prochaine tâche » est alignée sur l'ordre
P7 → P8 déjà documenté :

- `docs/ETAT_AVANCEMENT_VEILLEAI.md` : « Tâche suivante (locale) : T-5.8 » →
  « Tâche suivante (locale) : P7 (T-4.4/T-4.5 puis T-6.2), avant T-5.8 ».
- `docs/ROADMAP_GLOBALE_VEILLEAI.md` : « T-5.8 devient la prochaine tâche
  locale » → renvoi à la séquence P7 → P8.

**Aucun statut `DONE`/`TODO` n'est modifié.** Les preuves de T-5.10, T-5.7,
T-5.11 et T-5.12 restent inchangées.

---

## 9. Tests manquants (avant de considérer la chaîne fiable)

| Test | Pourquoi |
|---|---|
| ✅ Lot neuf de bout en bout : collecte → processing → qualification | fait le 2026-12-12 : **18/18**, 6 décisions `COLLECTION` (§14) |
| ✅ Qualification d'un lot avec REQUIRED/EXCLUDED | fait : `KEEP=2`, `REVIEW=3`, `EXCLUDE=1`, branches `KEEP`/`EXCLUDE` exercées |
| Amorçage `ProjectTagDefinition` + proposition/validation d'étiquette | `InformationTag = 0` : le câblage LLM → backend → analyste n'a jamais tourné |
| ✅ Échec de qualification (config invalide, document orphelin) | partiellement : `metadata.qualification` `FAILED` tracé, `qualification_failures=0` sur le lot ; cas d'échec forcé non provoqué |
| Re-qualification après changement de `qualification_config` | prouver l'invalidation par `config_hash` sur données réelles |
| Isolation HTTP avec deux projets réels | les tests actuels sont unitaires/mocks pour partie |
| Collecte : source en erreur, doublon exact, article vide | mesurer `failed`/`duplicates` et vérifier les motifs |
| Frontend : parcours qualification | 0 test frontend aujourd'hui |
| Non-régression build après ajout de la configuration éditable | à prévoir avec l'étape 5 |

---

## 10. Risques

| Risque | Impact | Mitigation |
|---|---|---|
| Déclarer la qualification « opérationnelle » sans ligne en base | promesse produit non tenue | test de bout en bout avant toute annonce |
| Config de qualification non maintenue (script manuel) | décisions fausses, bruit non mesurable | CRUD `ProjectKeyword`/`Competitor` + UI |
| CRAAP lancé avant P7 | indicateur non interprétable, faux sentiment de qualité | séquence P7 → P8 |
| Échecs de qualification silencieux | documents non qualifiés invisibles | log/motif persistant + compteur d'échecs |
| Collecte sans `robots.txt` ni rate limiting | blocage, charge excessive, risque juridique | politique par hôte avant Playwright |
| Playwright ajouté au processus API | instabilité, mémoire, blocages | service séparé + budget par page |
| n8n + scheduler NestJS en parallèle | doubles collectes, deux vérités de planification | un seul orchestre, l'autre appelle l'API |
| Hexabot + copilote + RAG | trois interfaces conversationnelles | ne pas intégrer avant besoin démontré |
| Tests frontend absents | régressions UI silencieuses | au minimum tests de rendu des écrans critiques |

---

## 11. Recommandation finale

**Prochaine tâche recommandée : valider P7 sur un lot neuf contrôlé**
(collecte → processing → qualification → `noise-stats`), puis **rendre la
configuration de qualification éditable**. Aucun développement P7 n'est
nécessaire : le code existe, il n'a jamais tourné sur des données neuves.

Justification :

- La qualification est **techniquement prête** mais **observée une seule fois**
  (`MANUAL`, `config_version=1`, sans métadonnée de pipeline) et **mal
  configurée** (0 REQUIRED/EXCLUDED, 0 concurrent, `qualification_config=NULL`).
  CRAAP mesurerait la qualité de contenus qui n'ont pas encore été filtrés.
- P7 est écrit et testé unitairement, mais les 25 documents existants n'ont
  aucune métadonnée P7 : le taux de bruit calculé aujourd'hui serait vide de
  sens (ou classerait à la volée, sans publicité ni quasi-doublon détectés à
  l'ingestion).
- Les mesures de bruit débloquent CRAAP, les alertes (`T-8.3`) et la criticité
  (`T-6.4`) ; il reste à les **prouver**, pas à les réécrire.

**Deuxième tâche recommandée** : rendre la configuration de qualification
éditable (`ProjectKeyword` REQUIRED/CONTEXT/EXCLUDED, `Competitor`), sans quoi
P7 mesurera un système dont les règles métier ne sont pas pilotables.

**T-5.8 (CRAAP)** vient ensuite, avec le périmètre du §4.4, en réutilisant le
registre A–E existant et **sans score unique**.

**À ne pas faire maintenant** : Playwright, n8n, Hexabot, RAG. Aucune de ces
briques n'est bloquante pour la valeur métier immédiate, et chacune ajoute une
dépendance d'exploitation.

---

*Fin de l'audit (révision 2). Aucun code, aucune base, aucune migration n'a été
modifié. Seuls les statuts de suivi ont été corrigés factuellement (`T-4.4`,
`T-4.5`, `T-6.2`) et la phrase de « prochaine tâche » alignée sur l'état réel.
La vérification indépendante par OpenCode de T-5.12 est déclarée conforme dans
`ETAT_AVANCEMENT_VEILLEAI.md` ; elle n'a pas été rejouée ici.*

---

## 12. Révision 2 — vérification après implémentation P7

### 12.1 Chronologie vérifiée (mtime)

| Heure (2026-12-11) | Élément |
|---|---|
| 13 h 36 | première rédaction de cet audit (P7 encore `TODO`) |
| 13 h 52–14 h 06 | ajout de `near-duplicate.ts`, `content-quality.ts`, `advertisement.ts`, `noise/` et de leurs tests |
| 14 h 20+ | présente révision : lecture, requêtes SQL en lecture seule, tests purs |

La première rédaction n'était donc **pas fausse à son heure** ; elle est
devenue obsolète en quelques dizaines de minutes. C'est précisément le type
d'écart que la consigne demandait de vérifier plutôt que de recopier.

### 12.2 Preuves d'exécution (lecture seule)

- `npx jest --runInBand` sur les **5 suites pures** (`content-quality`,
  `near-duplicate`, `advertisement`, `processing-paragraphs`,
  `noise.calculator`) : **5 suites / 53 tests PASS**.
- `npx tsc --noEmit` (backend) : **0 erreur**.
- `npx jest --listTests` : **42 suites** au total (les suites d'intégration DB
  n'ont **pas** été lancées : l'audit est en lecture seule et elles écrivent en
  base locale).
- SQL `SELECT` sur `veille-db-1` : comptages du §1.2 ; 17 migrations ;
  `DocumentQualification` = 1 (`REVIEW`, `UNKNOWN`, `MANUAL`, `config_version=1`,
  `evaluated_at = 2026-12-11 12:46:42`) ; **0/25** `ProcessedItem` avec
  `content_quality`, `duplicate`, `advertisement` ou `paragraphs` ; 0 `SKIPPED`.

### 12.3 Anomalies confirmées (non corrigées, hors périmètre lecture seule)

1. **Le déclencheur `COLLECTION` n'a jamais produit de décision réelle.** La
   seule ligne est `MANUAL`, antérieure à P7, et `metadata.qualification` est
   absent : c'est le script/endpoint manuel, pas le pipeline.
2. **Les PDF collectés par plan ne sont pas convertis en texte.**
   `pdf-scraper` télécharge le fichier (`file_path`) mais laisse `content=null` ;
   `content-quality` voit `hasFile=true` et classe `OK`, donc le document passe
   `DONE` et peut être qualifié sur un simple titre. L'extraction `pdf-parse`
   n'existe que dans `upload.service.ts`.
3. **`web.service.ts` avale les erreurs de page article** (`catch {}`) et
   `fetch()` retourne `[]` en cas d'échec global : `CollectionJob.logs` ne peut
   pas distinguer « 0 article » de « source en panne ».
4. **`WEB` sur une URL de flux RSS retourne toujours `[]`**
   (`fetchAsRss` est un stub). Seul le type `RSS` fonctionne.
5. **Aucune interface** pour `noise-stats`, les étiquettes ou les définitions ;
   l'API existe mais n'est pas exposée dans l'UI.
6. **Aucun `robots.txt`, aucun rate limiting de collecte, aucune concurrence
   bornée** ; la collecte est séquentielle avec des plafonds locaux (20 articles
   web, 20 PDF, 500 documents comparés).

### 12.4 Corrections documentaires appliquées par cette révision

- `ROADMAP_GLOBALE_VEILLEAI.md` : `T-4.4`, `T-4.5`, `T-6.2` passent de `⬜ todo`
  à `🟡 local (implémenté + tests unitaires, non validé sur lot)`.
- `ETAT_AVANCEMENT_VEILLEAI.md` : mêmes lignes + journal de révision.
- Aucun statut `DONE` n'est accordé : la preuve d'exécution sur lot manque.

### 12.5 Ce qui reste impossible à affirmer

> **Mise à jour du 2026-12-11 (soir)** : les points 3 et 5 ci-dessous ne sont
> plus exacts pour le frontend. Trois écrans ont été ajoutés sans nouvel
> endpoint : mesure du bruit, fiabilité des sources, définitions d'étiquettes.
> Voir §13. Les métadonnées P7 restent absentes des 25 documents existants et
> l'exécution sur lot reste non prouvée.

- Qu'un lot neuf produit bien les qualifications et les compteurs de bruit :
  **non testé** ici (lecture seule).
- Que `noise-stats` répond correctement sur des données réelles : seuls les
  tests purs du calculateur sont prouvés.
- Que les PDF téléchargés sont exploitables : le chemin d'extraction manque.

---

## 13. Mise à jour frontend P7/P8 (même jour, après §12)

Ajouts **frontend uniquement**, connectés aux API déjà présentes :

| Écran | API utilisée | Contenu |
|---|---|---|
| `/projects/:id/noise` | `GET /projects/:id/noise-stats` | Documents vus, taux de bruit, traités, erreurs techniques ; 5 catégories ; motifs ; par lot ; formule `t6.2-v1` ; filtres lot/période ; états vide/erreur |
| `/projects/:id/sources` | `GET /source-registry`, `GET /source-registry/:domain`, `GET/PUT /source-registry/projects/:id/override/:domain` | Notes A–E, justification, historique, `UNKNOWN` explicite, dérogation projet |
| `/projects/:id/tags` | `GET/POST/DELETE /projects/:id/tag-definitions`, `POST .../seed` | Amorçage convention, ajout valeur/alias, suppression non système |

Vérifications réellement exécutées : `npx tsc --noEmit` frontend **0**, `npm run build` (`tsc -b` + `vite build`) **OK**. Aucune requête HTTP réelle n'a été jouée (lecture seule, pas de session) : le contrat est vérifié par lecture des contrôleurs, pas par exécution.

Restent absents : toute UI pour `ProjectKeyword` REQUIRED/CONTEXT/EXCLUDED et
`Competitor` (aucun endpoint d'écriture) ; aucune page CRAAP (modèle absent).

---

## 14. Révision 3 — P7 validé sur lot contrôlé (2026-12-12)

La Phase 4 laissée bloquée par la passation Freebuff (« valider P7 sur un lot
neuf ») a été **exécutée et réussie** sur la base locale, sans source externe.

**Dispositif** : `backend/scripts/p7-e2e-controlled-batch.ts` — serveur HTTP RSS
local, projet/utilisateur/plan isolés (`p7e2e-<runId>`), collecte réelle via
`CollectionManager.runCollectionPlan`, configuration REQUIRED/CONTEXT/EXCLUDED
+ périmètre Tunisie + concurrent écrite **après** la collecte, traitement réel
via `ProcessingService.processProject`, mesure via `NoiseService.getStats`,
nettoyage complet en `finally`.

**Résultat** : **18/18 contrôles**, `exit=0`.

| Preuve | Valeur |
|---|---|
| Collecte | 8 documents persistés, 1 doublon exact compté, 0 échec source |
| Traitement | 6 `DONE`, 2 `SKIPPED`, 0 `failed` |
| Qualification `COLLECTION` | 6/6 `DONE` qualifiés ; `KEEP=2`, `REVIEW=3`, `EXCLUDE=1` |
| T-4.4 | `TITLE_ONLY` et `EXTRACTION_FAILED` → `SKIPPED` + motifs |
| T-4.5 | `SUSPECTED`, `score=0.844`, `CONTENT_SHINGLE`, aucun document supprimé |
| T-6.2 publicité | `advertisement=true`, document conservé |
| Bruit | `documents_seen=9`, `noise.total=7`, `rate=0.7778`, `technical=0` |
| Filtres | par lot = même périmètre ; période inversée et date non ISO refusées ; lot étranger refusé |

Tests : `src/noise` **3 suites / 22 tests PASS** (dont 4 nouveaux tests du
contrôleur dans `noise.controller.spec.ts`) ; backend complet **43 suites /
326 tests PASS** ; `tsc --noEmit` **0** ; `tsc -b` + `vite build` frontend
**OK**. Base locale après nettoyage : `Project=1`, fixtures `p7e2e-` = 0.

**Anomalies et arbitrages restants (détaillés dans le rapport §7)** :

1. Un document hors périmètre géographique **sans** mot-clé EXCLUDED reste
   `REVIEW` (l'auto-exclusion n'agit que sur `EXCLUDED_PRESENT`) : décision
   produit à prendre.
2. Le quasi-doublon reste `DONE`/`KEEP` : signalé dans le bruit, mais pas
   dégradé en `REVIEW` — arbitrage métier.
3. `ProjectKeyword` et `Competitor` n'ont **aucun CRUD** : la configuration a
   été écrite directement en base pour le test ; blocage produit réel.
4. PDF non converti en texte, connecteur `WEB` non exercé, UI non ouverte dans
   un navigateur, performance > 500 `DONE` non mesurée.

**Portée exacte** : P7 est validé **sur lot contrôlé local**, pas en conditions
réelles. Rapport complet :
`docs/RAPPORT_VALIDATION_PIPELINE_ET_FINALISATION_P7.md`.

## Sécurité — reprise du 2026-12-12

Session Freebuff : sessions par cookies `HttpOnly`, CSRF, super-admin durci,
rapports échappés, `uploads/` authentifié, CORS en liste blanche, SSRF bloqué.
Rapport : `docs/AUDIT_SECURITE_ET_PLAN_CORRECTION_VEILLEAI.md`.

**Prochaines étapes, dans cet ordre :**

1. **Vérifier le parcours de session dans un navigateur** (login, rechargement,
   refresh, logout, panneau admin, avatar). Rien n'a été ouvert : c'est le seul
   point vraiment bloquant avant de considérer la migration terminée.
2. **T-0.5** — tests HTTP adversariaux multi-tenant (organisation A / projet B).
3. **Hasher les refresh tokens** (T-2.4) : nécessite une migration et une
   sauvegarde vérifiée, donc une autorisation explicite.
4. **TLS** : aucun certificat valide sur `veille.falta.tn` (443 et 8080 en
   échec). Sans TLS, `COOKIE_SECURE` doit rester `false`.
5. **CSP** sur l'hébergeur du SPA.
6. **Rate limiting global** (`ThrottlerGuard` en `APP_GUARD`).
