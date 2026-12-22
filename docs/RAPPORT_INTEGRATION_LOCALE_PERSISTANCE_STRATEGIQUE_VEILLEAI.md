# Rapport — Intégration locale de la persistance stratégique VeilleAI

Date : 22 décembre 2026
Périmètre : environnement local de développement uniquement.
Référence : `docs/RAPPORT_RECETTE_PERSISTANCE_STRATEGIQUE_VEILLEAI.md` (verdict précédent : VALIDÉ AVEC RÉSERVES).

## 1. État Git initial

- Branche : `main`.
- Dernier commit : `a7f98e8` — `feat(craap): integrate CRAAP evaluation into processed items`.
- 99 entrées non commitées : 20 modifiées, 21 supprimées, 58 non suivies.
- Index vide (`git diff --cached --stat` sans sortie).
- Aucun fichier `.env` modifié.
- Aucune commande `git reset`, `clean`, `checkout`, `stash`, `rebase`, `add .` exécutée.

Fichiers de la fonctionnalité stratégique identifiés après examen des diffs :

- Non suivis : `backend/prisma/migrations/20261222120000_strategic_insights/`, `backend/src/insight-engine/strategic-insight.service.ts`, `backend/src/insight-engine/__tests__/`, `frontend/src/components/StrategicInsightsPanel.tsx`, `frontend/scripts/strategic-insights-ui-check.mjs`.
- Modifiés : `backend/prisma/schema.prisma`, `backend/src/insight-engine/insight-engine.controller.ts`, `backend/src/insight-engine/insight-engine.module.ts`, `frontend/src/services/api.ts`, `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx`, `frontend/src/pages/dashboard/DashboardPage.tsx`.
- Documentation : `docs/ROADMAP_GLOBALE_VEILLEAI.md` (modifié), `docs/RAPPORT_PERSISTANCE_STRATEGIQUE_VEILLEAI.md`, `docs/RAPPORT_RECETTE_PERSISTANCE_STRATEGIQUE_VEILLEAI.md` (non suivis).

## 2. Inventaire Docker initial

