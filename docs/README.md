# Documentation VeilleAI

Documentation nettoyée le 2026-12-26 (commit docs suivant `ef9c107`) et mise à jour le 2026-12-29 (CH-5 → CH-9 fusionnés en PR #30, correctif DI `5193e5e`) : le dossier ne
contient plus que les documents de référence maintenus. Les anciens rapports d'audit,
passations et prompts datés (décembre 2026) ont été supprimés ; ils restent consultables
dans l'historique Git (`git log -- docs/`), notamment avant le commit de nettoyage.

## Mise à jour du 2026-12-29 — CH-5 → CH-9 (PR #30, `main` = `dbaf4ad`)

Complément strictement limité aux chantiers CH-5 à CH-9 ; CH-0 à CH-4 inchangés
(diff vérifié sur `collection-engine/`, `auth/`, `upload/`, `storage/`).

- **CH-5** : explication des décisions de qualification (`QualificationExplainabilityService`, `GET /projects/:projectId/qualifications/:id/explain`) — scores persistés décomposés, preuves `found_*`, traçabilité humain/automatique, ambiguïtés, éligibilité à l'enrichissement. Lecture seule.
- **CH-6** : criticité P×I expliquée (`explainCriticality()`, `POST /projects/:projectId/risks/criticality-preview`, champ `criticality_explanation` dans le détail de risque). Seuils existants conservés.
- **CH-7** : orchestration par plan (`PipelineOrchestrationService`, `POST /collection-plans/:planId/orchestrate`) — traitement puis IA **uniquement sur activation explicite**, verrou anti-concurrence, idempotence, repli `FAILED_RETRYABLE`, signalement `human_review_required`.
- **CH-8** : diffusion expliquée (`GET /alertes/project/:projectId/:id/explanation`) et évaluation méthodologique descriptive (`GET /alertes/project/:projectId/methodological-evaluation`), limites explicites.
- **CH-9** : `GET /health/live` et `GET /health/ready`, migration RLS additive défensive (permissive par défaut), procédures dans [`EXPLOITATION_CH9.md`](./EXPLOITATION_CH9.md).

Correctif associé (`5193e5e`, déjà sur `main`) : enregistrement de
`ExternalIngestionService` et `ConnectedAccountsService` dans les modules de
test HTTP de collecte (`collection-retry.http.spec.ts`,
`etl-collect-route.http.spec.ts`, `connector-log-sanitization.spec.ts`).
L'erreur pré-existante « Nest can't resolve dependencies of the
CollectionController … at index [4] » (héritée de la PR #29) est résolue ;
le run `main` post-merge est vert (Backend + Frontend). Le job CI
« Intégration réelle (MinIO/ClamAV/PostgreSQL) » reste **sauté** tant que la
variable `MINIO_CI_IMAGE` n'est pas définie (image Docker Hub `minio/minio`
disparue) — comportement voulu, documenté dans `ci.yml` et
`EXPLOITATION_CH9.md`.

## Mise à jour du 2026-12-28 — post PR #8 / PR #9 (`main` = `7c4fb56`)

Le Lot 7 (métriques de qualification humaine) est vérifié conforme sur le
dernier push : dernière décision valide par document pour la référence,
historique intégralement conservé, kappa par paires d'évaluateurs sur
documents communs, endpoint d'évaluation fonctionnel. Le Lot 5 relie
explicitement un signal faible à un risque interprété par un analyste
(`Risk.source_weak_signal_id`), sans création automatique de risque.

Trois corrections P1, vérifiées sur PostgreSQL réel et par tests ciblés,
font l'objet de la PR de correction post-PR #9 : (1) le seuil de calibration
de 30 porte désormais sur les documents de référence exploitables et non sur
le total des révisions ; (2) la FK composite Risk/WeakSignal passe en
`RESTRICT` — `SET NULL` est incompatible avec `Risk.project_id` obligatoire ;
(3) `validateLinkedRefs()` contrôle chaque référence indépendamment, sans
retour anticipé sur l'insight. Voir la section 4 de
`CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` et les lignes T-6.5/T-6.6
de `ROADMAP_GLOBALE_VEILLEAI.md`. `ETAT_AVANCEMENT_VEILLEAI.md` n'est pas
modifié par cette intervention.

## Lire dans l'ordre

1. [`../README.md`](../README.md) — vue globale : objectif, fonctionnalités, architecture, démarrage.
2. [`COLLECTE_TRAITEMENT.md`](./COLLECTE_TRAITEMENT.md) — collecte (RSS/Web/PDF/API, sync incrémentale, sitemap, requêtes avancées versionnées, simulation) et extraction documentaire (PDF/DOCX/XLSX/PPTX/HTML/TXT, OCR), phases 1-2 fermées au Lot 4.
3. [`../backend/README.md`](../backend/README.md) — API NestJS : modules, pipeline, connecteurs, IA, sécurité, modèle de données.
4. [`../frontend/README.md`](../frontend/README.md) — SPA React : routes, authentification client, composants IA, design system.
5. [`../MODIFICATIONS_VEILLEAI.md`](../MODIFICATIONS_VEILLEAI.md) — journal daté des modifications (dont les Lots 1 à 4, 2026-12-26, et l'entrée du 2026-12-27).

## Références métier et architecture

| Document | Contenu |
|---|---|
| [`ETAT_AVANCEMENT_VEILLEAI.md`](./ETAT_AVANCEMENT_VEILLEAI.md) | État d'avancement : synthèse récente du 2026-12-29 en tête (CH-5 → CH-9), journal historique détaillé en dessous. |
| [`DECISIONS_ARCHITECTURE_VEILLEAI.md`](./DECISIONS_ARCHITECTURE_VEILLEAI.md) | Décisions d'architecture (ADR). |
| [`ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`](./ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md) | Architecture fonctionnelle et technique cible. |
| [`FONCTIONNEL_VEILLEAI.md`](./FONCTIONNEL_VEILLEAI.md) | Documentation fonctionnelle (état réel, datée 2026-12-05, mise à jour Lot 3 du 2026-12-15). |
| [`ROADMAP_GLOBALE_VEILLEAI.md`](./ROADMAP_GLOBALE_VEILLEAI.md) | Roadmap globale : point d'étape du 2026-12-29 (CH-5 → CH-9) et prochaine séquence (lot réel, CRAAP contenu, PipelineRun persistant). |
| [`EXPLOITATION_CH9.md`](./EXPLOITATION_CH9.md) | Exploitation CH-9 : healthchecks, sauvegarde/restauration, RLS défensive, secrets, observabilité, checklist production. |
| [`METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`](./METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md) | Cadre méthodologique d'analyse de l'information. |
| [`CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md`](./CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md) | Convention d'étiquetage et d'évaluation (« le LLM propose, le backend vérifie, l'analyste valide »). |
| [`COMPRENDRE_LES_INDICATEURS_IA.md`](./COMPRENDRE_LES_INDICATEURS_IA.md) | Signification réelle des scores LLM (pertinence, confiance, sentiment, impact). |
| [`CORPUS_QUALIFIE_CLASSIFICATION.md`](./CORPUS_QUALIFIE_CLASSIFICATION.md) | Corpus qualifié : parcours analyste et API de classification. |
| [`VALIDATION_HUMAINE_REVIEW.md`](./VALIDATION_HUMAINE_REVIEW.md) | Validation humaine des documents `REVIEW` (modèle append-only). |
| [`LOT8_VALIDATION_ET_EVALUATION.md`](./LOT8_VALIDATION_ET_EVALUATION.md) | Chronologie transversale des validations et métriques sans corpus annoté inventé. |
| [`LOT9_TESTS_E2E_ET_HARMONISATION.md`](./LOT9_TESTS_E2E_ET_HARMONISATION.md) | Tests HTTP exécutés, matrice de couverture et limite liée au brief §12 absent. |
| [`API_CRAAP_V1.md`](./API_CRAAP_V1.md) | API d'évaluation CRAAP V1 (référencée par `frontend/src/services/craapService.ts`). |
| [`INTEGRATION_MINIO.md`](./INTEGRATION_MINIO.md) | Stockage centralisé MinIO des documents. |
| [`INTEGRATION_PLAYWRIGHT.md`](./INTEGRATION_PLAYWRIGHT.md) | Collecte des sites rendus en JavaScript (référencée par `backend/src/common/browser-safety.ts`). |
| [`ANALYSE_AUDIT_LOT1.md`](./ANALYSE_AUDIT_LOT1.md) | Phase d'analyse — audit de l'existant (matrice) et architecture analytique cible, plan des lots 2 à 9. |

Les trois fiches projet `.txt` de ce dossier (cadrage PFE) sont conservées hors périmètre
Markdown.
