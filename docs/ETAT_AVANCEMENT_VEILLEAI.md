# État d'avancement — VeilleAI

> **Date de cette mise à jour** : 2026-12-31 (audit initial : 2026-12-06)
>
> **Synthèse 2026-12-31** : **méthodes stratégiques** (mise à jour bayésienne,
> triangulation, MCDA/AHP, AMDEC/RPN — migration `20261231170000_strategic_methods_sprint2`),
> **CRAAP/décision/cartographie** (kappa pondéré, Brier, péremption, arbre de
> décision, pré-mortem, PESTEL/Porter/SWOT — migration `20261231180000_craap_decision_and_strategy`),
> **hiérarchie des preuves** (Amirauté A–F × 1–6 — migration `20261231160000_admiralty_evidence_hierarchy`),
> **audit MDDD** (contexte projet complet dans `guided-analysis-v2`, traçabilité
> de la collecte, bruit séparé du taux d'échec technique, diversité de domaines
> des tendances, panneau n8n frontend, alignement `Notification.isRead`),
> **tableau de bord** refactoré en widgets (`frontend/src/components/dashboard/`)
> avec onglets Pilotage/Exploration et KPI par rôle, **page Profil** corrigée
> (contraste + affichage des mots de passe), **n8n** ingestion liée au droit
> d'écriture projet, build backend OK et test `dashboard.service.spec.ts` vert.
> **Règles et méthodes scientifiques** : consolidées dans
> `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md` (section 10) et
> `METHODES_STATISTIQUES_ET_VALIDATION.md`. Les documents `LOT0`, `LOT4`,
> `LOT8`, `LOT9` sont supprimés et fusionnés dans ces références.
> Restent ouverts : corpus annoté absent (précision/rappel non mesurés),
> seuils CUSUM/Mann–Kendall non calibrés, RLS non forcée, job CI MinIO sauté.
> Commits : `92e3cd8`, `386b072`, `facbc99`, `c96d10c`.
>
> **Mise à jour précédente** : 2026-12-29 (CH-5 → CH-9, PR #30).
> **Portée de la mise à jour du 2026-12-29** : complément CH-5 → CH-9 fusionné
> en PR #30 (`main` = `dbaf4ad`), correctif DI de tests `5193e5e`, état CI réel.
> CH-0 à CH-4 inchangés par ce complément. Les sections détaillées ci-dessous
> (§1 et suivants) restent le journal historique : leurs statuts et preuves
> anciennes ne valent que pour leur date, sauf les lignes CH-5 → CH-9 mises à
> jour le 2026-12-29. En cas de contradiction, la synthèse du 2026-12-29 et le
> code/`HEAD` (`dbaf4ad`) priment.
>
> **Synthèse 2026-12-29 (CH-5 → CH-9, PR #30)** :
> **CH-5** — `QualificationExplainabilityService` +
> `GET /projects/:projectId/qualifications/:id/explain` : scores persistés
> décomposés, preuves `found_*`, traçabilité humain/automatique, ambiguïtés
> (conflit REQUIRED/EXCLUDED, quasi-doublon, config incomplète, `REVIEW`),
> éligibilité courante à l'enrichissement. Lecture seule.
> **CH-6** — `explainCriticality()` (`decision/risk-math.ts`) +
> `POST /projects/:projectId/risks/criticality-preview` +
> `criticality_explanation` dans le détail de risque. Seuils P×I existants
> conservés ; importance/nouveauté/urgence restent `TODO` (T-6.3).
> **CH-7** — `PipelineOrchestrationService` +
> `POST /collection-plans/:planId/orchestrate` : traitement puis IA
> **uniquement si `runAiEnrichment: true`**, verrou synchrone par plan,
> idempotence, repli `FAILED_RETRYABLE`, `human_review_required`. Pas de
> `PipelineRun` persistant ni de file (T-7.2/T-7.3 restent `TODO`).
> **CH-8** — `DiffusionExplanationService` +
> `GET /alertes/project/:projectId/:id/explanation` et
> `GET /alertes/project/:projectId/methodological-evaluation` (descriptif,
> limites explicites). **CH-9** — `GET /health/live`, `GET /health/ready`,
> migration `20261229130000_ch9_rls_defense_in_depth` (RLS permissive par
> défaut), `docs/EXPLOITATION_CH9.md`. Correctif `5193e5e` : mocks
> `ExternalIngestionService`/`ConnectedAccountsService` dans 3 specs HTTP de
> collecte ; l'erreur DI pré-existante (PR #29) est résolue et le run `main`
> post-merge (`52543051738`) est vert. Job CI d'intégration MinIO/ClamAV
> **sauté** tant que `MINIO_CI_IMAGE` n'est pas définie (choix humain requis).
> Tests du complément : 18 suites ciblées nouvelles PASS, suites voisines
> 69/69, build + `prisma validate/generate` OK.
> **Portée** : état réel constaté par audit du code, du schéma, des migrations, des
> tests et de la base de production (lecture seule).
> **Règle** : ce tableau est la **seule source de vérité** sur les statuts.
> `ROADMAP_GLOBALE_VEILLEAI.md` décrit le plan ; ce document décrit où on en est.
> **Mise à jour obligatoire** : avant/pendant/après chaque mission (voir §7 de la roadmap).
>
> **Synthèse 2026-12-27 (HEAD `6ea94a2`, aligné sur `origin/main`)** :
> **(1) Correctifs d'analyse** — signaux faibles : scoring de recoupement fondé
> sur les corroborations indépendantes confirmées (`4576ffc`), tendance
> persistante seulement si persistance mesurée des deux côtés de la fenêtre
> (`d6e8b0e`) ; tendances/anomalies : variation `null` quand la période
> précédente n'a aucune mention (plus de pourcentage artificiel), taux
> d'anomalie de volume sur jours calendaires harmonisés, sentiment comparé sur
> fenêtres 14 j / 14 j, Dashboard : émergents affichés sans pourcentage
> artificiel (`8bdb567`). **(2) Lot 3 frontend (collecte) clos** : le
> configurateur de règles versionnées, la simulation, la comparaison
> avant/après, les versions et l'historique étaient déjà câblés (`c5037f4`,
> ancêtre de `origin/main`) ; le seul défaut réel était le bouton de relance
> d'un job échoué, qui relançait tout le plan. Corrigé en `6ea94a2` :
> `POST /collection-jobs/:jobId/retry` relance uniquement les sources `FAILED`
> du job d'origine (repli : plan complet si aucune source `FAILED`
> identifiable), historique préservé via `retry_of_job_id` dans les logs.
> Validation Lot 3 : suite collection-engine 91 tests PASS ; TypeScript
> backend/frontend et builds backend/frontend OK. **(3) Rôles/permissions
> vérifiés en lecture seule** : enum Prisma `OrgRole` =
> `PROPRIETAIRE`/`MANAGER`/`EQUIPE_VEILLE`/`LECTEUR` ; `MANAGER` écrit dans les
> projets comme `EQUIPE_VEILLE`, avec des droits CRAAP de validation
> supplémentaires, mais aucun droit d'administration de l'organisation
> (réservé au `PROPRIETAIRE` actif) ; le propriétaire peut inviter/ajouter/
> promouvoir un Manager, les codes d'adhésion ne donnent que `EQUIPE_VEILLE`
> ou `LECTEUR` ; `LECTEUR` est en lecture seule. Tests
> `org-access-roles.spec.ts` : 6 PASS. **Limite** : vérification par lecture de
> code et tests unitaires, pas de validation production ni de parcours
> navigateur de bout en bout.
>
> **Validation 2026-12-15 (Lot 3 — qualité, nettoyage et traçabilité)** :
> normalisation UTC des dates de publication (`null` si absente/invalide, valeur
> brute et statut dans `metadata.published_date`, aucun fallback de date courante
> dans le pipeline `RawItem`) ; filtre de collecte aligné sur la normalisation
> partagée (casse/accents, limites de mots, alias, modes) et groupes
> `ProjectKeyword` (`REQUIRED`/`CONTEXT`/`EXCLUDED`) ; nettoyage versionné
> (`lot3-v1`) avec compteurs avant/après dans `metadata.transformation` ;
> détection de langue déterministe `fr`/`en`/`ar`/`und` avec confiance et version
> dans `metadata.language_detection`. Preuves : `tsc` backend 0, `nest build` OK,
> `tsc` frontend 0 ; **10 suites / 77 tests** ciblés PASS ; **8 suites /
> 54 tests** non-régression PASS ; **3 suites / 16 tests** intégration DB/MinIO
> réels PASS ; **2 suites / 8 tests** pipeline PDF (réseau de collecte simulé)
> PASS. **Aucune migration, aucune dépendance, aucun changement KEEP/REVIEW/EXCLUDE,
> aucun commit/push.** Rapports : `docs/AUDIT_QUALITE_NETTOYAGE_LOT3.md`,
> `docs/VALIDATION_LOT3_QUALITE_NETTOYAGE.md`. Production non testée.
>
> **Validation 2026-12-15 (Lot 2 — stockage et extraction documentaire)** :
> suppression d'un upload qualifié refusée avant toute écriture (`409`, message
> métier clair, `ProcessedItem`/`DocumentQualification`/fichier conservés, FK
> `onDelete: Restrict` intacte) ; réponses API assainies (`file_name`, sans
> `file_path`, clé/bucket ni `metadata.pdf.filePath` ; route locale authentifiée
> sans chemin interne) ; `serveFile` en correspondance exacte de référence ;
> filtre MIME PDF-only retiré (contrôle extension/signature dans le service) ;
> audit en lecture seule des références `minio://` et locales
> (`StorageReferenceAuditService`, route `GET /uploads/projects/:id/storage-audit`,
> script `backend/scripts/audit-storage-references.ts`, rapport sans chemins ni
> secrets) ; distinction `storage_unavailable` / `file_missing`. Preuves :
> `tsc` 0, `nest build` OK ; **7 suites / 77 tests** unitaires/intégration locale ;
> **2 suites / 18 tests** MinIO réel + DB réelle ; **1 suite / 4 tests** pipeline
> PDF collecte+upload (réseau de collecte simulé, MinIO/DB réels) ; rapport local
> lecture seule : 25 `RawItem`, 0 référence, 0 anomalie. **Aucune migration,
> aucune dépendance, aucun commit/push.** Rapports :
> `docs/AUDIT_STOCKAGE_EXTRACTION_LOT2.md`,
> `docs/VALIDATION_LOT2_STOCKAGE_EXTRACTION.md`. Production non testée.
>
> **Validation 2026-12-15 (Lot 1.1 — concurrence multi-instance)** : verrou
> mémoire supprimé, remplacé par un verrou consultatif PostgreSQL
> (`pg_advisory_xact_lock`) dans une transaction courte pour la création de
> job, réservation atomique des documents (`ProcessedItem RUNNING` pour les
> nouveaux, `UPDATE` conditionnel avec incrément de `attempts` pour les
> `FAILED`), heartbeat `logs.heartbeat_at` avant/après chaque élément,
> expiration fondée sur la dernière activité et ciblée projet/plan,
> finalisations conditionnelles (`status = RUNNING` / `processing_status =
> RUNNING`), `DONE` non écrasable, réconciliation des jobs et réservations
> abandonnés. Preuves : **8 scénarios multi-instance** sur PostgreSQL local
> avec deux clients Prisma et deux `ProcessingService` distincts ; `tsc` 0 ;
> `nest build` OK ; **8 suites / 57 tests ciblés PASS** + **2 suites / 9 tests
> PDF/qualification PASS**. **Aucune migration, aucun commit/push.** Rapports :
> `docs/VALIDATION_LOT1_1_CONCURRENCE.md`,
> `docs/VALIDATION_LOT1_CYCLE_AUTOMATIQUE.md`.

