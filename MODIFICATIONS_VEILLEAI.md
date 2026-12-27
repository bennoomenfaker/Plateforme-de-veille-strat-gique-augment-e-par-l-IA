# Modifications VeilleAI

Ce fichier trace les modifications réalisées sur VeilleAI (UI, démos, déploiement) afin de garder un historique lisible dans le dépôt.

## 2026-12-27 — Correctifs d'analyse, Lot 3 frontend clos, rôles vérifiés + documentation

- **Signaux faibles** (`4576ffc`, `d6e8b0e`) : scoring de recoupement fondé sur les corroborations indépendantes confirmées ; tendance persistante seulement avec persistance mesurée des deux côtés de la fenêtre. Validation humaine `PROPOSED`/`TO_VERIFY`/`VALIDATED`/`REJECTED`/`WATCHING` (`928f620`).
- **Tendances/anomalies** (`8bdb567`) : variation `null` si la période précédente n'a aucune mention, taux d'anomalie de volume sur jours calendaires harmonisés, sentiment comparé sur fenêtres 14 j / 14 j ; le Dashboard affiche les émergents sans pourcentage artificiel.
- **Lot 3 frontend (collecte) clos** (`6ea94a2`) : configurateur de règles versionnées, simulation, comparaison, versions et historique déjà câblés (`c5037f4`) ; seul défaut réel corrigé — le bouton de relance d'un job `FAILED` relançait tout le plan. Nouvel endpoint `POST /collection-jobs/:jobId/retry` : seules les sources `FAILED` sont rejouées, `retry_of_job_id` trace l'origine (repli plan complet si aucune source `FAILED` identifiable). Validation : suite collection-engine 91 tests PASS, TypeScript et builds backend/frontend OK.
- **Rôles/permissions vérifiés (lecture seule)** : `OrgRole` = `PROPRIETAIRE`/`MANAGER`/`EQUIPE_VEILLE`/`LECTEUR`. `MANAGER` écrit dans les projets comme `EQUIPE_VEILLE`, avec validation CRAAP en plus, mais n'administre pas l'organisation (Propriétaire seul) ; invité/ajouté/promu par le propriétaire, codes d'adhésion = `EQUIPE_VEILLE`/`LECTEUR` uniquement. Tests `org-access-roles.spec.ts` : 6 PASS.
- **Documentation (cette entrée)** : README racine/backend/frontend, index `docs/README.md`, état d'avancement (synthèse datée en tête, historique conservé) et roadmap (point d'étape 2026-12-27, T-1.12, T-6.5) mis à jour. Aucune modification de code applicatif.

## 2026-12-26 — Lots 1 à 4 (phases 1-2 fermées) + nettoyage de la documentation

- **Lot 1 — requêtes avancées versionnées** (`c5ccc5e`) : opérateurs de site scopés dans l'AST, versioning des règles de filtrage, comparaison de simulations.
- **Lot 2 — fiabilisation des connecteurs** (`58896f8`) : synchronisation incrémentale ETag/Last-Modified avec court-circuit `304` (RSS/Web), pagination API PAGE/OFFSET/CURSOR avec reprise, découverte sitemap Web, état `sync_state` par source dans `CollectionPlanSource.metadata` et `CollectionJob.logs.sources`. 828 tests backend verts à l'époque.
- **Lot 3 — intégration frontend collecte** (`c5037f4`) : panneau de simulation (versions, comparaison avant/après, explications `KEEP`/`REVIEW`/`REJECT`) dans la page plan, bouton de relance des jobs `FAILED`.
- **Lot 4 — extraction et OCR, fermeture phases 1-2** (`ef9c107`) : extraction XLSX/PPTX/HTML en plus de PDF/DOCX/TXT, OCR réel des PDF scannés (`pdftoppm` + `tesseract`, repli propre sans les binaires), upload étendu (`.xlsx`, `.pptx`, `.html`, `.htm`) et transitions UI/UX des onglets. Backend : build OK, 54 tests ciblés verts, suite complète 867 tests verts (168 ignorés faute de DB/MinIO) ; frontend `tsc --noEmit` et build OK. Production : installer `tesseract-ocr` et `poppler-utils` pour activer l'OCR.
- **Google Alerts** : aucune API officielle ; l'alerte en mode « Flux RSS » est ajoutée comme source RSS (catalogue vérifié `external-sources.service.ts`).
- **Nettoyage documentaire (cette entrée)** : 108 fichiers `.md` ramenés à ~17 documents maintenus. Nouveaux fichiers `docs/README.md` (index) et `docs/COLLECTE_TRAITEMENT.md` (fusion de l'évolution filtrage 2026-12-25 et du guide d'extraction PDF). Supprimés : rapports/audits datés, passations et prompts d'agents IA, plans/propositions supersédés, séries P0/P3/T-5 closes, `docs/review/` (patches) et `docs/audit_e2e_captures/` (captures) — tous récupérables via l'historique Git. `docs/ETAT_AVANCEMENT_VEILLEAI.md` inchangé. README racine, backend et frontend mis à jour avec les Lots 1-4.