| Élément | Valeur |
|---|---|
| Conteneur base locale | `veille-db-1` — image `postgres:15-alpine`, port `127.0.0.1:5434 → 5432` |
| Volume base | `veille_veille_pgdata` |
| Conteneur API | `veille-api-1` — image `94a5c0328c54`, port `3000` |
| Volume API | aucun (code copié dans l'image) |
| Autres services | `veille-minio` (ports 9100/9101), `veille-ollama-1` (non exposé) |
| Frontend | aucun conteneur, aucun processus en écoute |
| Base | `veille_db`, utilisateur `eya` |
| Commande de démarrage API | `sh -c "npx prisma migrate deploy && node dist/main"` |
| Réseau | `veille_net` (externe) |

Images préexistantes : `veille-api:latest` (`c508aa6e01b2`), `veille-api:candidate` (`3eb80165c150`), `veille-frontend:latest` (`243afb2c0568`, 18/12/2026).

## 3. Base ciblée et sauvegarde

- Base ciblée : `veille_db` dans `veille-db-1`, base locale de développement.
- État avant migration : 20 migrations, 0 en échec, colonnes stratégiques absentes.
- Données avant migration : 26 insights, 5 projets, 5 Evidence, 1 HypothesisEvaluation, 26 EnrichedItem, 0 `raw_response.strategic`.
- Espace disque : 199 Go libres.

Sauvegarde :

- Fichier : `scripts/backup/veille_db_avant_migration_strategique_2026-12-22.dump`.
- Format : personnalisé (`pg_dump -Fc`), exécuté dans le conteneur `veille-db-1`. Aucun mot de passe sur la ligne de commande.
- Taille : 261 Ko. Entrées TOC : 324.
- `pg_restore --list` : lisible.
- Empreinte SHA-256 : `788d42ede9be3067d28c47f5458ccdad47183575de67fc2a97788ec26a0adda5`.

## 4. Vérification de la restaurabilité

- Restauration dans un conteneur PostgreSQL jetable isolé (`veille-strategic-restore-test-db`, base `veille_restore_test`, port 5438).
- `pg_restore --exit-on-error` : code de sortie 0.
- Résultat : 26 insights, 5 projets, 5 Evidence, 1 HypothesisEvaluation, 20 migrations, 26 EnrichedItem.
- Conteneur de test supprimé ensuite. Base locale non touchée.

## 5. Résultat de la migration

- Commande : `npx prisma migrate deploy` depuis `backend/`, `DATABASE_URL` reconstruite depuis `backend/.env` avec l'hôte remplacé par `127.0.0.1:5434`.
- Migration appliquée : `20261222120000_strategic_insights`.
- Total : 21 migrations, 0 en échec. `prisma migrate status` : base à jour.
- `prisma migrate diff` base ↔ schéma : « No difference detected ».

Structure ajoutée :

- Enums : `StrategicCategory` (OPPORTUNITY, THREAT, RISK, ADVANTAGE), `InsightStatus` (PROPOSED, VALIDATED, REJECTED).
- Colonnes `Insight` : `analysis_version`, `category`, `dedup_key`, `origin`, `source_enriched_item_id`, `status`.
- Tables : `InsightEvidence` (0 ligne), `InsightHypothesisEvaluation` (0 ligne).

## 6. Contrôle des 26 insights

| Donnée | Avant | Après |
|---|---|---|
| Insight | 26 | 26 |
| Project | 5 | 5 |
| Evidence | 5 | 5 |
| HypothesisEvaluation | 1 | 1 |
| EnrichedItem | 26 | 26 |
| Insight orphelin | 0 | 0 |
| `raw_response.strategic` | 0 | 0 |

Aucun backfill effectué.

## 7. Vérification des contraintes SQL

- FK composites `(project_id, id)` vers `Insight`, `Evidence`, `HypothesisEvaluation` :
  - `InsightEvidence` → `Insight` : `ON DELETE CASCADE` ; → `Evidence` : `ON DELETE RESTRICT`.
  - `InsightHypothesisEvaluation` → `Insight` : `ON DELETE CASCADE` ; → `HypothesisEvaluation` : `ON DELETE RESTRICT`.
  - `Insight` → `Project` : `ON DELETE CASCADE`.
- Unicités : `Insight(project_id, dedup_key)`, `Insight(project_id, id)`, `Evidence(project_id, id)`, `HypothesisEvaluation(project_id, id)`.
- Index `Insight(project_id, category, status)` présent.
- Renommages d'index historiques : 3, colonnes et types btree identiques.
- Référentiel Prisma : aucune différence avec la base.

## 8. Reconstruction et redémarrage API

- `docker compose build api` : réussi.
- `docker compose up -d --no-deps api` : seul `veille-api-1` recréé.
- `veille-db-1`, `veille-minio`, `veille-ollama-1` et les volumes non touchés. Aucun `docker compose down`.
- Démarrage : `No pending migrations to apply`, aucune erreur dans les logs.
- Routes stratégiques publiées : `POST /insight-engine/strategic/generate/:projectId`, `GET /insight-engine/strategic/:projectId`, `GET /insight-engine/strategic/:projectId/:insightId`.
- Frontend : autorisation obtenue pour reconstruire l'image et démarrer le service. `docker compose build frontend` puis `docker compose up -d --no-deps frontend` : `veille-frontend-1` créé, port 8080, proxy `/api` vers l'API.

## 9. Tests des trois endpoints

API réelle (`http://127.0.0.1:3000`) sur la base locale migrée. Jeton de session local signé avec le secret du conteneur pour l'utilisateur propriétaire du projet `78232924`.

| Test | Résultat |
|---|---|
| GET liste sans jeton | 401 |
| GET liste avec jeton | 200 `{"data":[],"total":0,"page":1,"limit":20,"totalPages":0}` |
| GET avec `category`, `status`, `page`, `limit` | 200 |
| GET projet inexistant | 404 |
| GET projet non autorisé | 403 |
| GET insight inconnu | 404 |
| POST generate sans jeton | 401 |
| POST generate projet autorisé | 201 `{"enriched_scanned":25,"created":0,"skipped_no_strategic":25,...}` |
| POST generate projet non autorisé | 403 |

Les 26 insights historiques restent accessibles : `GET /insight-engine/insights/78232924-...` renvoie 200 avec les données.

## 10. Parcours Chrome authentifié

Outil : Playwright 1.61.0 (déjà présent dans `backend/node_modules`), Chromium déjà en cache. Aucune installation.
Session : cookies `va_at` (HttpOnly) et `va_csrf` posés dans le contexte du navigateur. Le formulaire de connexion n'a pas été exercé. Aucun mot de passe saisi ni enregistré.

### Scénario 1 — données réelles du projet `78232924`

| Étape | Résultat |
|---|---|
| Ouverture de VeilleAI | HTTP 200, titre « VeilleAI » |
| Accès au dashboard des insights | page chargée, utilisateur « Test Local » reconnu |
| Onglet « Synthèse stratégique » | panneau affiché |
| Affichage initial | « Aucun insight stratégique persisté. » |
| Filtres de catégorie | 5/5 présents : Toutes, Opportunité, Menace, Risque, Avantage ; 4 clics sans erreur |
| Filtre de statut | Tous statuts, Proposé, Validé, Rejeté ; clics sans erreur |
| Pagination | non affichée : 0 insight, donc 0 page |
| Détail d'un insight | non exécuté : aucune donnée stratégique |
| Bouton de génération | `POST 201`, `created: 0`, `skipped_no_strategic: 25` |
| Compteurs après génération | « Génération terminée : 0 créé(s), 0 déjà présent(s), 0 rejeté(s) sans preuve, 0 rejeté(s) relation invalide. » |
| Changement de projet | état remis à zéro, aucun message ni détail résiduel |
| Appels API stratégiques | tous en 200 ou 201 |
| Erreurs JavaScript de page | 0 |

### Changement de projet avec deux projets du même propriétaire

- État posé sur le projet A : filtre « Menace », statut « Validé », message de génération affiché.
- Passage au projet B : message résiduel 0, détail résiduel 0, « Toutes » actif, « Menace » inactif, « Tous statuts » actif.
- Retour au projet A : message absent après remontage.
- 0 erreur JavaScript, aucun appel API en échec.

### Scénario 2 — projet de démonstration dédié `7c033fd5-f39e-451e-b986-a062693828b1`

Projet créé par l'API `POST /projects`. Données fictives ajoutées uniquement dans ce projet : 25 insights stratégiques, 1 EnrichedItem technique, 3 Evidence, 1 HypothesisEvaluation, 3 liens InsightEvidence, 1 lien InsightHypothesisEvaluation. Les 5 projets réels et les 26 insights historiques ne sont pas modifiés.

| Étape | Résultat |
|---|---|
| Liste initiale | 20 lignes, pagination « Précédent — Page 1 / 2 — Suivant » |
| Unicité page 1 | 20 titres distincts |
| Page 2 | 5 lignes, 0 doublon avec la page 1 |
| Retour page 1 | « Page 1 / 2 » |
| Filtre Opportunité | 7 lignes, pagination masquée |
| Filtre Menace | 6 lignes |
| Filtre Menace + Validé | 0 ligne |
| Retour Toutes + Tous statuts | 20 lignes, page 1 / 2 |
| Détail de l'insight n°1 | catégorie Opportunité, statut Proposé, date de persistance, mention « Aucun score global » |
| Preuves | 3 preuves : citation, polarité (SUPPORT, SUPPORT, NEUTRAL), 3 liens « Ouvrir la source » |
| Hypothèses QCV | « Supportée · QCV 0.72 · 3 preuve(s) exploitable(s) · 2 source(s) indép. · Motif : SUPPORTED » |
| Erreurs JavaScript | 0 page, 0 console |
| Appels API en échec | aucun |

Remarque : le compteur « Insights IA » du bandeau compte les éléments enrichis (`total_enriched`), pas les insights stratégiques. Le compteur affiché pour le projet de démonstration (1) est donc cohérent.

## 11. Résultats des tests de non-régression

| Contrôle | Résultat |
|---|---|
| `strategic-insight.service.spec.ts` + `strategic-insight.controller.spec.ts` | réussis |
| `insight-engine` (7 suites) | 5 suites réussies, 2 ignorées (PostgreSQL et HTTP, sans URL isolée) — 23 tests réussis, 13 ignorés, 36 au total |
| `qualification` + `evidence` (`--runInBand`) | 32 suites réussies, 1 ignorée — 347 tests réussis, 24 ignorés, 371 au total, 0 échec |
| TypeScript backend (`tsc --noEmit`) | 0 erreur |
| Build NestJS | réussi |
| TypeScript frontend (`tsc -b`) | 0 erreur |
| Build Vite | réussi (avertissement de taille de chunk, sans erreur) |
| Contrôles UI stratégiques | 6/6 réussis |

Observation : le même lot `qualification` + `evidence` lancé en parallèle a produit 17 échecs sur `project-configuration.http.spec.ts`. Relancé seul : 17/17 réussis. Relancé en série : 0 échec. Ces échecs viennent de l'exécution parallèle, pas de la fonctionnalité stratégique.

## 12. État Git final

- Branche `main`, dernier commit toujours `a7f98e8`.
- 100 entrées non commitées : 99 initiales plus la sauvegarde `scripts/backup/veille_db_avant_migration_strategique_2026-12-22.dump`.
- Index vide. Aucun commit, aucun push.

## 13. Fichiers candidats au commit

Fonctionnalité stratégique (à ajouter fichier par fichier) :

- `backend/prisma/migrations/20261222120000_strategic_insights/migration.sql`
- `backend/prisma/schema.prisma`
- `backend/src/insight-engine/strategic-insight.service.ts`
- `backend/src/insight-engine/__tests__/strategic-insight.service.spec.ts`
- `backend/src/insight-engine/__tests__/strategic-insight.controller.spec.ts`
- `backend/src/insight-engine/__tests__/strategic-insight.postgres.spec.ts`
- `backend/src/insight-engine/__tests__/strategic-insight.http.spec.ts`
- `backend/src/insight-engine/insight-engine.controller.ts`
- `backend/src/insight-engine/insight-engine.module.ts`
- `frontend/src/components/StrategicInsightsPanel.tsx`
- `frontend/scripts/strategic-insights-ui-check.mjs`
- `frontend/src/services/api.ts`
- `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx`
- `frontend/src/pages/dashboard/DashboardPage.tsx`
- `docs/ROADMAP_GLOBALE_VEILLEAI.md` (à relire : 93 lignes ajoutées, dont du contenu antérieur)
- `docs/RAPPORT_PERSISTANCE_STRATEGIQUE_VEILLEAI.md`
- `docs/RAPPORT_RECETTE_PERSISTANCE_STRATEGIQUE_VEILLEAI.md`
- `docs/RAPPORT_INTEGRATION_LOCALE_PERSISTANCE_STRATEGIQUE_VEILLEAI.md`

À exclure : `scripts/backup/*.dump`, `backend/uploads/`, `frontend/dist`, les 99 modifications préexistantes restantes, les `.env`.

## 14. Limites et anomalies

1. **Connexion par formulaire non exercée.** La session a été établie par cookies injectés. Le parcours authentifié complet via l'écran de connexion reste à faire avec un mot de passe réel.
2. **Données stratégiques de démonstration.** Le scénario 2 repose sur des données fictives dans un projet dédié. Nettoyage effectué après accord : projet de démonstration supprimé, avec ses 25 insights, 3 preuves, 1 évaluation d'hypothèse, 1 élément enrichi technique et 4 liens. Base revenue à 5 projets, 26 insights, 5 Evidence, 1 HypothesisEvaluation.
3. **Résidus d'un test parallèle.** Le premier lancement du lot `qualification` + `evidence` avait laissé des fixtures `t513` : 2 projets, 1 organisation, 3 utilisateurs, 1 adhésion. Nettoyage effectué après accord. Plus aucun résidu `t513`.
4. **Specs PostgreSQL et HTTP stratégiques ignorées.** `strategic-insight.postgres.spec.ts` et `strategic-insight.http.spec.ts` demandent `STRATEGIC_TEST_DATABASE_URL` et une base isolée. Non relancées ici ; elles l'ont été pendant la recette précédente.
5. **Échec non déterministe en parallèle.** `project-configuration.http.spec.ts` échoue quand tout le lot tourne en parallèle. Problème antérieur, hors fonctionnalité stratégique.
6. **Images et conteneur frontend.** `veille-api:latest` et `veille-frontend:latest` réécrites localement. `veille-frontend-1` a été créé et tourne sur le port 8080.
7. **Sauvegarde non suivie.** Le fichier `.dump` apparaît dans `git status`. À ne pas committer.
8. **Affichage local d'identifiants.** Lors de `prisma migrate diff`, l'outil a affiché une fois l'URL complète de la base locale dans la sortie du terminal. Aucune écriture dans un fichier, aucun commit. Rotation du mot de passe local possible par précaution.
9. **Volume de navigation.** La génération parcourt tous les enrichissements par lots. Aucun test de performance n'a été fait.

## Verdict

**INTÉGRATION LOCALE VALIDÉE AVEC RÉSERVES**

Validé : migration locale, conservation des 26 insights, contraintes SQL, reconstruction de l'API, trois endpoints, affichage vide, filtres, pagination, détail avec preuves et évaluations QCV, isolation entre projets, builds et tests.

Réserves : connexion par formulaire non exercée, specs PostgreSQL et HTTP stratégiques non relancées dans cette session.