> **Validation 2026-12-15 (Lot 1 — cycle automatique)** : verrou par projet et
> contrôle des `ProcessingJob RUNNING` récents (libération des jobs abandonnés),
> reprise des `ProcessedItem FAILED` avec compteur plafonné
> (`PROCESSING_MAX_RETRY_ATTEMPTS=3`, état dans `metadata.processing_retry`),
> aucun `ProcessingJob` vide, état réel `DONE`/`PARTIAL`/`FAILED`
> (`logs.outcome` + `error`, enum inchangé), rattrapage limité aux plans actifs
> non terminés et aux documents de moins de 30 jours
> (`PROCESSING_CATCHUP_MAX_AGE_DAYS`), `getStats` séparant `pending`, `done`,
> `skipped` et `failed`. Tests : **5 suites unitaires / 37 tests**,
> **1 suite paragraphes / 10 tests**, **3 suites d'intégration base locale /
> 17 tests** (dont concurrence, reprise après échec réel simulé, lot partiel,
> filtrage des plans) ; `tsc` 0 ; `nest build` OK. **Aucune migration, aucun
> commit/push.** Rapport : `docs/VALIDATION_LOT1_CYCLE_AUTOMATIQUE.md`.

> **Validation 2026-12-15 (Collection Engine, processing, qualification)** :
> le travail OpenCode (commit `64123cd`) est vérifié et complété. Deux défauts
> bloquants du cron de rattrapage sont corrigés : filtre Prisma invalide
> (`{ not: null }` sur colonne non nulle) qui faisait échouer le cron à chaque
> tick, et `distinct` + `take` qui limitait les lignes au lieu des plans.
> Preuves en base locale réelle : `ProcessingJob`, `ProcessedItem` et
> `DocumentQualification` **KEEP**, **REVIEW** et **EXCLUDE** créés par
> `processByPlan` et par le cron. Audit sémantique : 7 cas exécutés ; synonymes
> et reformulations restent en `REVIEW`, un faux positif lexical « acquisition
> de compétences » devient `KEEP` ; aucun LLM n'est branché sur la décision.
> Rejeu complet : `tsc` backend 0, `tsc -b` frontend 0, `nest build` OK,
> **71 suites / 582 tests / 0 échec / 0 ignoré** (MinIO et base locaux actifs).
> Verdict **B** (local validé avec réseau simulé ; réserves : verrou de
> concurrence, âge des documents repris, job vide sur relance, sémantique).
> **Aucun commit, aucun push, aucune migration.** Rapports :
> `VALIDATION_FINALE_COLLECTION_ENGINE.md`,
> `VALIDATION_PROCESSING_QUALIFICATION.md`.
>
> **Révision 2026-12-12 (arbitrages métier + moteur v3)** : les deux règles
> en suspens sont **tranchées** (ADR-020). **(1)** Hors-périmètre seul ⇒
> **`REVIEW`**, jamais `EXCLUDE` automatique. **(2)** Quasi-doublon
> `SUSPECTED` (T-4.5) ⇒ **plafond `REVIEW`** : un `KEEP` devient `REVIEW`
> avec le motif `NEAR_DUPLICATE_SUSPECTED`, un `EXCLUDE` est préservé, aucune
> suppression. Le statut est lu dans `ProcessedItem.metadata.duplicate`,
> persisté dans `matches.meta.near_duplicate`, et un changement de statut rend
> la décision obsolète pour `onlyStale`. `ENGINE_VERSION` = **3** (hash de
> configuration différent ⇒ décisions existantes à recalculer). Preuves :
> `13-business-arbitrations.spec.ts` (5 tests) +
> `14-near-duplicate.integration.spec.ts` (1 test DB) ; `src/qualification`
> **20 suites / 150 tests** ; backend complet **48 suites / 362 tests PASS** ;
> `tsc` 0. Aucune migration, aucun commit/push.
>
> **Révision 2026-12-12 (CRUD de configuration de qualification — `T-5.13`)** :
> le CRUD `ProjectKeyword` / `Competitor` est **`DONE` (local)**. 9 routes
> scopées projet (`GET qualification-config`, `GET/POST/PATCH/DELETE
> keywords`, `GET/POST/PATCH/DELETE competitors`) protégées par
> `OrgAccessService` (le rôle `LECTEUR` lit mais ne peut pas écrire, `403`).
> Normalisation **serveur** (`normalizeForMatch`), unicité
> `(project_id, normalized_phrase, group, language)` et
> `(project_id, normalized_name)` (`409`), ressource hors projet (`404`),
> corps vide (`400`) ; **chaque écriture incrémente
> `Project.qualification_config_version` dans la transaction** et aucune
> re-qualification n'est implicite. `DELETE` supprime la ligne (les snapshots
> `DocumentQualification` conservent phrase/normalisé) ; `PATCH
> is_active=false` désactive. UI `/projects/:id/qualification-config`
> (résumé version/hash/compteurs, tableaux par groupe, éditeur, activation,
> relance de qualification). Preuves : **3 suites T-5.13 / 30 tests** (16
> unitaires, 13 HTTP réels, 1 E2E `REVIEW → EXCLUDE` avec nouvelle décision
> append-only et idempotence) ; backend complet **46 suites / 356 tests
> PASS** ; `tsc` 0 ; frontend `tsc -b` + `vite build` OK. Aucune migration,
> aucune dépendance nouvelle, aucun commit/push.
>
> **Révision 2026-12-12 (P7 validé sur lot contrôlé)** : `T-4.4`, `T-4.5` et
> `T-6.2` sont **validés de bout en bout** sur un lot contrôlé local (serveur
> RSS local, projet isolé) : collecte 8 documents + 1 doublon exact, 6 `DONE` /
> 2 `SKIPPED` motivés, 6 décisions `COLLECTION` (`KEEP=2`, `REVIEW=3`,
> `EXCLUDE=1`), quasi-doublon `SUSPECTED` 0,844, `noise.total=7/9`,
> `technical=0`, **18/18 contrôles**. Tests : `src/noise` 22/22, backend
> **43 suites / 326 tests**, `tsc` 0, build frontend OK. Restent : CRUD de
> configuration, lot réel web/PDF. Preuves :
> `docs/RAPPORT_VALIDATION_PIPELINE_ET_FINALISATION_P7.md` et
> `docs/AUDIT_PROCHAINES_ETAPES_VEILLEAI.md` §14.
>
> **Révision 2026-12-11 (audit lecture seule)** : **P7 est écrit localement mais
> non validé** — `T-4.4` (`processing/content-quality.ts`), `T-4.5`
> (`near-duplicate.ts`) et `T-6.2` (`noise/` + `GET /noise-stats`) ont du code et
> des tests (53 tests purs PASS, `tsc` 0), mais **aucun** des 25 documents en base
> ne porte de métadonnée P7 et la seule qualification est `MANUAL`
> (`config_version=1`, sans `metadata.qualification`) : le pipeline `COLLECTION`
> n'a jamais été observé en réel. Statuts corrigés en `🟡 LOCAL` sans accorder
> `DONE`. Détail et preuves : `docs/AUDIT_PROCHAINES_ETAPES_VEILLEAI.md` (§12).
>
> **Dernier changement (2026-12-11)** : **`T-5.10` — migration APPLIQUÉE en
> local + câblage métier — `DONE` (local)** — sur autorisation explicite, la
> migration `20261210120000_t5_10_information_tags_and_evidence_offsets` a été
> appliquée **uniquement** à la base locale/dev `veille-db-1`
> (`127.0.0.1:5434`), après précontrôle read-only et sauvegarde `pg_dump`
> restaurée dans une base jetable (comptages identiques). Post-application
> vérifiée : 2 tables (`InformationTag`, `ProjectTagDefinition`), 3 enums,
> 4 colonnes nullables sur `Evidence`, 12 index, 4 FK et 8 CHECK ; preuves
> existantes intactes (`Evidence` 4, `EnrichedItem` 25, `Project` 1, nouvelles
> tables vides). **Câblage métier** : `TaggingService` (définitions par projet,
> amorçage idempotent des valeurs de la convention, résolution valeur/alias,
> propositions validées, validation analyste, offsets) + `TaggingController`
> (routes scopées projet) ; `ai-enrichment.service.ts` persiste désormais
> `paragraph_index`/`char_start`/`char_end`/`page_number` de chaque citation
> vérifiée. Preuves : **37 suites / 276 tests backend PASS** dont **12 tests
> d'intégration réels** (isolation, FK composites, CHECK, offsets, preuves
> historiques NULL) ; `tsc` backend/frontend 0 ; `nest build` + `vite build`
> OK. **Aucun commit/push, aucune production touchée.**
>
> **Changement précédent (2026-12-10, migration préparée)** : **`T-5.10` — migration additive
> préparée, NON appliquée** — le schéma Prisma propose désormais l'étiquetage
> multi-dimensions de la convention §3.4 : enum `TagDimension` (8 dimensions),
> `TagSource`, `TagTargetType`, modèles `ProjectTagDefinition` et
> `InformationTag`, plus quatre colonnes d'offsets nullables sur `Evidence`
> (`paragraph_index`, `char_start`, `char_end`, `page_number`). L'isolation
> multi-projets est garantie **en base** par des FK composites :
> `InformationTag(project_id, evidence_id) → Evidence(project_id, id)` et
> `InformationTag(project_id, definition_id, dimension) →
> ProjectTagDefinition(project_id, id, dimension)` ; `Evidence` reçoit
> `@@unique([project_id, id])`. Unicité `(evidence_id, dimension, tag_value,
> target_id)`, définitions uniques par `(project_id, dimension,
> normalized_value)`, index `(project_id, dimension)` et `(project_id,
> tag_value)`. Des CHECK non exprimables par Prisma verrouillent la confiance
> `[0,1]`, la cohérence `ATTACHMENT` (cible obligatoire), l'interdiction pour le
> LLM de produire `VALIDE` ou de valider, la cohérence des offsets et
> `page_number >= 1`. Le dossier
> `prisma/migrations/20261210120000_t5_10_information_tags_and_evidence_offsets/`
> contient le SQL généré **hors ligne** par `prisma migrate diff
> --from-schema-datamodel … --to-schema-datamodel … --script`, augmenté des
> CHECK. **Aucune migration appliquée, aucune base modifiée** (ni `migrate dev`,
> ni `migrate deploy`, ni `reset`), production inchangée. Règles validées par un
> module pur `qualification/tagging/tag-rules.ts` (résolution projet +
> dimension, alias, statuts de revue, offsets). Preuves : **47 nouveaux tests**
> (`tag-rules` + `tag-schema`), **36 suites / 264 tests backend PASS**, `tsc`
> backend/frontend 0 erreur, `nest build` et `vite build` OK. T-5.10 reste
> **`PARTIEL`** : le code métier n'écrit pas encore les étiquettes ni les
> offsets (interdit tant que la migration n'est pas autorisée puis appliquée).
> Aucun commit/push.
>
> **Changement précédent (2026-12-10)** : **`T-5.10` — volet paragraphes
> `DONE` (local) ; étiquetage en attente d'autorisation** — le nettoyage HTML
> préserve désormais les frontières de blocs (`<p>`, `<br>`, titres, listes) au
> lieu d'aplatir tout le document en une seule ligne. Chaque `ProcessedItem`
> `DONE` reçoit un **index de paragraphes** (`metadata.paragraphs`) avec offsets
> absolus (`charStart`/`charEnd`), version de segmentation et hash du texte
> source ; `content_clean.slice(charStart, charEnd)` restitue exactement le
> paragraphe. Les documents déjà traités restent exploitables : si l'index
> manque ou est périmé (longueur/hash), il est recalculé à la volée, sans
> réécriture ni backfill. Une citation n'est rattachée à un paragraphe
> qu'après vérification **mot pour mot** (`findQuoteRange`, même règle que
> `findExactQuote`) ; une citation inventée ou reformulée renvoie
> `verified=false` et aucun offset. API : `GET /processed-items/:id/paragraphs`
> et `GET /processed-items/:id/paragraphs/locate?quote=…`, protégées par
> `OrgAccessService` (lecture du projet). Au moment de l'enrichissement, chaque
> citation vérifiée est enrichie de son paragraphe dans
> `EnrichedItem.raw_response.factual.citations[].paragraph` (aucune migration).
> Preuves : **30 nouveaux tests** (20 `paragraph-index` + 10
> `processing-paragraphs`), **34 suites / 217 tests backend PASS**, suite
> d'intégration T-5.11 rejouée (5/5), `tsc` backend/frontend 0 erreur,
> `nest build` et `vite build` OK. **Schéma Prisma et migrations inchangés.**
> Reste du périmètre P9 : l'**étiquetage multi-dimensions** (`InformationTag`,
> `ProjectTagDefinition`, colonnes d'offsets sur `Evidence`) exige une migration
> additive **non autorisée à ce stade** ; il est spécifié mais non implémenté.
> Aucun commit/push, production inchangée.
>
> **Changement antérieur (2026-12-10)** : **`T-5.12` — vérification indépendante
> effectuée : CONFORME** — contrôle du code réel, des tests et de la doc. Le
> référentiel « hors périmètre » est bien lu par projet dans
> `Project.qualification_config.geo_reference_terms` puis transmis au matcher ;
> aucun pays n'est codé en dur ailleurs (seul le **défaut générique** de
> `geo-reference.ts` subsiste, sans logique Tunisie). `ProjectPerimeter` reste la
> seule source des périmètres suivis ; le référentiel ne sert qu'à distinguer
> `OUT_OF_SCOPE` de `UNKNOWN`, jamais au score direct. Isolation confirmée par un
> nouveau test `06-geography` (h) : deux projets avec des référentiels différents
> rendent des décisions différentes sur le **même** document. Preuves :
> `src/qualification` **12 suites / 54 tests PASS** (dont 06 et 09 rejoués :
> **13/13**) ; schéma Prisma et migrations **inchangés**. Limites documentées :
> pas d'écran d'édition du référentiel, défaut historique `'cote d ivoire'`
> (espace au lieu d'apostrophe) conservé, dédoublonnage snapshot sans folding
> d'accents (le hash, lui, canonicalise). Aucun commit/push.
>
> **Changement précédent (2026-12-10)** : **`T-5.9` `DONE` (local) — couverture
> finalisée** — ajout des tests manquants de l'étage 2 et du flux de bout en
> bout : 13 tests `strategic-analysis` (recommandation sans fait vérifié,
> conclusion sans `factId`, `evidence_sufficient` incohérent, identifiants hors
> contexte, plages, JSON invalide) et 6 tests d'intégration
> `ai-enrichment.two-stage` (Prompt 1 → citations vérifiées → Prompt 2 →
> persistance, non-persistance sur sortie invalide, citation inventée exclue,
> `hypothesis_id` hors projet rejeté, isolation de deux projets). Chemins sans
> fait vérifié : **aucun appel à l'étage 2**, sortie déterministe
> `evidence_sufficient=false`, `relevance_score=0`, `confidence_score=null`.
> Preuves : **186/186 tests backend, 32 suites** (dont 48 tests T-5.9 sur 5
> suites) ; `npx tsc --noEmit` backend + frontend 0 erreur ; `nest build` et
> `vite build` OK. Schéma Prisma inchangé, aucune migration, aucun commit/push.
>
> **Changement précédent (2026-12-09)** : **`T-5.12` `DONE` (local)** — le
> référentiel géographique « hors périmètre » n'est plus codé en dur : il est lu
> dans `Project.qualification_config.geo_reference_terms` (JSON existant,
> **aucune migration**), normalisé et intégré au snapshot + `config_hash`.
> Défaut générique si absent ou vide ; `ENGINE_VERSION` et
> `CONFIG_SCHEMA_VERSION` passent à 2. Tests : `06-geography` (e, f, g) et
> `09-config-hash-normalize` (e). **178/178 tests backend, 31 suites** ; `tsc`
> 0 erreur ; `nest build` OK. Aucun commit/push, production inchangée.
>
> **Changement précédent (2026-12-09)** : **`T-5.11` `DONE` (local)** — la
> qualification est branchée dans le pipeline réel. `ProcessingService.processOneItem`
> appelle `QualificationService.qualifyDocument(projectId, processedItemId, 'COLLECTION')`
> **après** la persistance d'un `ProcessedItem` `DONE`, dans un try/catch isolé
> (un échec de qualification ne perd pas le document, ne crée aucune décision
> artificielle et n'interrompt pas le lot). Trigger `COLLECTION` distinct de
> `MANUAL`/`RECONFIGURATION` ; idempotence conservée (aucun doublon sur relance).
> Preuves : **134/134 tests backend, 27 suites** (dont 6 unitaires + 5 intégration
> T-5.11 et 1 test de câblage Nest), `tsc` backend/frontend 0 erreur, `nest build`
> et `vite build` OK, 28 tests T-5.6 et 22 tests T-5.7 intacts. **Aucune migration.**
> Production inchangée, aucun commit/push.
>
> **Changement précédent (2026-12-09)** : **`T-5.7` `DONE` (local)** — API et UI de
> qualification livrées sans migration : `GET /projects/:id/qualifications` (+
> `summary`, détail + historique), `GET /projects/:id/processed-items/:pid/qualification`,
> `POST …/qualify`, `POST /projects/:id/qualifications/run`, écran
> `/projects/:id/qualifications`. Preuves : `tsc` backend/frontend 0 erreur,
> `nest build` et `vite build` OK, **122/122 tests backend** (dont 22 nouveaux
> T-5.7), 28 tests de qualification d'origine intacts. Production inchangée,
> aucun commit/push.
>
> **Changement précédent (2026-12-08)** : **`T-0.10` `DONE`** — **décision humaine :
> scénario A validé sous conditions** (les 5 migrations en une fenêtre contrôlée).
> ADR-011 est **`ACCEPTÉE`** ; l'**exécution reste `NO-GO`** jusqu'aux prérequis
> (sauvegarde restaurable, image alignée, fenêtre, répétition à blanc).
> **`T-0.6` `PARTIAL`** — **chaîne de sauvegarde/restauration prouvée en local**
> le 2026-12-08 : dump `-Fc` chiffré GPG AES-256, SHA-256, déchiffrement
> identique, restauration en base jetable validée (459 lignes, 0 écart), base
> supprimée après contrôle, test négatif (base conservée sur échec). Rapport :
> `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md`. Restent le **dump
> de production** et la **copie hors machine** (autorisations requises).
> Rappel : `T-0.7`/`T-0.7d` `DONE` (`6f23315` + `28acd21`, CI verte), journal
> `JOURNAL_T0_7_CHECKPOINT_GIT_2026-12-07.md`, synthèse
> `RAPPORT_CHECKPOINT_T0_7_C1_C8_2026-12-07.md`.

---

## 0. Légende

| Statut | Signification |
|---|---|
| ✅ `DONE` | Critère d'acceptation vérifié, preuve disponible |
| 🟡 `PARTIAL` | Une partie fonctionne, le reste manque ou n'est pas prouvé |
| 🔵 `IN PROGRESS` | Travail commencé, non terminé |
| ⬜ `TODO` | Prévu, non commencé |
| ⛔ `BLOCKED` | Attend une autorisation, une ressource ou une décision humaine |

**Règles** : un code qui existe n'est pas `DONE`. Un test local vert ne vaut pas
validation production. Une fonctionnalité décrite dans un document n'est `DONE` que
si le code et la preuve concordent.

---

## 1. Preuves transverses

| Contrôle | Commande | Résultat (2026-12-10) |
|---|---|---|
| Compilation TypeScript | `npx tsc --noEmit` | **0 erreur** (backend + frontend, rejoué le 2026-12-10) |
| Build backend | `npm run build` | **OK** (rejoué le 2026-12-10) |
| Build frontend | `npm run build` | **OK** (rejoué le 2026-12-10) |
| Tests backend | `npx jest --runInBand` | **46 suites / 356 tests — 100 %** (rejoué le 2026-12-12 ; dont 30 tests T-5.13, 22 tests `src/noise`, 48 tests T-5.9, 28 tests T-5.6, 22 tests T-5.7) |
| CI GitHub (code) | run `47828869447` | ✅ **succès** — Backend 1 m 38 s, Frontend 1 m 14 s |
| CI GitHub (docs) | run `47831012449` | ✅ **succès** — Backend 35 s, Frontend 23 s |
| Worktree | `git status --porcelain -uall` | **24 fichiers suivis modifiés** (15 backend : T-5.9, T-5.11, T-5.7 et T-5.12 ; 6 docs de suivi ; 3 frontend T-5.7) + **31 chemins non suivis** (22 code/tests : T-5.9, T-5.7, T-5.11 et T-5.12 ; 1 page frontend ; 4 docs dont la passation T-5.12 ; 4 scripts `scripts/backup/`), **aucun commit/push** (2026-12-10) |
| Documentation | `git ls-files docs` | **35 fichiers suivis** + **9 docs non suivis** (`ANALYSE_T0_10…`, `AUDIT_PERIMETRES_DYNAMIQUES…`, `CLOTURE_SECURITE_LOCALE…`, `FICHE_DEMARRAGE_T5_7…`, `PASSATION_AGENT_IA…`, `PLAN_SAUVEGARDE_RESTAURATION_T0_6…`, `PROMPT_REPRISE_KILO_CODE_FREEBUFF…`, `PROPOSITION_PERIMETRES_ACTEUR_MARCHE…`, `RAPPORT_TEST_T0_6…`) |
| Clôture sécurité locale | preuves T-0.6 + `CLOTURE_SECURITE_LOCALE_REPRISE_FONCTIONNELLE_2026-12-08.md` | **`DONE_LOCAL`** : chaîne dump → chiffrement → vérification → restauration prouvée ; **opérations de production toujours ouvertes** (dump prod, restauration de ce dump, copie hors site, passphrase séparée) |
| `HEAD` local | `git log -1` | **`6318888`** — documentation poussée ; `origin/main` = `6318888` (divergence 0 / 0) ; T-5.7 reste **non commité** (autorisation requise) |
| Sauvegarde du code | archives chiffrées hors dépôt | v1 `c34fcce9…` · v2 `34d27093…` · **v3 `c22ae442…`** |
| Code déployé en production | `/srv/veille` | `408b6dc` — **antérieur** au HEAD local |
| Schéma | `backend/prisma/schema.prisma` | 1 013 lignes, `RawItem @@unique([project_id, hash])` |
| Migrations locales | `backend/prisma/migrations` | **17** dossiers (17 appliqués en local ; dont `20261210120000_t5_10_information_tags_and_evidence_offsets`) |
| Migrations production | `_prisma_migrations` | **11** appliquées, **5** en attente |

---

## 2. Tableau de suivi

### CH-0 — Stabilisation, isolation multi-tenant, sauvegardes

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-0.1 | Déduplication `RawItem` par projet (code + schéma + migration locale) | ✅ `DONE` (local) | `schema.prisma` (`@@unique([project_id, hash])`) ; `migration 20261206150000…` ; `collection.manager.ts`, `upload.service.ts`, `etl.service.ts` ; 24 tests dédup | — | Inclure dans la fenêtre prod (T-0.3) |
| T-0.2 | Précontrôles production (lecture seule) | ✅ `DONE` | `PRECONTROLES_PRODUCTION_DEDUP.md` ; 0 doublon, 0 hash invalide, 0 incohérence, checksums 11/11 | — | — |
| T-0.3 | Fenêtre de maintenance production | ⛔ `BLOCKED` | Verdict NO-GO dans `PRECONTROLES_PRODUCTION_DEDUP.md` §11–12 | T-0.6, T-0.10, autorisation | Attendre décision humaine |
| T-0.4 | Recollecte des ≈ 6 463 documents perdus | ⬜ `TODO` | Estimation §8 du rapport de précontrôles ; 24 sources partagées, 10 projets | T-0.3 | Planifier après migration |
| T-0.5 | Tests HTTP adversariaux multi-tenant (JWT/guards/IDOR) | ⬜ `TODO` | `AUDIT_GENERICITE…` §10.2 ; contrôle de service présent, pas de preuve HTTP | T-0.1 | Écrire une suite e2e |
| T-0.6 | Sauvegardes automatiques + restauration testée | 🟡 `PARTIAL` — chaîne **prouvée en local** le 2026-12-08 | `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md` ; dump chiffré **192 148 → 104 891 octets**, SHA-256 OK, déchiffrement identique ; restauration jetable **459 lignes / 61 lignes de rapport identiques**, doublons 0, base supprimée après validation ; test négatif : base conservée sur échec ; `veille_db` inchangée | Autorisation (dump prod + copie hors machine) | Dump prod + restauration de ce dump + copie offsite |
| T-0.7 | Checkpoint git : code commité et poussé | ✅ `DONE` | 8 commits C1–C8 sur `origin/main` → `6f23315` (124 fichiers, 0 doublon) ; `tsc` 0, Jest 21/100, build OK ; CI `47828869447` verte ; archives v1/v2/v3 ; IP prod masquée ; documentation publiée en `28acd21` (CI `47831012449`) | — | — |
| T-0.8 | Dettes de sécurité résiduelles | ⬜ `TODO` | Voir §2.1 | — | Traiter par lots (voir §2.1) |
| T-0.9 | Persistance des uploads en production | ⛔ `BLOCKED` | `veille-api-1` sans volume ; 2 `file_path` déjà absents | Autorisation | Monter un volume + sauvegarder |
| T-0.10 | Arbitrage des 5 migrations en attente | ✅ `DONE` (local, doc) | **Décision humaine du 2026-12-08 : scénario A validé sous conditions** ; analyse `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md` ; atomicité **par fichier** vérifiée (Prisma 6.19.3 / PG 15.18) ; matrice de reprise M1→M5 ; ADR-011 `ACCEPTÉE` | — | Exécution = **NO-GO** jusqu'aux prérequis P1–P9 ; suite : T-0.6 |

#### 2.1 Détail T-0.8 — dettes de sécurité constatées

| Réf. | Dette | Fichier / preuve | Gravité |
|---|---|---|---|
| P2-1 | `createProject` rattache à la 1ʳᵉ organisation trouvée | `projects.service.ts:57` | P2 |
| P2-2 | Projets archivés listés owner-only | `projects.service.ts:358` | P2 |
| P2-5 | `UserActivityLog` non tenant-scopé | `schema.prisma` (`UserActivityLog`) | P2 |
| P2-6 | `CollectionPlan*` sans `project_id` | `schema.prisma` | P2 |
| P2-7 | `SourceRegistry` global modifiable | `source-registry.controller.ts` (`PUT /`) | P1 |
| P3-1 | Pas d'unicité `MembreOrganisation(organisation_id, user_id)` | `schema.prisma` | P3 |
| P3-2 | `organisation_id` non indexé partout | `schema.prisma` | P3 |
| P3-3 | Legacy camelCase `Source`/`RawData`/`WatchResult` | `schema.prisma` | P3 |
| P3-4 | Pas de RLS PostgreSQL | — | P3 |
| **NEW-1** | `/uploads/*` servi **sans authentification** | `main.ts` (`useStaticAssets`) | **P1** |
| **NEW-2** | Refresh tokens stockés **en clair** | `auth.service.ts:606-612` | **P1** |
| **NEW-3** | Upload PDF sans limite de taille ni filtre MIME | `upload.controller.ts:22` | **P1** |

---

### CH-1 — Collecte intelligente

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-1.1 | RSS | ✅ `DONE` | `connectors/rss.service.ts` ; `collection.manager.ts:180` | — | — |
| T-1.2 | WEB statique | ✅ `DONE` | `connectors/web.service.ts` ; `cheerio` | — | — |
| T-1.3 | PDF par URL | ✅ `DONE` | `connectors/pdf-scraper.service.ts` ; branche `PDF` | — | — |
| T-1.4 | API JSON | 🟡 `PARTIAL` | branche `API` générique dans `collection.manager.ts:194` | — | Définir un contrat par source |
| T-1.5 | Playwright / SPA | ⬜ `TODO` | Absent de `backend/package.json` | T-1.1–1.4 | Prototype comparatif |
| T-1.6 | Pagination / lazy load / scroll | ⬜ `TODO` | — | T-1.5 | Inclure dans le prototype |
| T-1.7 | Détection de changement de structure | ⬜ `TODO` | — | T-1.5 | — |
| T-1.8 | Rate limiting / backoff / reprise | 🟡 `PARTIAL` | `CollectionJob` + statuts ; pas de backoff | — | Politique de reprise |
| T-1.9 | Filtrage mots-clés par projet | 🟡 `PARTIAL` | `keyword.filter.ts` (OR pur) ; `ProjectKeyword` non utilisé en collecte | T-5.5 | Basculer sur les groupes REQUIRED/CONTEXT |
| T-1.10 | Registre de sources dans la collecte | 🟡 `PARTIAL` | `SourceRegistry` existe, utilisé surtout en analyse | T-5.2 | Brancher le grade dans la collecte |
| T-1.11 | Sessions/cookies de sites | ⬜ `TODO` | — | T-1.5 | Étude de légalité |

---

### CH-2 — Authentification et sessions

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-2.1 | Secret JWT sans repli | ✅ `DONE` | `auth/jwt-secret.ts`, `jwt-secret.spec.ts` ; 21 modules | — | — |
| T-2.2 | Jetons hors `localStorage` | ⬜ `TODO` | `frontend/src/services/api.ts:29,43-51` | T-2.3 | Décider (ADR-008) |
| T-2.3 | Cookies `HttpOnly`/`Secure`/`SameSite` | ⬜ `TODO` | Auth par `Bearer` uniquement | T-2.2 | Concevoir puis tester |
| T-2.4 | Rotation / révocation / hash des refresh tokens | 🟡 `PARTIAL` | rotation OK (`auth.service.ts:517-537`) ; stockage **en clair** | — | Hasher le jeton en base |
| T-2.5 | CSRF / Origin / Referer | ⬜ `TODO` | Sans objet tant que `Bearer` ; requis avec cookies | T-2.3 | Inclure dans la conception |
| T-2.6 | Tests HTTP de sessions | ⬜ `TODO` | — | T-2.3 | e2e auth |
| T-2.7 | Multi-appareils | 🟡 `PARTIAL` | plusieurs `RefreshToken` par utilisateur | — | UI de révocation |

**Constat** : `localStorage` est vulnérable à toute XSS ; le déploiement actuel est
same-origin via nginx (`/api` → `api:3000`), donc pas de CORS ouvert constaté.

---

### CH-3 — Gestion documentaire et stockage

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-3.1 | Upload PDF + extraction + dédup projet | ✅ `DONE` | `upload.service.ts` ; `pdf-parse` ; `P2002` typé ; 404 inter-tenant | T-0.1 | — |
| T-3.2 | Persistance (volume/objet) | 🟡 `PARTIAL` | local : `./uploads/pdfs` ; prod : **aucun volume** | T-0.9 | Stratégie (ADR-009) |
| T-3.3 | Validation MIME / taille / malware | ⬜ `TODO` | `FileInterceptor('file')` sans `limits` ni `fileFilter` | — | Ajouter 10 Mo + `application/pdf` |
| T-3.4 | Étude disque vs MinIO vs S3 | ⬜ `TODO` | — | T-3.2 | Matrice de décision (archi cible §6) |
| T-3.5 | Accès fichiers authentifié | ✅ `DONE` (local, Lot 2) | route protégée JWT + contrôle projet ; plus de statique public ; `serveFile` exact ; URL locale sans chemin interne | — | Valider en production |
| T-3.6 | Rétention / suppression / orphelins | 🟡 `PARTIAL` (Lot 2) | suppression refusée si `DocumentQualification` (`409`) ; audit lecture seule des références ; pas de purge automatique | — | Politique de rétention |
| T-3.7 | OCR / bureautique | ⬜ `TODO` | Aucune dépendance OCR (`tesseract`) | T-3.1 | Étude |
| T-3.8 | Cycle documentaire complet | 🟡 `PARTIAL` | upload → extraction → `ProcessedItem` → enrichissement | T-3.2 | Unifier avec la collecte |

**Preuve production** : 2 `RawItem` `UPLOAD`, 2 `file_path` en base, **0 fichier**
sur disque dans le conteneur.

---

### CH-4 — Prétraitement et qualité

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-4.1 | Nettoyage HTML | ✅ `DONE` | `processing.service.ts` (`cheerio`) | — | — |
| T-4.2 | Détection de langue | 🟡 `PARTIAL` | `detectLanguage` heuristique ; `language = 'und'` par défaut | — | Étude `franc`/`cld` |
| T-4.3 | Normalisation dates/métadonnées | 🟡 `PARTIAL` | champs stockés, pas de normalisation systématique | — | Règles par source |
| T-4.4 | Documents vides/incomplets | ✅ `DONE` (local, validé lot contrôlé) | `processing/content-quality.ts` (`EMPTY`/`TITLE_ONLY`/`TOO_SHORT`/`BOILERPLATE`/`EXTRACTION_FAILED`, `t4.4-v1`) ; lot E2E : 2 `SKIPPED` (`TITLE_ONLY` + `EXTRACTION_FAILED`) avec `error_message` et `metadata.content_quality` | T-4.1 | Lot réel web/PDF |
| T-4.5 | Quasi-doublons | ✅ `DONE` (local, validé lot contrôlé) | `processing/near-duplicate.ts` (exact, Jaccard shingles/titres, `t4.5-v1`) ; lot E2E : `SUSPECTED` 0,844 `CONTENT_SHINGLE`, aucune suppression | T-0.1 | Arbitrer quasi-doublon → `REVIEW` ? |
| T-4.6 | Traçabilité des transformations | 🟡 `PARTIAL` | `metadata`, `processing_status`, `error_message` | — | Journal de transformations |
| T-4.7 | Conservation de l'original | 🟡 `PARTIAL` | `content_raw` conservé ; fichier non garanti | T-3.2 | Stockage objet |

---

### CH-5 — Qualification et analyse de l'information

| ID | Tâche | Alias | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|---|
| T-5.1 | `Evidence` + QCV + versions | P1 | ✅ `DONE` | `evidence/`, `EnrichedItemVersion`, 4 preuves réelles (local) | — | — |
| T-5.2 | `SourceRegistry` A–E + overrides | P2 | ✅ `DONE` | `source-registry/`, `SourceRegistryHistory`, `ProjectSourceOverride` | T-5.1 | — |
| T-5.3 | Cohérence QCV (E1/E2/E6) | P2b | ✅ `DONE` | onglet Preuves, `GET /projects/:id/evidence` + `/summary`, tests `qcv-status` | T-5.1, T-5.2 | — |
| T-5.4 | Schéma de qualification | P3.1 | ✅ `DONE` (local) | migration `20261204170000_p3_qualification_schema` ; `P3_1_AUDIT_POST_MIGRATION…` | — | Inclure dans T-0.3 |
| T-5.5 | Backfill `ProjectKeyword` | P3.2 | ✅ `DONE` (local) | `P3_2_BACKFILL…` : 6 créés, idempotent | T-5.4 | — |
| T-5.6 | Moteur de qualification | P3.3 | ✅ `DONE` (local) | `qualification/`, 9 suites / 28 tests | T-5.4 | — |
| T-5.7 | API + UI de qualification | P3.4 | ✅ `DONE` (local) | `qualification.controller.ts` + `qualification.view.ts` + `qualification.dto.ts` ; écran `ProjectQualificationsPage` ; 22 tests (`10-api`, `11-module`, `12-http`) ; `tsc`/build 0 ; 122/122 backend | T-5.6 | Inclure dans la prochaine publication (aucune migration) |
| T-5.8 | CRAAP | P8 | ⬜ `TODO` | Aucun modèle `CraapEvaluation` | T-5.2 | Concevoir après T-6.2 |
| T-5.9 | Deux prompts + `ProjectContext` | P4 | ✅ `DONE` (local) | `project-context.service.ts` + `project-context.types.ts` (contexte par projet, une requête imbriquée, sérialisation) ; `prompt-templates/factual-extraction.prompt.ts` (étage 1) + `strategic-analysis.prompt.ts` (étage 2) ; `two-stage-schema.ts` (validateurs croisés, mapping persistable) ; `quote-verification.ts` (citation exacte) ; `ai-enrichment.service.ts` (flux 2 étages, contexte par job, `hypothesis_id` vérifié, aucun appel étage 2 sans fait vérifié) ; 48 tests T-5.9 sur 5 suites (`project-context`, `factual-extraction`, `strategic-analysis`, `two-stage-flow`, `ai-enrichment.two-stage`) ; 186/186 backend | T-5.7 | Inclure dans la prochaine publication (aucune migration) |
| T-5.10 | Extraction par paragraphe + étiquetage | P9 | ✅ `DONE` (local) | **Fait** : `common/quote-range.ts` (citation exacte + offsets) + `common/paragraph-index.ts` (segmentation, hash, lecture défensive, recalcul pour documents existants, `locateQuoteInParagraphs`) ; `processing.service.ts` (nettoyage HTML par blocs, index `metadata.paragraphs`, `getParagraphs`, `locateQuote`) ; `processing.controller.ts` (2 routes scoping projet) ; `ai-enrichment.service.ts` (paragraphe des citations vérifiées dans `raw_response` + offsets `Evidence` persistés) ; **migration `20261210120000_t5_10_information_tags_and_evidence_offsets` APPLIQUÉE en local** (précontrôle read-only + sauvegarde restaurée-vérifiée) : `TagDimension`/`TagSource`/`TagTargetType`, `ProjectTagDefinition`, `InformationTag` (FK composites projet), offsets `Evidence`, CHECK métier ; **câblage** `tagging/tagging.service.ts` + `tagging/tagging.controller.ts` (définitions par projet, amorçage convention, valeur/alias, validation analyste, offsets) ; **37 suites / 276 tests** dont 12 tests d'intégration réels (isolation, FK composites, CHECK, offsets) ; `tsc`/builds 0 | T-5.9 | T-5.8 |
| T-5.11 | Branchement réel dans le pipeline | P1-4 | ✅ `DONE` (local) | `ProcessingService` injecte `QualificationService` ; `qualifyDocument(projectId, id, 'COLLECTION')` après persistance `DONE`, try/catch isolé ; `processing.module.ts` importe `QualificationModule` ; 6 unitaires + 5 intégration + 1 câblage Nest ; 134/134 backend | T-5.7 | Inclure dans la prochaine publication (aucune migration) |
| T-5.12 | Pays configurables | P1-5 | ✅ `DONE` (local), vérifié | `geo-reference.ts` (défaut générique + parsing/normalisation) ; `qualification-config.ts` lit `geo_reference_terms` (projet) et l'inclut snapshot/hash ; `geo-matcher.ts` paramétré ; `ENGINE_VERSION`/`CONFIG_SCHEMA_VERSION` = 2 ; tests `06` (e,f,g,h) + `09` (e) ; `src/qualification` 12 suites/54 tests PASS ; passation `PASSATION_T-5.12_OPENCODE.md` (vérification **CONFORME** le 2026-12-10) | T-5.4 | T-5.10 |
| T-5.13 | CRUD de configuration (`ProjectKeyword`, `Competitor`) + UI | P3.5 | ✅ `DONE` (local) | `qualification/configuration/` : `project-configuration.service.ts` + `project-configuration.controller.ts` (9 routes scopées), DTO explicites (aucune dépendance nouvelle), normalisation serveur, unicité `(project_id, normalized_phrase, group, language)` / `(project_id, normalized_name)` → `409`, hors projet → `404`, corps vide → `400` ; version `qualification_config_version` incrémentée dans la transaction, sans re-qualification implicite ; UI `ProjectQualificationConfigPage` + liens fiche/revue ; **30 tests** (16 unitaires, 13 HTTP réels, 1 E2E `REVIEW → EXCLUDE`) ; `tsc` 0 ; `tsc -b` + `vite build` OK ; **46 suites / 356 tests PASS** | T-5.4, T-5.7 | Arbitrages métier puis validation navigateur |
| T-5.14 | Explicabilité des décisions de qualification | — | ✅ `DONE` (PR #30) | `qualification/qualification-explainability.service.ts` + `GET /projects/:projectId/qualifications/:id/explain` (lecture seule) : décomposition des scores persistés, preuves `found_*`, raisons, traçabilité revues humaines vs automatique, ambiguïtés (conflit REQUIRED/EXCLUDED, quasi-doublon, config incomplète, `REVIEW`), éligibilité courante à l'enrichissement ; suite `ch5-explainability.spec.ts` (3 tests) | T-5.7, T-5.11 | UI d'affichage de l'explication |

**Preuve du branchement** : `grep -rn "QualificationService" backend/src` retourne
désormais, outre le module et les tests, `processing/processing.service.ts` (champ
injecté dans le constructeur + appel `qualifyDocument`). `ProcessingModule` importe
`QualificationModule` (aucune dépendance circulaire). `DocumentQualification` est
écrit par `qualification.service.ts` à l'issue de chaque collecte/traitement réel,
puis lu par l'API T-5.7.

---

### CH-6 — Scoring, bruit, criticité

| ID | Tâche | Alias | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|---|
| T-6.1 | Audit des scores existants | — | 🟡 `PARTIAL` | `enrichment-schema.ts` (relevance/confidence/sentiment) ; docs formules | — | Formaliser les seuils |
| T-6.2 | Taux de bruit | P7 | ✅ `DONE` (local, validé lot contrôlé) | `noise/` (`computeNoise` pur + `GET /projects/:id/noise-stats` + 4 tests contrôleur), `advertisement.ts`, motifs et erreurs techniques séparées ; lot E2E : `noise.total=7/9`, `rate=0.7778`, `technical=0` ; UI `ProjectNoisePage` (Freebuff) | T-5.7 | Lot réel + validation navigateur |
| T-6.3 | Importance / nouveauté / urgence | — | ⬜ `TODO` | — | T-6.2 | — |
| T-6.4 | Criticité `P × I` (5×5) | — | ⬜ `TODO` | — | T-6.3 | — |
| T-6.5 | Opportunité / menace / signaux | — | 🟡 `PARTIAL` | `weak-signal.service.ts`, `trend-detection.service.ts` | — | Sourcer les signaux |
| T-6.6 | Risques + recommandations + alertes expliquées | P12 | 🟡 `PARTIAL` | matrice P×I + `decision/` ; explication de criticité ajoutée en PR #30 (voir T-6.8) ; alertes expliquées en CH-8 | T-6.4, T-8.5 | Recommandations liées systématiques |
| T-6.8 | Explication du calcul de criticité P×I | — | ✅ `DONE` (PR #30) | `explainCriticality()` dans `decision/risk-math.ts` (facteurs contributifs normalisés, formule `P × I = n/25`, distance au niveau supérieur) ; `POST /projects/:projectId/risks/criticality-preview` ; champ `criticality_explanation` dans `GET risks/:riskId` ; suite `ch6-criticality-explanation.spec.ts` (4 tests). Seuils existants inchangés | T-6.4 | — |
| T-6.7 | Formules/seuils documentés | — | 🟡 `PARTIAL` | `FORMULAIRES_SCIENTIFIQUES…`, `ARCHITECTURE_FONCTIONNELLE…` | — | Aligner avec l'implémenté |

---

### CH-7 — Orchestration et intelligence augmentée

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-7.1 | Orchestrateur de pipeline (à la demande) | 🟡 `PARTIAL` | `scheduler/pipeline-orchestration.service.ts` + `POST /collection-plans/:planId/orchestrate` (PR #30) : traitement puis IA **uniquement si `runAiEnrichment: true`** explicite ; verrou synchrone par plan, idempotence (`SKIPPED` si job IA RUNNING), repli `FAILED_RETRYABLE`, journal structuré, `human_review_required`. Le cron reste limité à la collecte ; aucun déclenchement IA automatique | T-5.11 | `PipelineRun` persistant + reprise par étape (T-7.2) |
| T-7.2 | Journal + reprise par étape | ⬜ `TODO` | `CollectionJob`/`ProcessingJob`/`AiEnrichmentJob` séparés | T-7.1 | — |
| T-7.3 | Files asynchrones | ⬜ `TODO` | Aucun `redis`/`bull`/`bullmq` | T-7.1 | Décision ADR-010 |
| T-7.4 | RAG / recherche documentaire | ⬜ `TODO` | — | T-5.10 | — |
| T-7.5 | Croisement/syndication/`StrategicSignal` | ⬜ `TODO` | — | T-5.10 | — |
| T-7.6 | Tendances / anomalies | 🟡 `PARTIAL` | `trend-detection.service.ts`, `anomaly-detection.service.ts` | — | Tester la qualité |
| T-7.7 | Coûts LLM / quotas / traçabilité | 🟡 `PARTIAL` | `EnrichmentAttempt`, `llm-provider.service.ts` ; pas de budget | — | Compteurs par projet |

---

### CH-8 — Diffusion et aide à la décision

| ID | Tâche | Alias | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|---|
| T-8.1 | Insights (moteurs existants) | — | 🟡 `PARTIAL` | `insight-engine/`, `ProjectInsightDashboardPage.tsx` | — | — |
| T-8.2 | Refonte insights sourcés | P6 | ⬜ `TODO` | — | T-7.5 | — |
| T-8.3 | Alertes | — | 🟡 `PARTIAL` | `alertes.service.ts` (seuils fixes, `contains`), email critique | T-6.2 | Seuils par projet |
| T-8.4 | Rapports | — | 🟡 `PARTIAL` | `reports.service.ts` HTML ; `GET /reports/project/:id/html` et `/download` | — | PDF + planification |
| T-8.5 | Questions de veille sourcées | P11 | ⬜ `TODO` | — | T-7.5 | — |
| T-8.6 | Citations / preuves UI | P2b | ✅ `DONE` | onglet Preuves, `ProjectDetailPage.tsx` | — | — |
| T-8.7 | Évaluation méthodologique (descriptive) | P13 | 🟡 `PARTIAL` | `alertes/diffusion-explanation.service.ts` (PR #30) : `GET /alertes/project/:projectId/methodological-evaluation` — couverture qualifiés/traités, alertes par statut, preuves référencées vérifiées, revues humaines observées ; **aucune précision/recall affirmée** sans vérité terrain | T-5.7 | Corpus annoté pour précision/rappel réels |
| T-8.8 | Tableau de bord stratégique | — | 🟡 `PARTIAL` | `DashboardPage.tsx`, `analyse`, `graph` (reactflow) | — | — |

---

### CH-9 — Architecture et industrialisation

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-9.1 | RLS PostgreSQL (défense en profondeur) | 🟡 `PARTIAL` | migration additive `20261229130000_ch9_rls_defense_in_depth` (PR #30) : rôle `veille_app` + RLS **permissive par défaut** tant que `app.current_project_id` n'est pas alimenté ; activation stricte documentée dans `docs/EXPLOITATION_CH9.md` — ne pas `FORCE` avant le branchement Prisma | T-0.5 | Middleware transactionnel Prisma + `FORCE` après tests |
| T-9.2 | CI/CD | 🟡 `PARTIAL` | `.github/workflows/ci.yml` : backend (prisma validate/generate, build, tests `--runInBand`) + frontend (typecheck/build) verts sur `main` post-PR #30 (run `52543051738`) ; job Intégration réelle MinIO/ClamAV **sauté** tant que `MINIO_CI_IMAGE` non définie ; pas de CD/déploiement | T-0.7 | Ajouter lint + déploiement contrôlé |
| T-9.3 | Observabilité | 🟡 `PARTIAL` | logs Nest + transitions d'orchestration CH-7 structurées (`orchestration.*`) ; pas de métriques/traces | — | Métriques/traces |
| T-9.4 | Sauvegarde / reprise | 🟡 `PARTIAL` | chaîne locale prouvée (T-0.6) ; procédures conservées et documentées en CH-9 (`scripts/backup/`, `docs/EXPLOITATION_CH9.md`) ; **dump de production toujours en attente d'autorisation** | T-0.6 | Dump prod + copie hors machine (autorisation distincte) |
| T-9.5 | Performance / coûts | ⬜ `TODO` | 99 MB, 88 MB de texte ; pas de mesure LLM | — | Instrumenter |
| T-9.6 | Suppression du legacy | ⬜ `TODO` | `Source`, `RawData`, `WatchResult`, `etl/` coexistent | T-4.7 | Plan de migration |
| T-9.7 | Décision Redis/BullMQ | ⬜ `TODO` | — | T-7.1 | ADR-010 |

---

## 3. Réalité production vs local (au 2026-12-06)

| Élément | Local (worktree) | Production |
|---|---|---|
| Code dédup | présent, testé | **absent** (image `408b6dc`, ancien `catch`) |
| Migration dédup | appliquée en local | **non appliquée** |
| Migrations P3 (4) | appliquées en local | **non appliquées** |
| Index `RawItem_hash_key` | supprimé | **présent** |
| Index composite | présent | **absent** |
| `DocumentQualification` | 0 ligne (moteur non branché) | table absente |
| Uploads | fonctionnels en local | **2 fichiers perdus**, pas de volume |
| Sauvegarde | dumps locaux vérifiés | **aucune sauvegarde exploitable** |
| Tests | 100/100 | image non testée par la CI |

---

## 4. Ce qui est réellement opérationnel (production)

| Domaine | Opérationnel | Preuve |
|---|---|---|
| Authentification | login, refresh, reset, invitation | 35 utilisateurs |
| Organisations | 5 orgs, rôles, invitations | base prod |
| Projets | 87 projets, objectifs/axes/hypothèses/plans | base prod |
| Collecte | RSS/WEB/PDF/API, 68 plans, scheduler horaire | 15 821 `RawItem`, jobs `DONE` |
| Traitement | `ProcessedItem` (590) | base prod |
| Enrichissement | `EnrichedItem` (469) | base prod |
| Analyse | QCV, preuves, insights, tendances, signaux | code + pages |
| Diffusion | alertes email, rapports HTML, dashboard, graphe | code + pages |

## 5. Ce qui n'est **pas** opérationnel

- Déduplication multi-projets en production (perte silencieuse active).
- Qualification `KEEP/REVIEW/EXCLUDE` (moteur prêt, non branché).
- CRAAP, bruit, criticité `P×I`, recommandations.
- Playwright / SPA.
- Persistance fiable des documents.
- Orchestration automatique de bout en bout.
- Tests HTTP adversariaux multi-tenant.
- Sauvegardes automatiques et CI/CD.

---

## 6. Correspondance des alias historiques

| Alias | Signification | Tâche canonique |
|---|---|---|
| `P0-8` / `0.5` | déduplication `RawItem` | T-0.1 |
| `P1` (scientifique) | Evidence + QCV | T-5.1 |
| `P2` (scientifique) | SourceRegistry | T-5.2 |
| `P2b` | cohérence QCV | T-5.3 |
| `P3.1` | schéma qualification | T-5.4 |
| `P3.2` | backfill mots-clés | T-5.5 |
| `P3.3` | moteur de qualification | T-5.6 |
| `P3.4` | API + UI qualification | T-5.7 |
| `P3.5` | CRUD de configuration (mots-clés, concurrents) | T-5.13 |
| `P1-4` | branchement pipeline | T-5.11 |
| `P1-5` | pays configurables | T-5.12 |
| `P4` | deux prompts + `ProjectContext` | T-5.9 |
| `P6` | refonte des insights | T-8.2 |
| `P7` | bruit | T-6.2 |
| `P8` | CRAAP | T-5.8 |
| `P9` | extraction/étiquetage | T-5.10 |
| `P10` | croisement/syndication | T-7.5 |
| `P11` | questions sourcées | T-8.5 |
| `P12` | risques/recommandations | T-6.6 |
| `P13` | évaluation méthodologique | T-8.7 |
| `Phase 0…7` (roadmap scientifique) | découpage alternatif | **ne plus utiliser** ; voir CH-0…CH-9 |
| `P0`…`P3` (audit sécurité) | priorité | colonne « Prio » de la roadmap |

---

## 7. Journal des mises à jour

| Date | Mission | Tâches passées | Preuve |
|---|---|---|---|
| 2026-12-04 | P3.1 schéma | T-5.4 `DONE` (local) | `P3_1_AUDIT_POST_MIGRATION…` |
| 2026-12-04 | P3.2 backfill | T-5.5 `DONE` (local) | `P3_2_BACKFILL…` |
| 2026-12-04 | P3.3 moteur | T-5.6 `DONE` (local) | `P3_3_IMPLEMENTATION_RESULT…` |
| 2026-12-06 | Déduplication multi-tenant | T-0.1 `DONE` (local) | `IMPLEMENTATION_DEDUPLICATION_MULTI_TENANT.md` |
| 2026-12-06 | Précontrôles production | T-0.2 `DONE` | `PRECONTROLES_PRODUCTION_DEDUP.md` |
| 2026-12-06 | Audit global + roadmap maître | Documentation | Ce document + 4 documents liés |
| 2026-12-07 | Push documentation seule (`4680ca4`, `f15b48d`) | T-0.7 `PARTIAL` (docs) | 33 fichiers `docs/` sur `origin/main` ; code restant non commité |
| 2026-12-07 | **Audit T-0.7 read-only** | T-0.7 `PARTIAL` | 124 fichiers réels (70 `M` + 54 non suivis / 22 entrées, et non 92) ; `tsc` 0, `jest` 21/100, build OK, 16/16 migrations locales ; plan C1–C8 124/124 ; `JOURNAL_T0_7_CHECKPOINT_GIT_2026-12-07.md` |
| 2026-12-07 | **Sauvegarde chiffrée du code** | T-0.7 `PARTIAL` | `worktree-2026-12-07.tar.gz.gpg` (AES-256, 3,3 Mo, SHA-256 `c34fcce9…`) ; déchiffrement + `rsync` de contrôle sans écart ; 124/124 fichiers présents |
| 2026-12-07 | **Assainissement avant publication** | T-0.7 `PARTIAL` | IP prod du VPS masquée en `<IP_VPS_PROD>` dans `MODIFICATIONS_VEILLEAI.md` ; aucun secret/clé/IP dans les 124 fichiers ; `backend/README.md` (suivi, non modifié) à corriger plus tard |
| 2026-12-07 | **Réconciliation + archives v2/v3** | T-0.7 `PARTIAL` | 124 code + 3 docs = **127 chemins** (0 doublon, 0 non classé) ; archives AES-256 v1 `c34fcce9…`, v2 `34d27093…`, **v3 finale** ; déchiffrement + `rsync` sans écart, 127/127 présents ; ancienne archive conservée |
| 2026-12-07 | **Staging C1–C8** | T-0.7 `PARTIAL` | 124 fichiers stagés par lot (2+13+6+28+24+32+14+5), delta contrôlé après chaque `git add` ; 0 doc, 0 `.env` ; `git diff --cached --stat` = 124 files, +9 149 / −451 |
| 2026-12-07 | **8 commits C1–C8** | T-0.7 `PARTIAL` | `5fa8644` → `6f23315` ; 124 fichiers uniques, 0 doublon ; contenu de chaque commit vérifié par `git show --name-only` ; aucun doc |
| 2026-12-07 | **Validation technique du tip** | T-0.7 `PARTIAL` | `tsc` backend/frontend 0 ; Jest 21/100 ; `nest build` OK ; `vite build` OK ; `prisma validate` OK ; 16/16 migrations locales, checksums identiques |
| 2026-12-07 | **Push C1–C8 + CI verte** | T-0.7 `DONE` | `git push origin main` `f15b48d..6f23315` ; `HEAD = origin/main`, divergence 0/0 ; CI `47828869447` verte (Backend + Frontend) ; prod `408b6dc` inchangée |
| 2026-12-07 | **Publication documentaire (`28acd21`)** | T-0.7d `DONE` | Commit `28acd21` = 4 `.md` (+478/−32, 0 code, 0 secret) puis push `6f23315..28acd21` (fast-forward) ; CI `47831012449` verte (Backend 35 s, Frontend 23 s) ; `HEAD = origin/main`, divergence 0/0 ; worktree propre ; 35 docs suivis |
| 2026-12-08 | **Vérification transactionnelle des migrations** | T-0.10 `PARTIAL` | 5 `migration.sql` sans `BEGIN`/`COMMIT` ; Prisma n'ajoute pas de transaction (`CREATE INDEX CONCURRENTLY` accepté) ; atomicité **par fichier** confirmée sur bases jetables (échec → fichier annulé, `applied_steps_count = 0`) ; migrations antérieures conservées ; reprise `P3009` → `resolve --rolled-back` → `deploy` validée ; aucune transaction globale des 5 |
| 2026-12-08 | **Analyse et arbitrage T-0.10** | T-0.10 `PARTIAL` | `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md` (document local, **non commité**) : matrice de reprise M1→M5, verrous, rollback réévalué, scénarios A/B/C, prérequis P1–P9 ; recommandation **A sous conditions** ; ADR-011 `OUVERTE` ; **décision humaine en attente** ; exécution prod **NO-GO** |
| 2026-12-08 | **Décision humaine T-0.10 : scénario A** | T-0.10 `DONE` | Le décideur **valide officiellement A** (les 5 migrations ensemble, fenêtre de maintenance contrôlée) ; ADR-011 passe à **`ACCEPTÉE`** (périmètre tranché) ; **exécution toujours `NO-GO`** jusqu'aux prérequis P1/P4/P5/P6/P8 ; aucune action prod ; docs locales non commitées |
| 2026-12-08 | **Clôture de la sécurité locale** | `T-0.6` **`DONE_LOCAL`** (local uniquement) | Vérification des preuves existantes, sans rejouer les tests : rapport T-0.6 et plan §8 concordants (critères 1–4, 6–7, 9–10 satisfaits ; 5 et 8 ouverts). Rapport de passation `CLOTURE_SECURITE_LOCALE_REPRISE_FONCTIONNELLE_2026-12-08.md` : clôture locale, reste **production** (dump prod, restauration de ce dump, égalité des comptes, copie hors site, passphrase séparée). Aucune action prod, aucune migration, aucun commit/push, aucun code modifié. |
| 2026-12-08 | **T-0.6 — test local complet sauvegarde chiffrée + restauration** | T-0.6 `PARTIAL` (local prouvé) | Sur `veille_db` uniquement : passphrase créée (`600`, sur décision utilisateur) ; dump `-Fc` **192 148 octets** ; archive **GPG AES-256 104 891 octets**, SHA-256 des deux vérifié ; déchiffrement **identique octet à octet** ; mauvaise passphrase rejetée ; restauration en base jetable `veille_restore_test_*` **validée** (459 lignes, **61 lignes de rapport identiques**, doublons 0, migration échouée 0) ; base **supprimée après validation** ; test négatif (archive tronquée) → base **conservée** pour diagnostic ; `veille_db` **inchangée**. Deux défauts corrigés : manifeste `.gpg` et suppression d'une base non validée. Rapport `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md`. **Aucun accès prod, aucune migration, aucun conteneur arrêté, aucune donnée modifiée, aucun commit/push.** |
| 2026-12-09 | **T-5.7 — API + UI de qualification** | T-5.7 `DONE` (local) | API scopée projet : liste filtrée/paginée, `summary`, détail + historique, dernière décision, `qualify` unitaire, `run` borné (obsolètes ou forcé). Autorisations via `OrgAccessService` (lecture vs écriture) ; isolation inter-projets testée. UI `/projects/:id/qualifications` : compteurs, filtres KEEP/REVIEW/EXCLUDE + géo + recherche, tableau, panneau détail (scores, motifs, correspondances, historique, re-qualification), origines manuelle/reconfiguration/pipeline. **Aucune migration.** Preuves : 22 nouveaux tests (`10-api` : 5 unitaires + 11 intégration ; `11-module` : câblage Nest ; `12-http` : 5 requêtes HTTP réelles avec 401/403/400/200/201), 28 tests T-5.6 intacts, **24 suites / 122 tests OK**, `tsc` backend/frontend 0, `nest build` OK, `vite build` OK. Aucun commit/push. |
| 2026-12-10 | **T-5.10 — extraction par paragraphe + traçabilité** | T-5.10 `PARTIEL` (local) | Nettoyage HTML par blocs (frontières `<p>`/`<br>` conservées) ; index `ProcessedItem.metadata.paragraphs` (offset absolus, version, hash) ; recalcul à la volée des documents existants ; citation vérifiée mot pour mot → paragraphe (`charStart`/`charEnd`, `pageNumber = null`) ; API lecture `paragraphs` + `locate` scopée projet ; paragraphe des citations persisté dans `EnrichedItem.raw_response`. **Aucune migration.** 30 nouveaux tests ; **34 suites / 217 tests PASS** ; intégration T-5.11 5/5 ; `tsc` backend/frontend 0 ; `nest build` + `vite build` OK. Reste P9 : tables d'étiquetage (`InformationTag`, `ProjectTagDefinition`) et offsets sur `Evidence` — migration à autoriser. Aucun commit/push. |
| 2026-12-10 | **T-5.10 — préparation de la migration additive** | T-5.10 `PARTIEL` (local) — migration **préparée, non appliquée** | Schéma : `TagDimension` (8), `TagSource`, `TagTargetType`, `ProjectTagDefinition`, `InformationTag`, offsets `Evidence`. Isolation par FK composites `(project_id, evidence_id) → Evidence(project_id, id)` et `(project_id, definition_id, dimension) → ProjectTagDefinition(project_id, id, dimension)` ; `Evidence @@unique([project_id, id])` ; unicité d'étiquette et de définition ; index projet/dimension et projet/valeur ; CHECK confiance, ATTACHMENT, LLM ≠ validation, offsets cohérents, page ≥ 1. Migration `20261210120000_t5_10_information_tags_and_evidence_offsets` générée **hors ligne** (`migrate diff --script`) — **jamais exécutée** ; aucune base modifiée. Module pur `tag-rules.ts` + 47 tests (`tag-rules`, `tag-schema`) ; **36 suites / 264 tests PASS** ; `tsc` backend/frontend 0 ; `nest build` + `vite build` OK. Aucun commit/push. |
| 2026-12-11 | **P7/P8 — intégration frontend** | UI locale (non validée sur lot) | Trois écrans connectés aux API existantes, sans endpoint ni migration nouveaux : `/projects/:id/noise` (cartes documents vus / taux / traités / erreurs techniques, 5 catégories, motifs, tableau par lot, formule `t6.2-v1`, filtres lot + période, états chargement/erreur/vide) ; `/projects/:id/sources` (registre A–E, recherche/filtre, détail + justification + historique, vérification d'un domaine avec `UNKNOWN` explicite, dérogation projet en écriture) ; `/projects/:id/tags` (amorçage convention, ajout valeur/alias/catégorie, suppression des valeurs non système). Liens ajoutés dans `ProjectDetailPage` et `ProjectQualificationsPage`. `tsc -b` + `vite build` **OK**. Non exercé dans un navigateur ni sur un lot réel ; mots-clés REQUIRED/EXCLUDED et concurrents sans API d'écriture, donc non éditables. Aucun commit/push. |
| 2026-12-11 | **Audit lecture seule + vérification P7 après implémentation** | T-4.4/T-4.5/T-6.2 `LOCAL` (non validés) | Code P7 ajouté après la première rédaction de l'audit : `content-quality.ts`, `near-duplicate.ts`, `advertisement.ts`, `noise/` (calculateur pur + API `noise-stats`). Vérifications : 5 suites pures **53/53 PASS**, `tsc` 0, `jest --listTests` = 42 suites ; SQL lecture seule : 17 migrations, 1 qualification `MANUAL` (`config_version=1`), 25 `ProcessedItem` `DONE` dont **0** avec `content_quality`/`duplicate`/`advertisement`/`paragraphs`, 0 `SKIPPED`, 6 mots-clés tous `CONTEXT`, 0 concurrent, 0 définition/étiquette. Anomalies consignées : PDF par plan non converti en texte, erreurs web avalées, `fetchAsRss` stub, aucune UI bruit/tags. Aucune base modifiée, aucun commit/push. |
| 2026-12-11 | **T-5.10 — application locale de la migration + câblage métier** | T-5.10 `DONE` (local) | **Cible confirmée locale** : `veille-db-1` (compose `veille`), Postgres 15, publiée uniquement sur `127.0.0.1:5434` ; précontrôle read-only (0 preuve orpheline, 0 doublon `(project_id,id)`, 16 migrations appliquées). **Sauvegarde** `pg_dump -Fc` (192 465 o, SHA-256 vérifié) **restaurée dans une base jetable** (comptages identiques : Evidence 4, Project 1, EnrichedItem 25, ProcessedItem 25) puis base jetable supprimée. **Migration appliquée par `prisma migrate deploy`** (seule migration en attente), jamais `migrate dev/reset`. Post-application : 2 tables, 3 enums, 4 colonnes nullables, 12 index, 4 FK, 8 CHECK ; **données préservées** (Evidence 4 dont 4 offsets NULL, EnrichedItem 25, Project 1, nouvelles tables 0). **Câblage** : `TaggingService` + `TaggingController` (définitions par projet, amorçage convention idempotent, valeur/alias, validation analyste, offsets) et `ai-enrichment.service.ts` (offsets des citations vérifiées). **37 suites / 276 tests PASS** dont 12 d'intégration DB (isolation, FK composites, CHECK, offsets, historique NULL) ; `tsc` backend/frontend 0 ; `nest build` + `vite build` OK. Aucune prod, aucun commit/push. |
| 2026-12-12 | **P7 — validation E2E du pipeline sur lot contrôlé** | T-4.4, T-4.5, T-6.2 `DONE` (local, lot contrôlé) | Script `backend/scripts/p7-e2e-controlled-batch.ts` (serveur HTTP RSS local, projet isolé `p7e2e-*`) : collecte 8 documents + 1 doublon exact, 2 `SKIPPED` (`TITLE_ONLY`, `EXTRACTION_FAILED`), 1 quasi-doublon `SUSPECTED` 0,844 `CONTENT_SHINGLE`, 1 publicité détectée, qualification `COLLECTION` 6/6 (`KEEP=2`, `REVIEW=3`, `EXCLUDE=1`), bruit `documents_seen=9`, `noise.total=7`, `rate=0.7778`, `technical=0` ; **18/18 contrôles**. Nouveau `noise.controller.spec.ts` (4 tests). `src/noise` 22/22, backend **43 suites / 326 tests PASS**, `tsc` 0, `tsc -b` + `vite build` OK. Fixtures supprimées : `Project=1`, `p7e2e-*` = 0. Aucune migration, aucun commit/push, fichiers Freebuff préservés. Rapport : `docs/RAPPORT_VALIDATION_PIPELINE_ET_FINALISATION_P7.md`. |
| 2026-12-12 | **T-5.13 — CRUD de configuration de qualification + UI** | T-5.13 `DONE` (local) | `qualification/configuration/` (service + contrôleur, 9 routes scopées) et DTO explicites (pas de `PartialType`, aucune dépendance nouvelle). **Normalisation serveur** de la phrase/nom (`normalizeForMatch`) ; unicité `(project_id, normalized_phrase, group, language)` et `(project_id, normalized_name)` → `409` ; ressource d'un autre projet → `404` ; corps de `PATCH` vide → `400`. **Chaque mutation incrémente `Project.qualification_config_version` dans la même transaction** ; aucune re-qualification implicite. `DELETE` = suppression réelle (snapshots de décision intacts) ; `PATCH is_active=false` = désactivation. UI `/projects/:id/qualification-config` : carte résumé (version, hash, compteurs), tableaux REQUIRED/CONTEXT/EXCLUDED, formulaire ajout/édition, activation/désactivation, suppression confirmée, bouton « Relancer la qualification » (`onlyStale`), liens depuis la fiche projet et l'écran de revue. **Preuves** : 16 unitaires + 13 HTTP réels (403 étranger, 403 `LECTEUR` en écriture, 404 inter-projets, 409 doublon, 400 validation/filtre) + **1 E2E de re-qualification** (document `REVIEW` → ajout `EXCLUDED` → nouvelle décision `EXCLUDE`, `config_hash` différent, `supersedes_id`, puis idempotence) ; `tsc` 0 ; `tsc -b` + `vite build` OK ; **46 suites / 356 tests backend PASS**. **Aucune migration**, aucun commit/push. |
| 2026-12-13 | **Vérification indépendante du durcissement sécurité Freebuff** | Sécurité V1–V15/V21/V22 `DONE` (local, non commité) | Rejeu complet : `npx tsc --noEmit` 0, **52 suites / 393 tests PASS**, `tsc -b` + `vite build` OK. **Preuve runtime des cookies** sur serveur réel (`dist/main.js`, base locale) : `POST /auth/login` → **201**, `Set-Cookie` `va_at` (Path `/`, 24 h) et `va_rt` (Path `/api/auth`, 7 j) `HttpOnly; SameSite=Lax`, `va_csrf` lisible ; corps **sans jeton** ; `GET /auth/me` par cookie → 200 ; `POST /auth/refresh` par cookie → 201 ; mutation sans CSRF → **403** ; logout avec CSRF → cookies effacés ; refresh avec jeton révoqué → **401**. **Correction build** : `tsconfig.build.json` exclut `scripts/`, donc `dist/main.js` est produit (aligné sur `Dockerfile`/`start:prod`). Fixture de preuve supprimée (`User=2`, base inchangée). Aucun commit/push. |
| 2026-12-13 | **Audit de généricité + fixtures neutres** | Généricité `DONE` (local) | Aucun mot-clé/concurrent/secteur/périmètre par défaut dans le code produit (seuls les CRUD utilisateur créent ces lignes ; aucun seed). Fixtures `Hôtellerie Durable` neutralisées en `Évaluation Qualitative` dans `project-configuration.service.spec.ts` et `.http.spec.ts` (normalisation, alias, doublon) ; commentaire de `text-normalize.ts` neutralisé. Isolation inter-projets déjà couverte (`404` sur ressource d'un autre projet, `403` étranger/`LECTEUR` en écriture). Suites configuration **30/30 PASS**, `tsc` 0, suite complète **52/393 PASS**. Prompt suivant écrit : `PROMPT_FREEBUFF_AMELIORATION_EXISTANT.md`. Aucun commit/push. |
| 2026-12-13 | **Validation navigateur des cookies + 2 régressions corrigées** | Session cookies `DONE` (local, navigateur) | Parcours réel (chrome-devtools, backend `dist/main.js` `:3100` + Vite `:5173`) : login → `/dashboard` ; `localStorage` = `["dashboard-widgets"]`, `sessionStorage` vide, `document.cookie` = `va_csrf` seul, **aucun motif JWT** dans les stockages ; F5 conserve la session (`/auth/me` 200) ; `refresh` 201 (rotation CSRF) ; `logout` 403 sans CSRF / 201 avec CSRF puis `/auth/me` 401 et cookie vide. Admin : `/admin` accessible, `/api/admin/dashboard` 200 ; après déconnexion admin, dashboard 403, session utilisateur toujours 200. **2 régressions corrigées + testées** : (1) `va_admin` jamais lu par `JwtStrategy` (`/admin` 403) → `extractSessionToken` privilégie `va_admin` sur `/admin` avec repli (`jwt-cookie-selection.spec.ts`, 5 tests) ; (2) cookie admin résiduel bloquait `POST /auth/login` (403 faute de CSRF lisible) → `CSRF_EXEMPT_PATHS`/`isCsrfExempt()` (`auth-session.http.spec.ts`, +3 tests). Fixtures navigateur supprimées. **53 suites / 402 tests PASS**, `tsc` backend 0, `tsc -b` frontend 0, `dist/main.js` présent. Aucun commit/push. |
| 2026-12-15 | **Validation finale Collection Engine + rattrapage + qualification** | Chaîne collecte → processing → qualification validée en local | 13 fichiers OpenCode (`64123cd`) vérifiés ; 2 défauts bloquants du cron corrigés (`{ not: null }` invalide, `distinct`+`take`) ; tests réels : `ProcessingJob`, `ProcessedItem`, décisions **KEEP/REVIEW/EXCLUDE** en base locale ; audit sémantique (7 cas, faux positif lexical démontré, aucun LLM branché) ; `tsc` backend 0, `tsc -b` frontend 0, `nest build` OK, **71 suites / 582 tests / 0 échec / 0 ignoré** ; verdict **B** ; rapports `VALIDATION_FINALE_COLLECTION_ENGINE.md` et `VALIDATION_PROCESSING_QUALIFICATION.md`. Aucun commit/push, aucune migration. |
| 2026-12-15 | **Lot 2 — stockage et extraction documentaire** | B1–B6 `DONE` (local, MinIO/DB réels ; production non testée) | Suppression d'upload qualifié refusée `409` avant toute suppression ; API sans chemins/clés internes (`file_name`) ; route locale sans chemin ; `serveFile` par référence exacte ; filtre MIME PDF-only retiré ; audit lecture seule des références `minio://`/locales (route + script, sans chemins/secrets) ; `storage_unavailable` distinct de `file_missing`. `tsc` 0, `nest build` OK ; **7 suites / 77 tests** unitaires, **2 suites / 18 tests** MinIO+DB, **1 suite / 4 tests** pipeline PDF (réseau collecte simulé, MinIO/DB réels) ; rapport local : 25 scannés, 0 référence, 0 anomalie. Aucune migration/dépendance/commit/push. Rapports `AUDIT_STOCKAGE_EXTRACTION_LOT2.md`, `VALIDATION_LOT2_STOCKAGE_EXTRACTION.md`. |

---

## 8. Prochaine tâche autorisable

**`T-0.7` et `T-0.7d` sont `DONE`** : 124 fichiers publiés en 8 commits
(`f15b48d..6f23315`) puis la documentation en `28acd21` ; CI verte deux fois
(`47828869447`, `47831012449`) ; `HEAD = origin/main`, worktree propre ;
production inchangée.

**`T-0.10` est `DONE`** : décision humaine du 2026-12-08 — **scénario A validé**
sous conditions ; ADR-011 `ACCEPTÉE`. L'**exécution des migrations reste `NO-GO`**
jusqu'aux prérequis P1–P9 de `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md`.

Tâche suivante (locale) : ~~rendre la configuration de qualification éditable
(CRUD `ProjectKeyword` REQUIRED/CONTEXT/EXCLUDED et `Competitor`)~~ ✅ **fait le
2026-12-12 (`T-5.13`, local)** ; ~~arbitrer deux règles métier~~ ✅ **tranché le
2026-12-12** (hors périmètre géographique seul ⇒ `REVIEW` ; quasi-doublon
`SUSPECTED` conservé ⇒ `REVIEW`, `ENGINE_VERSION = 3`) ; ~~valider la session
dans un navigateur~~ ✅ **fait le 2026-12-13** (cookies `HttpOnly`, aucun jeton
en stockage, F5, refresh/logout, `/admin`, 2 régressions corrigées) ; puis
**valider P7 sur un lot réel** (web hétérogène + PDF) avant `T-5.8` (CRAAP,
repli explicite `UNKNOWN`). P7
(`T-4.4`, `T-4.5`, `T-6.2`) est désormais **prouvé de bout en bout sur un lot
contrôlé local** (18/18 contrôles, 6 décisions `COLLECTION`, bruit `7/9`) : il
n'y a plus rien à réécrire côté détection/mesure. Détail et preuves :
`docs/RAPPORT_VALIDATION_PIPELINE_ET_FINALISATION_P7.md` et
`docs/AUDIT_PROCHAINES_ETAPES_VEILLEAI.md` (§14). `T-5.10` est **terminé en local** : la migration additive a
été appliquée le 2026-12-11 sur la base locale uniquement, après sauvegarde
restaurée-vérifiée, et le backend écrit désormais les étiquettes
(`InformationTag`/`ProjectTagDefinition`) et les offsets `Evidence`. Le LLM
propose, le backend vérifie, l'analyste valide ; l'isolation multi-projets est
garantie par les FK composites et testée en intégration. Aucun modèle parallèle
en JSON.

Restent **bloquées sur la production** (hors de cette série locale) : `T-0.3`
(fenêtre de maintenance/migrations), `T-0.9` (volume uploads), et la clôture
**production** de `T-0.6` (dump prod, restauration de ce dump, égalité des
comptes, copie hors site).

Ordre local retenu après T-5.11 :

1. ~~**`T-5.11`** — injection du moteur dans le pipeline~~ ✅ fait le 2026-12-09 :
   `DocumentQualification` est alimenté par le traitement réel, décision
   `COLLECTION`, idempotent, erreurs isolées.
2. ~~**`T-5.9`** — deux prompts + `ProjectContext`~~ ✅ fait le 2026-12-09 :
   contexte par projet, extraction factuelle + analyse stratégique validées,
   citations vérifiées avant l'étage 2.
3. ~~**`T-5.12`** — pays configurables via `ProjectPerimeter`~~ ✅ fait le
   2026-12-09 : référentiel `geo_reference_terms` par projet, sans migration ;
   **vérifié indépendamment le 2026-12-10 (CONFORME)**.
4. ~~**`T-5.10`** — extraction par paragraphe et étiquetage~~ ✅ **fait en local
   le 2026-12-11** : offsets et traçabilité citation → paragraphe, documents
   existants préservés, migration additive **appliquée localement** après
   sauvegarde restaurée-vérifiée, câblage `TaggingService`/`TaggingController`
   + offsets `Evidence`, 12 tests d'intégration DB.
5. ~~**`T-5.13`** — CRUD de configuration de qualification~~ ✅ **fait en local
   le 2026-12-12** : 9 routes scopées, normalisation et unicité serveur, version
   de configuration incrémentée par transaction, UI dédiée, preuve de
   re-qualification `REVIEW → EXCLUDE` ; 30 tests, aucune migration.
6. **Sécurité Freebuff vérifiée en runtime (2026-12-13)** : cookies `HttpOnly`
   prouvés sur serveur réel, CSRF, logout/révocation ; `dist/main.js` corrigé
   pour le conteneur. **Session validée au navigateur** le 2026-12-13 : aucun
   jeton en stockage, F5/refresh/logout OK, `/admin` opérationnel ; deux
   régressions cookies corrigées et testées (`va_admin`, exemption CSRF).
   **Généricité vérifiée** : aucun défaut métier, fixtures
   neutres, isolation inter-projets testée. Le prochain lot d'amélioration de
   l'existant est défini dans `PROMPT_FREEBUFF_AMELIORATION_EXISTANT.md`
   (filtres backend, alertes `success/warning/error`, messages clairs,
   réglages plateforme).

**Interdits maintenus jusqu'à nouvelle autorisation** : migration production,
collecte production, backfill, déploiement, commit/push de code non autorisé,
toute action sur la base de production.

### 8.1 Dossier de passation (créé le 2026-12-08)

| Document | Contenu |
|---|---|
| `PASSATION_AGENT_IA_VEILLEAI.md` | contexte, état réel, garde-fous, backlog priorisé, incohérences constatées, points non vérifiés |
| `PROMPT_REPRISE_KILO_CODE_FREEBUFF.md` | prompt autonome copiable (version longue + variante courte) |
| `PROMPT_FREEBUFF_AMELIORATION_EXISTANT.md` | **prompt actif** du prochain lot (filtres backend, alertes `success/warning/error`, messages clairs, réglages plateforme) ; remplace le précédent pour ce lot |
| `FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md` | fiche complète T-5.7 (routes, règles, cas limites, tests, critères, risques) |
| `PASSATION_T-5.12_OPENCODE.md` | vérification indépendante T-5.12 (**CONFORME**), limites et preuves |
| `PASSATION_T-5.10_OPENCODE.md` | volet paragraphes/offsets/traçabilité, tests réels, limites, migration P9 à autoriser |
| `MIGRATION_T-5.10_INFORMATION_TAGS_PREPARATION.md` | schéma, SQL, impacts données, isolation, vérifications ; **application locale du 2026-12-11** et câblage consignés |

Ces documents sont **non commités** ; leur publication exige une autorisation.

---

## 9. Sécurité — session du 2026-12-12, vérifiée en runtime le 2026-12-13

**Statut :** local, non commité. **402/402 tests backend** (53 suites), `tsc`
frontend OK, `nest build` OK (`dist/main.js`), `vite build` OK.

| Sujet | État |
|---|---|
| Secret JWT | **Inchangé** ; aucun repli en code ; échec au démarrage si absent |
| Session | Cookies `HttpOnly` (`va_at`, `va_rt`, `va_admin`) + CSRF double soumission. **Vérifié en HTTP réel et en navigateur le 2026-12-13** : `login` 201, `va_at`/`va_rt` `HttpOnly; SameSite=Lax`, corps sans jeton, `me` 200, `refresh` 201 ; `localStorage`/`sessionStorage` sans jeton, F5 conserve la session |
| Déconnexion | Révoque le refresh token côté serveur puis efface les cookies. **Vérifié** : mutation sans CSRF 403, logout avec CSRF efface les 3 cookies, refresh révoqué 401 |
| Suspension | Refusée au refresh et au JWT (cache 30 s) |
| Super-admin | Identifiants d'environnement ; refus total en production sans configuration ; route limitée à 5/min |
| Rapports | HTML échappé (fin du XSS stocké) |
| Codes d'invitation | Retirés de `login` et `/auth/me` |
| `api_key` des sources | Masquée dans les réponses |
| `uploads/` | Plus de statique public : JWT + contrôle d'accès projet |
| CORS | Liste blanche explicite, `credentials: true`, jamais `*` |
| SSRF | URL privées et protocoles non HTTP refusés |

**Non fait :** hash des refresh tokens (migration), CSP, rate limiting global,
tests d'isolation inter-tenant, TLS sur le serveur.

**Preuve runtime (2026-12-13).** Serveur réel `dist/main.js` sur base locale,
fixture `cookie-proof@example.test` créée puis supprimée après le test :
`POST /auth/login` → 201 avec `Set-Cookie: va_at=…; HttpOnly; SameSite=Lax`,
`va_rt=…; Path=/api/auth; HttpOnly`, `va_csrf=…` (lisible) et un corps sans
aucun jeton ; `GET /auth/me` par cookie → 200 ; `POST /auth/refresh` → 201
(nouvelle paire) ; `POST /auth/logout` sans CSRF → 403 ; avec CSRF → 201 et
cookies effacés (`Expires=1970`) ; refresh avec le jeton révoqué → 401.
`secure` reste `false` (HTTP clair `:8080`) ; bascule
`COOKIE_SECURE=true` + `TRUST_PROXY=true` derrière TLS.
Base après test : `User=2`, `Project=1`, `ProjectKeyword=6`, `Competitor=0`,
`DocumentQualification=1`, `ProcessedItem=25` — inchangée.

**Preuve navigateur (2026-12-13).** Chrome piloté (chrome-devtools), backend
`:3100` + Vite `:5173`, fixture `browser-proof2@example.test` supprimée après
test : login → `/dashboard` ; `localStorage` = `["dashboard-widgets"]`,
`sessionStorage` vide, `document.cookie` = `va_csrf` seul, **aucun motif JWT**
dans les stockages ; F5 conserve la session (`/auth/me` 200) ; `refresh` 201 ;
`logout` 403 sans CSRF / 201 avec CSRF puis `/auth/me` 401 et cookie vide.
Admin : `/admin` accessible, `/api/admin/dashboard` 200 ; après déconnexion
admin, dashboard 403 et session utilisateur toujours 200. **Deux régressions du
passage aux cookies corrigées et testées** : `va_admin` non lu par `JwtStrategy`
(correctif `extractSessionToken` + 5 tests), et login bloqué par un cookie admin
résiduel (exemption CSRF des points d'entrée non authentifiés + 3 tests).
**Limite** : rôle `LECTEUR` non rejoué au navigateur (projet individuel sans
organisation) ; son couple lecture 200 / écriture 403 reste prouvé en HTTP.

**Build.** `backend/tsconfig.build.json` exclut désormais `scripts/`, ce qui
place `main.js` à la racine de `dist/` : `node dist/main` (Dockerfile) et
`npm run start:prod` sont de nouveau valides. Preuve : démarrage Nest OK sur
`PORT=3101`.

Détail et preuves : `docs/AUDIT_SECURITE_ET_PLAN_CORRECTION_VEILLEAI.md`.

## Mise à jour — Lots 8–9 (2026-12-26)

**Lot 8 livré.** La page de validation transversale et l’API regroupent les journaux existants de qualification, CRAAP et risques. Les transitions de recommandations et les décisions d’insights restent hors de cette chronologie. Les fonctions précision/rappel/F1/kappa sont testées, mais aucun corpus annoté de référence n’est fourni : qualité produit non mesurée.

**Lot 9 — couverture vérifiée.** Le test `backend/test/validation-history.e2e-spec.ts` a réussi : 4 tests HTTP couvrant 401 sans jeton, 403 sans accès au projet, 200 avec les trois journaux et plafonnement de la limite à 200. Il utilise le vrai routage Nest, la stratégie JWT, `OrgAccessService` et `DecisionService`; Prisma est simulé. Commande : `cd backend && npm run test:e2e:validation`. Les tests unitaires Lot 8 (17/17), les builds backend et frontend ont réussi. Le smoke test global de `AppModule` et la suite complète n’ont pas été exécutés dans ce contrôle ciblé.

**Critères §12 en attente.** Le brief détaillant les 13 cas E2E n’est pas présent dans le checkout. Leur contenu et leur correspondance avec les tests restent inconnus; aucune certification 13/13 ou décompte 0/13 n’est déclaré. Récupérer le brief original avant d’établir la matrice d’acceptation. Détail : `docs/METHODES_STATISTIQUES_ET_VALIDATION.md` (section 4).