## 2026-12-04 — P3.3 : plan technique et 9 tests (documentation seule, puis révisé)

- **Périmètre** : P3.3 **planifiée, non autorisée, non implémentée**. Aucun code, aucune migration, aucune écriture en base, aucun changement de schéma, aucun commit/push.
- **Nouveau document** : `docs/P3_3_PLAN_TECHNIQUE_ET_TESTS_2026-12-04.md`.
- **Contenu** : architecture `backend/src/qualification/` (moteur pur + service append-only), contrat d'entrée/sortie, source de config unique (`ProjectKeyword`/`ProjectPerimeter`/`Competitor`), normalisation + folding accents au matching, modes `WORD`/`CONTAINS`/`EXACT`, règles de décision conservatrices, scores bornés, codes de raison, `config_hash` canonique (ids volatils exclus), idempotence `hash + document_fingerprint`, verrou consultatif, **9 tests**.
- **Règle métier structurante** : une correspondance `CONTEXT` (ex. « Tunisie ») ne peut jamais produire `KEEP` à elle seule ; `KEEP` exige un `REQUIRED` (ou un signal fort explicitement activé) et une géographie compatible.
- **Constats** : le projet de test n'a que des mots-clés `CONTEXT` (aucun `REQUIRED`) ⇒ tout `REVIEW` en politique stricte ; périmètres sans `iso_code`/`aliases` ⇒ détection « DZ/TN/FR » limitée. Ce sont des décisions produit, pas des bugs.
- **Révision du 2026-12-04 (après retour du demandeur)** : D1–D5 validées ; **D6 validée sous condition** (empreinte sur contenu documentaire stable, verrou pris avant lecture et tenu jusqu'au commit, test de concurrence) ; **D7 validée sous réserve** (seuil `diagnostic_relevance` = classement/diagnostic uniquement, dimension non configurée neutralisée avec poids renormalisés, jamais notée 0). `NO_REQUIRED_CONFIGURED` en sévérité `CONFIG` (diagnostic, pas erreur). Variante `SCORE_GATE` abandonnée.
- **Prochaine étape** : autorisation explicite d'implémentation P3.3, puis code + 9 tests.

## 2026-12-04 — P3.2 backfill des mots-clés de projet (local)

- **Périmètre** : P3.2 uniquement, base locale. Aucun P3.3/P3.4, aucun changement `RawItem.hash`, aucune modification collecte/upload/endpoints/schéma P3.1, aucune donnée métier hors `ProjectKeyword` modifiée, aucun commit/push.
- **Sauvegarde préalable** : `/tmp/opencode/veille_db_pre_p3_2_20261204_171723.sql` (382 Ko, non vide), SHA-256 `2ebdde66dffe28fe527ecd150abd9d86ee68dc10ea2f4fb55718c20399faed1c`.
- **Script** : `backend/scripts/backfill-project-keywords.ts` — dry-run par défaut, `--apply` en transaction Prisma, idempotent, ne touche jamais une entrée `MANUAL`, ne supprime rien.
- **Normalisation** : reprise exacte de `normalizeForMatch` (`ai-enrichment.service.ts`) — apostrophes/guillemets courbes, espaces compactés, trim, minuscules ; accents conservés.
- **Résultat** : 1 projet examiné, 6 mots-clés sources, **6 `ProjectKeyword` créés** (`CONTEXT`/`BACKFILL`, weight 1, `und`, `WORD`, actifs), 0 entrée vide, 0 `MANUAL` avant/après, 0 conflit, 0 doublon.
- **Idempotence** : second dry-run `already_present=6, to_create=0` ; second `--apply` `created=0`.
- **Données inchangées** : `Project.keywords` identique, `RawItem=25`, `ProcessedItem=25`, `Evidence=4`, `CollectionPlanKeyword=6`, `EnrichedItem=25`, `EnrichedItemVersion=19`. `prisma validate` valide.
- **Documentation** : `docs/P3_2_BACKFILL_PROJECT_KEYWORDS_2026-12-04.md` créé ; `docs/CONTEXTE_EXECUTION_P3_VEILLEAI.md` et `docs/PLAN_AMELIORATION_VEILLEAI.md` mis à jour (fait/en cours/à faire).
- **Prochaine étape** : attendre une autorisation explicite pour P3.3 (moteur de qualification).

## 2026-12-04 — P3.1 appliquée (local) + correctif endpoints + CI préparée

- **Périmètre** : migration P3.1 appliquée localement sur autorisation explicite, uniquement. Aucun P3.2/P3.3, aucun changement `RawItem.hash`, aucune modification collecte/upload, aucune donnée métier supprimée/réécrite, aucun commit/push.
- **Sauvegarde préalable** : `/tmp/opencode/veille_db_pre_p3_1_apply_20261204_170020.sql` (372 Ko), SHA-256 `792c507bfca9da50c0ab07ffc898b17631c29d005d726ab09eda67c0ec4bca7a`.
- **Migration appliquée** : `20261204170000_p3_qualification_schema`, SQL préparé inchangé (SHA-256 `71ec3ba68acd2f9c660d071137dee72d5ad6bf1f5f247ecafeab9b1e32db1d28`, identique au recheck). **Dossier conservé pour la production** : `backend/prisma/migrations/20261204170000_p3_qualification_schema/migration.sql`.
- **Résultat** : 8 enums, 3 tables (`ProjectKeyword`, `Competitor`, `DocumentQualification` vides), extension `Project`/`ProjectPerimeter`, FK composite `(project_id, processed_item_id) -> ProcessedItem(project_id,id)` `ON DELETE RESTRICT`, self-FK `SET NULL`, aucun unique `(project_id, processed_item_id)`, index attendus. Volumes métier identiques avant/après ; `prisma validate`/`generate` OK ; `migrate status` à jour (15 migrations).
- **Point de transparence** : `_prisma_migrations` enregistré par insertion SQL contrôlée après succès (URL `.env` `db:5432` non joignable depuis l'hôte). État cohérent, mais **à ne pas reproduire** : en prod, utiliser `prisma migrate deploy`. Détail : `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md`.
- **Schéma Prisma** : `backend/prisma/schema.prisma` synchronisé avec le candidat P3.1 validé (byte-identique). Modification additive uniquement.
- **Correctif endpoints (frontend/backend)** : `frontend/src/services/api.ts` — `GET /sources/project/:projectId`, `DELETE /collection-plans/sources/:sourceId`, `DELETE /collection-plans/keywords/:keywordId`. `tsc --noEmit` frontend OK ; **test d'intégration HTTP/UI non exécuté**.
- **CI préparée** : `.github/workflows/ci.yml` (backend : `prisma validate/generate`, build, tests ; frontend : `tsc --noEmit`, build). Non exécutée sur GitHub (aucun push).
- **Documentation** : `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md` créé ; `docs/CONTEXTE_EXECUTION_P3_VEILLEAI.md` et `docs/PLAN_AMELIORATION_VEILLEAI.md` mis à jour (statut fait/en cours/à faire, risques, journal).
- **Prochaine étape** : attendre une autorisation explicite pour P3.2 (backfill mots-clés). Chantiers séparés : test HTTP endpoints, validation CI après push autorisé, correction transactionnelle du remplacement PDF.

## 2026-12-04 — Audit UX / frontend / backend du cœur métier (documentation uniquement)

- **Aucune modification de code applicatif, aucune migration, aucune donnée modifiée, aucun commit/push** : cette entrée documente uniquement l'audit.
- **Audit livré** : `docs/AUDIT_UX_COEUR_METIER_VEILLEAI_2026-12-04.md`. Inventaire réel (React/Vite — pas Next.js —, Recharts/ReactFlow déjà présents, routes/pages, services/API, modèles Prisma, DB locale), matrice diagnostic 15 lignes, audit des 8 visualisations du brief (données/provenance/manques/calculs/API/composants/évolutions backend), proposition UX/UI (9 vues par projet, 4 dimensions visuellement séparées, aucun score global opaque, confusion limitée à la performance système vs annotations de référence), plan d'intégration moteur → API DTO → prototypes étiquetés DÉMO → branchement réel → vérification.
- **Constat principal** : base de preuve traçable exploitable (Evidence/QCV/source registry), mais OTAN information 1–6, criticité 5×5, graphe de relations, groupes de redondance, historique d'évaluations, annotations de référence et métriques d'efficacité absents ; P3.1 reste une fondation nécessaire mais insuffisante.
- **Décision conservée** : validation humaine du schéma P3.1 bloquante avant migration ; aucune migration P3 lancée, P4/E5 non démarrés. *(Statut dépassé le même jour : P3.1 a ensuite été autorisée et appliquée — voir l'entrée en tête de fichier.)*

## 2026-12-04 — P3.1 audit + brief cœur métier (documentation uniquement)

- **Aucune migration P3 ni aucun code applicatif appliqué** : cette entrée documente uniquement l'audit et le cadrage.
- **Audit P3.1** : `docs/P3_AUDIT_SCHEMA_VEILLEAI.md` créé. Données locales réelles vérifiées (1 projet, 25 documents, 4 preuves, 4 périmètres, 6 mots-clés de plan, 0 `Scope`/stakeholder), contraintes/index (`RawItem.hash` unique global), compatibilité services, puis sauvegarde `pg_dump` `/tmp/opencode/veille_db_pre_p3_20261204.sql` (SHA-256 `5bd1569485343fc97cce24c61f1ed75ad418474cef544f83c1357667b9cdf3b5`). Proposition additive : `ProjectKeyword`, extension de `ProjectPerimeter`, `Competitor`, `DocumentQualification` append-only avec snapshot/version, `auto_exclude=false`, `gate_collection=false`.
- **Brief UX/évaluation cœur métier** : `docs/BRIEF_UX_EVALUATION_COEUR_METIER_VEILLEAI.md` créé. Il conserve l'analyse transmise (matrices OTAN A1–F6, criticité 5×5, confusion binaire/multiclasse, graphe de preuves, 4 dimensions indépendantes, workflow 13 étapes, règles d'intégration backend, phases audit→proposition→prototype→intégration→vérification). **Aucun composant UI développé** : phase 1 audit et phase 2 proposition restent à faire avant prototype.
- **Contexte d'exécution** : `docs/CONTEXTE_EXECUTION_P3_VEILLEAI.md` créé (fait / en cours / reste, décisions P3.1, plan P3.1→P3.4, risques, commandes locales). `docs/PLAN_AMELIORATION_VEILLEAI.md` mis à jour : audit P3.1 coché, journal 2026-12-04, référence au nouvel audit.
- **Prochaine action bloquante** : validation humaine du schéma P3.1 avant migration additive, puis P3.2/P3.3/P3.4 dans l'ordre imposé.
- **Déploiement** : non effectué — local uniquement, aucun push.

## 2026-12-03 — P2b local : cohérence QCV (E1 / E2 / E6)

- **Documentation d'abord** : `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` créé (hiérarchie métier, 8 dimensions d'étiquetage, 4 niveaux d'évaluation, conclusion explicable, SMART facultatif, matrice 5×5). `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` et `docs/PLAN_AMELIORATION_VEILLEAI.md` mis à jour (cycle en 9 étapes, anti-doublon, E1–E7, P2b avant P3).
- **Migration additive** `20261203140000_qcv_evidence_visibility` : `HypothesisEvaluation.exploitable_evidence_count` et `excluded_low_relevance_count`. Aucun `DROP`, aucune suppression, aucune preuve réécrite. Les évaluations existantes gardent leur statut ; leurs compteurs sont réalignés par `backend/scripts/backfill-qcv-visibility.ts` (idempotent, `--dry-run` disponible).
- **E1 — la confiance LLM n'est plus une conclusion** :
  - `hypothesis-insight.service.ts` ne lit plus `confidence` ni ne produit « solidement étayée » ; le texte décrit statut QCV, preuves exploitables, preuves exclues et sources indépendantes.
  - `insight-generator.service.ts` ne propage plus la confiance LLM dans les insights d'hypothèse ; le QCV et son motif vont dans les métadonnées.
  - `analyse.service.ts` renvoie QCV, motif, preuves vérifiées/exploitables/exclues et sources indépendantes.
  - `reports.service.ts` remplace « X % confiance · N preuves » par « QCV · preuves exploitables sur vérifiées · exclues · sources indép. · motif ».
  - UI : `AnalysePage`, `ProjectInsightDashboardPage` et le kanban de `ProjectDetailPage` affichent le QCV et son motif ; le flux d'insights du tableau de bord n'affiche plus de pourcentage pour les hypothèses.
- **E2 — `UNKNOWN` visible et distinct de C** : module backend `evidence` en lecture seule (`GET /projects/:projectId/evidence`, `GET /projects/:projectId/evidence/summary`), avec filtre par note/polarité/vérification/pertinence. L'écran « Preuves » affiche la note réelle, la mention « Fiabilité non évaluée » pour `UNKNOWN`, la catégorie, le caractère officiel, la version de registre et le lien source.
- **E6 — preuves totales vs exploitables** : `exploitable_evidence_count` et `excluded_low_relevance_count` stockés ; les écrans et le rapport affichent « N preuves vérifiées dont M exploitables, X exclues pour pertinence ». Le résumé des preuves distingue aussi les sources indépendantes exploitables du total.
- **Vérification sur données réelles** (projet `78232924-3c2b-4a02-9fa6-9c37c4dfa5d1`) : 4 preuves vérifiées, 0 exploitable, 4 exclues pour pertinence, 4 `UNKNOWN`, 2 sources indépendantes au total, seuil 0,5. Évaluation : `NEEDS_MORE_RESEARCH`, motif `LOW_RELEVANCE_ONLY`, `weighted_score=null`, 4 vérifiées / 0 exploitable / 4 exclues. Rapport HTML vérifié : plus aucune mention « % confiance · N preuves ». Insight d'hypothèse généré : « ne peut pas être conclue : 0 preuve(s) exploitable(s), 4 exclue(s) pour pertinence… », sans pourcentage de confiance.
- **Tests** : 20/20 sur `ai-enrichment`, `source-registry`, `evidence` et `insight-engine` (4 nouveaux tests : distinction `UNKNOWN`/C, compteurs vérifiées/exploitables/exclues, absence de confiance LLM dans les insights). `npx tsc --noEmit` OK backend et frontend.
- **Déploiement** : non effectué — travail local uniquement, aucun push.

## 2026-12-03 — P2 local : registre des sources, motifs QCV, tentatives explicites

- **Migration additive** `20261203120000_source_registry_attempts_status_reason` appliquée en local uniquement (`localhost:5434`) : aucun `DROP`, aucun `DELETE`, aucune donnée existante modifiée.
  - `Project.qcv_config Json?` : seuils QCV propres à chaque projet.
  - `HypothesisEvaluation.status_reason` : motif stable du statut (`NO_EVIDENCE`, `LOW_RELEVANCE_ONLY`, `NEUTRAL_ONLY`, `MIXED`, `SINGLE_SOURCE_ONLY`, `INSUFFICIENT_INDEPENDENT_SOURCES`, `SUPPORTED`, `CONTRADICTED`…).
  - `SourceRegistry`, `SourceRegistryHistory`, `ProjectSourceOverride` : note A–E justifiée, versionnée et surchargeable par projet.
  - `Evidence.source_registry_id`, `registry_version`, `source_category`, `is_official`, `reliability_evaluated_at` : photographie de la fiabilité au moment de l'analyse (une modification ultérieure du registre ne réécrit pas le passé).
  - `EnrichmentAttempt` + enum `EnrichmentAttemptStatus` (`SUCCESS`, `FAILED_RETRYABLE`, `FAILED_PERMANENT`, `PENDING`).
- **Barème unique** : `A=0.9`, `B=0.75`, `C=0.6`, `D=0.4`, `E=0.2`, repli explicite `UNKNOWN=0.5`. La note n'est jamais demandée au LLM.
- **Seed idempotent** `backend/scripts/seed-source-registry.ts` : 4 sources justifiées par écrit (`legislation.tn` A officiel, `ins.tn` A officiel, `leconomistemaghrebin.com` C média, `leaders.com.tn` C média). Relancer le script ne crée pas de doublon ; tout changement de note incrémente `version` et écrit `SourceRegistryHistory`.
- **Résolution** : override du projet → registre global → `UNKNOWN` (0.5), avec normalisation du domaine (`www`, protocole, casse).
- **QCV testable** : logique extraite dans `backend/src/ai-enrichment/qcv-status.ts` (fonction pure). Une preuve dont la pertinence est sous le seuil du projet est conservée mais exclue du calcul ; deux domaines citant mot pour mot le même passage comptent pour une seule voix (syndication par citation identique).
- **Seuils configurables** : `min_independent`, `allow_single_official`, `official_min_grade`, `min_relevance` via `Project.qcv_config` (repli sur variables d'environnement puis valeurs neutres). Exception explicite : une source unique officielle de grade suffisant peut conclure.
- **Échecs réseau traçables** : `backend/scripts/backfill-enrichment-attempts.ts` a reconstitué 25 tentatives (18 `SUCCESS`, 7 `FAILED_RETRYABLE`, 0 perte). Endpoint `POST /projects/:projectId/enrich/retry-failed?limit=N` : ne relance que les échecs temporaires, jamais un article déjà réussi. Test réel avec `limit=1` : 1 article repris avec succès, passé en `analysis_version=2`, sans créer de version 3.
- **UI** : la carte d'hypothèse affiche désormais preuves vérifiées, sources indépendantes, QCV et motif lisible (« Preuves hors sujet », « Une seule voix indépendante »…).
- **Tests** : 14 tests unitaires ajoutés (8 QCV couvrant les cinq cas de discernement + garde-fous, 6 registre/snapshot). `npx tsc --noEmit` OK backend et frontend. Suite complète : 28/29 (1 échec préexistant `scheduler.service.spec.ts`, DI `PrismaService` absente, sans lien avec P2).
- **Déploiement** : non effectué — travail local uniquement.

## 2026-12-02 — S0/P0 validés, P1 preuves vérifiées et QCV pondéré

- **S0 local vérifié** : inscription/connexion par API, projet de test `COMPETITIVE` avec périmètres pays/secteur configurables (aucun pays codé en dur), 2 sources RSS réelles. État mesuré : 25 collectés → 25 nettoyés → 25 enrichis.
- **P0 `hypothesis_id` vérifié en base** : `EnrichedItem.hypothesis_id` renseigné sur 25/25 ; `HypothesisEvaluation` = 25 preuves, confiance 0,95. Le ré-enrichissement ciblé ne touche que l'hypothèse demandée.
- **P1 preuves** (`backend/prisma/schema.prisma`, migration `20261202192919_add_evidence_qcv_versioning`) :
  - nouvelle table `Evidence` (citation exacte, polarité SUPPORT/CONTRADICT/NEUTRAL, poids, source, indépendance) et table d'historique `EnrichedItemVersion` ;
  - `EnrichedItem.analysis_version` ; `HypothesisEvaluation` gagne `weighted_score`, `verified_evidence_count`, `independent_evidence_count`, `analysis_version`.
- **Vérification anti-hallucination** : le LLM propose une citation, le backend la retrouve mot pour mot dans le texte nettoyé ; une citation reformulée ou inventée est rejetée et comptée dans les logs (`citation(s) rejetée(s)`).
- **QCV pondéré** : `E = Σ(wᵢ·pᵢ)/Σwᵢ` avec `w = fiabilité × pertinence`, `p ∈ {-1, 0, +1}` ; garde-fou `QCV_MIN_INDEPENDENT` (3 sources distinctes par défaut) avant toute conclusion. Les preuves contradictoires sont conservées, jamais écartées.
- **Aucune suppression** : `force` ne supprime plus les analyses ; l'ancienne version est archivée dans `EnrichedItemVersion` avant réécriture.
- **Prompt d'enrichissement 2.0** : ajout d'un tableau `evidence` (claim + quote + polarity) avec règles de citation stricte ; `max_tokens` relevé de 1000 à 2500 (Mistral et Groq).
- **Chaîne LLM** : Mistral renvoie `402 billing_no_api_budget_configured` sur cette clé → bascule Groq `qwen/qwen3.8-27b`. Palier gratuit 8000 TPM : `LLM_DELAY_MS` et retry 429 ; `describeError()` ajouté pour des logs lisibles (HTTP + message API).
- **Script** : `backend/scripts/backfill-hypothesis-id.ts` (idempotent, `--dry-run`), testé localement (0 ligne à corriger).
- **Déploiement** : non effectué — travail local uniquement, serveur de production non touché.

## 2026-12-02 — Identification du dossier déployé + documentation des indicateurs IA

- **Dépôt GitHub** : `bennoomenfaker/Plateforme-de-veille-strat-gique-augment-e-par-l-IA` (branche `main`).
- **Dossier local correspondant** : `workSpace/veille` — c'est le seul dépôt git lié à cette URL (`git remote -v`).
- **Dossier serveur** : `/srv/veille` (voir entrées de déploiement ci-dessous), exposé en `http://veille.falta.tn:8080` (frontend) et `:3000` (API).
- **Preuves** : l'arbre de `origin/main` contient `backend/`, `frontend/`, `docker-compose.yml` ; le `docker-compose.yml` local mappe `frontend: 8080:80` et `api: 3000:3000`, ce qui correspond exactement aux ports exposés.
- **`PFE_Veille_IA` n'est PAS le dossier déployé** : aucun `.git`, structure FastAPI (`app/`, `static/`), écoute sur `127.0.0.1:8000`, base sur le port `5436`. Il n'est ni versionné dans ce dépôt, ni exposé sur `veille.falta.tn`.
- **Documentation ajoutée** : `docs/COMPRENDRE_LES_INDICATEURS_IA.md` (signification réelle de `relevance_score`, `confidence_score`, `sentiment`, `hypothesis_impact` ; anomalie `hypothesis_id = null` ; différence avec le prototype).
- **Déploiement** : non effectué — le serveur `<IP_VPS_PROD>` était injoignable (ping/SSH/HTTP en timeout) le 2026-12-02.

## 2026-12-02 — Responsive navbar / mobile & demi-fenêtre

- **Fichier** : `frontend/src/components/layout/Layout.tsx` (réécrit).
- **Changement** :
  - Desktop (`lg:`) : sidebar fixe `w-56` comme avant.
  - Mobile / demi-fenêtre : sidebar masquée, barre supérieure `h-14` avec bouton hamburger, tiroir `w-64 max-w-[85vw]` + overlay, fermeture au changement de route, à `Échap`, au clic sur l'overlay ou sur la croix.
  - Accessibilité : `aria-label`, `aria-expanded`, `aria-hidden`, focus clavier conservé ; badge d'alertes non lues reporté dans la barre mobile.
  - Layout : `h-dvh`, colonne principale `flex-1 min-w-0`, `main` en `overflow-auto`.
- **Pages** : `p-8` → `p-4 sm:p-8` sur 15 conteneurs (dashboard, projets, alertes, wizard, graph, profil, analyse, organisation).
- **Vérification** : `npm run build` OK (tsc + vite, 0 erreur).
- **Déploiement** : en attente (serveur injoignable).

## 2026-11-29 — Réorganisation fiche projet

- **Fichier** : `frontend/src/pages/projects/ProjectDetailPage.tsx`
- **Changement** : réorganisation des boutons du haut de la fiche projet en deux groupes compacts :
  - `Explorer` : Arborescence, Données brutes, Données nettoyées, Enrichissement IA, Dashboard insights, Analyse stratégique.
  - `Gérer` : Modifier, Dupliquer, Clôturer/Rouvrir, Export CSV, + Nouveau projet, Vérifier pipeline IA, séparateur, Supprimer.
- **Style** : boutons densifiés (`text-xs px-2.5 py-1.5 rounded-lg`, `gap-1.5`), navigation neutre, actions destructives isolées.
- **Déploiement** : commit poussé sur `main`, frontend reconstruit sur `/srv/veille` avec `docker compose up -d --build frontend`. Asset vérifié : `index-DBY5QJ4i.js`.

## 2026-11-29 — Projet de démonstration réel : Tunisair

Projet créé dans VeilleAI pour une démo B2B réaliste (entreprise réelle, sources publiques, aucune donnée interne inventée).

- **Nom** : `Tunisair — Hub Tunisie–Afrique & veille concurrentielle`
- **ID** : `49fe150e-f389-4b45-bb9f-33eccee73da2`
- **Type de veille** : `STRATEGIC`
- **Description** : Projet de veille stratégique pour Tunisair visant à évaluer et renforcer le positionnement de Tunis comme hub aérien entre l’Europe, la Tunisie et l’Afrique subsaharienne, tout en surveillant les signaux publics de concurrence, connectivité, partenariats et expérience passager.
- **Problématique** : Comment Tunisair peut-elle renforcer son rôle de hub en Tunisie vers l’Afrique subsaharienne, en s’appuyant sur des signaux publics fiables, tout en surveillant les mouvements de concurrents comme Royal Air Maroc et Turkish Airlines, sans confondre signaux médiatiques et performances internes non publiques ?
- **Mots-clés projet** : Tunisair, hub aérien, Afrique subsaharienne, connectivité, Royal Air Maroc, Turkish Airlines.

### Cadrage

| Objectif | Axe | Hypothèses |
|---|---|---|
| Évaluer le potentiel du hub Tunisie–Afrique subsaharienne | Connectivité et réseau — Routes, fréquences, capacités et liaisons Afrique–Europe via Tunis. | H1. La demande de connectivité entre l’Europe, Tunis et l’Afrique subsaharienne crée une opportunité de hub pour Tunisair. H2. Les contraintes de capacité, de ponctualité ou de flotte peuvent limiter la crédibilité du hub tunisien. |
| Surveiller la pression concurrentielle et les partenariats | Concurrence Maghreb/Turquie — Mouvements publics de Royal Air Maroc, Turkish Airlines et autres acteurs. | H3. Royal Air Maroc renforce son avantage hub Afrique via Casablanca sur des routes et partenariats ciblés. H4. Turkish Airlines capte des flux Afrique–Europe/Asie via Istanbul au détriment des hubs maghrébins. |
| Améliorer la proposition de valeur passager et cargo | Expérience, partenariats et cargo — Services passagers, accords interline/codeshare, cargo et fiabilité perçue. | H5. Des partenariats codeshare/interline et une offre cargo ciblée améliorent la compétitivité de Tunisair en Afrique. |

### Plans de collecte

| Hypothèse | Question | Fréquence | Période | Sources RSS | Mots-clés INCLUDE | Mots-clés EXCLUDE |
|---|---|---|---|---|---|---|
| H1 | Quels signaux publics indiquent une opportunité de hub aérien entre Tunis et l’Afrique subsaharienne ? | DAILY | 2026-11-29 → 2027-11-29 | Air Journal `https://www.air-journal.fr/feed` ; Business News Tunisie `https://businessnews.com.tn/feed/` ; Webdo Tunisie `https://www.webdo.tn/fr/feed/` | Tunisair, hub aérien, Afrique subsaharienne, connectivité, route aérienne, Tunis | tourisme balnéaire, football, météo, promotion hôtelière |
| H3 | Quels mouvements publics de Royal Air Maroc, Turkish Airlines ou autres concurrents affectent le hub Tunisie–Afrique ? | WEEKLY | 2026-11-29 → 2027-11-29 | Air Journal `https://www.air-journal.fr/feed` ; Kapitalis `https://kapitalis.com/tunisie/feed/` ; African Manager `https://africanmanager.com/feed/` | Royal Air Maroc, Turkish Airlines, Casablanca, Istanbul, codeshare, hub Afrique | football, people, météo, cinéma |
| H5 | Quels signaux publics concernent les partenariats, le cargo, la ponctualité ou l’expérience passager de Tunisair ? | MONTHLY | 2026-11-29 → 2027-11-29 | Business News Tunisie `https://businessnews.com.tn/feed/` ; Webdo Tunisie `https://www.webdo.tn/fr/feed/` ; Air Journal `https://www.air-journal.fr/feed` | Tunisair, ponctualité, cargo, partenariat, expérience passager, service client | football, people, météo |

### Notes de prudence

- Projet de démonstration basé sur **sources publiques** ; ne pas présenter de performances internes Tunisair comme observées.
- Les concurrents surveillés sont des entreprises réelles : Royal Air Maroc et Turkish Airlines. L’analyse doit rester factuelle et sourcée.
- Les plans sont actifs ; la collecte automatique dépend du cron horaire et de `next_run_at`. Nettoyage et enrichissement IA restent des déclenchements manuels dans l’état actuel du produit.

## 2026-11-29 — Refonte style eco-tourism annulée

- Demande utilisateur : annuler la refonte style inspirée d’eco-tourism (fond clair importé non souhaité) et récupérer l’ancien style violet/sombre.
- Action : restauration des fichiers frontend modifiés par le commit `30e958e` à l’état `265f074` (sauf `ProjectDetailPage.tsx` conservé pour la gestion des périmètres).
- Résultat attendu : retour au style précédent VeilleAI.

## 2026-11-29 — Périmètres & projets démo

- **Données démo nettoyées** : suppression des 20 `RawItem` et du `CollectionJob` du plan `ac6bb0d1-b6ea-4b2f-a40a-ab8397647db7` (Tunisair, concurrentiel WEEKLY) pour permettre une démonstration propre.
- **Périmètres Tunisair** (`49fe150e-f389-4b45-bb9f-33eccee73da2`) ajoutés : `Afrique subsaharienne` (GEOGRAPHIC), `Maghreb / Turquie (concurrence)` (GEOGRAPHIC), `Transport aérien & hub` (SECTORAL).
- **UI Modifier projet** : ajout d’une section “Périmètres” dans le modal (ajout/suppression via `/projects/:id/perimeters` et `/perimeters/:id`).
- **Nouveau projet réel** : `Land’Or — Export agroalimentaire vers l’Afrique subsaharienne` (`c2a2c671-308f-4c48-a292-576fa113cfef`, COMMERCIAL), 3 objectifs, 3 axes, 5 hypothèses, 3 plans DAILY/WEEKLY/MONTHLY, sources RSS publiques (African Manager, Webmanagercenter, Business News, Kapitalis), périmètres géographique/sectoriel. Sources publiques uniquement ; aucune donnée interne inventée.
