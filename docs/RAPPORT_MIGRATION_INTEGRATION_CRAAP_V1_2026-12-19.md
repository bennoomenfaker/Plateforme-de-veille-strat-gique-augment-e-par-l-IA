# Rapport — migration PostgreSQL et intégration frontend CRAAP V1

Date : 2026-12-19. Aucun résultat n'est déclaré sans avoir été observé.

## 1. État initial du dépôt

- Branche `main`, dernier commit `5c87527`, aucun commit effectué dans ce lot.
- `git status --short` : 64 entrées avant travaux, 67 après.
  - suivis modifiés : `README.md`, `backend/prisma/schema.prisma`,
    `backend/src/qualification/qualification.module.ts`, `frontend/src/App.tsx`,
    `frontend/src/pages/projects/ProjectDetailPage.tsx` ;
  - 21 documents supprimés (état antérieur, non restaurés) ;
  - non suivis préexistants : `backend/src/qualification/craap/`, les deux
    migrations CRAAP, `backend/uploads/`, les documents CRAAP, les composants,
    pages, services, types et utilitaires CRAAP, `frontend/scripts/`.
- Toutes les modifications locales préexistantes ont été préservées.

## 2. Fichiers modifiés et nouveaux fichiers de ce lot

| Type | Fichier |
|---|---|
| nouveau | `backend/src/qualification/craap/__tests__/craap.postgres.spec.ts` |
| nouveau | `frontend/src/services/craapMapper.ts` |
| nouveau | `frontend/src/services/craapMockService.ts` |
| réécrit | `frontend/src/services/craapService.ts` (API réelle, mocks retirés du parcours normal) |
| modifié | `frontend/src/types/craap.ts` (22 `MonitoringType`, brouillon de correction) |
| modifié | `frontend/src/utils/craap.ts` (22 libellés, `qualificationId` du brouillon) |
| modifié | `frontend/src/components/craap/CraapReviewForm.tsx` (écriture réelle) |
| modifié | `frontend/src/pages/projects/ProjectCraapPage.tsx` (API réelle) |
| modifié | `frontend/src/pages/projects/ProjectCraapDetailPage.tsx` (API réelle, D18, diagnostics C2) |
| modifié | `frontend/scripts/craap-ui-check.mjs` (38 contrôles) |
| modifié | `frontend/src/services/craapMocks.ts` (`qualificationId` du brouillon de test) |
| modifié | `frontend/src/App.tsx` (commentaire de route) |
| nouveau | ce rapport |

## 3. État initial des migrations

Base inspectée avant toute modification :

- `20261218120000_p4a2_craap_v1` : **appliquée** (enregistrée dans
  `_prisma_migrations`).
- Table `CraapEvaluation` : complète, avec CHECK statut/score, justification non
  vide, FK composites `(project_id, processed_item_id)` et
  `(project_id, processed_item_id, qualification_id)`, index unique
  `(project_id, processed_item_id, input_fingerprint)`.
- `config_snapshot_v2` : **absente**.
- CHECK C4 `relevance_known_requires_qualification` : **absent**.
- Données : 0 évaluation, 0 review.

## 4. Base réellement ciblée (sans secret)

- Type : conteneur Docker local de développement `veille-db-1`.
- Moteur : PostgreSQL 15 (image `postgres:15-alpine`).
- Hôte vu depuis la machine : `127.0.0.1:5434` ; réseau interne Compose : `db:5432`.
- Base : `veille_db`, schéma `public`, utilisateur `eya` (mot de passe non
  affiché).
- Identification : service `db` de `docker-compose.yml` du projet ; aucune
  connexion distante, aucun SSH, aucun environnement de production.
- Base de test isolée créée pour les tests d'intégration : `veille_craap_test`
  (même conteneur local, migrée séparément, données de test uniquement).

## 5. Migrations appliquées

1. Sauvegarde non destructive avant application :
   `pg_dump -Fc` de `veille_db` → `/tmp/craap_backup/veille_pre_craap_v2.dump`
   (266 375 octets).
2. Vérification des migrations en attente : une seule,
   `20261219120000_craap_snapshot_v2_c4` (aucune migration étrangère).
3. Vérification C4 sur les données : 0 évaluation, donc aucune ligne violant le
   CHECK.
4. Application : `npx prisma migrate deploy` → « All migrations have been
   successfully applied ».
5. Vérification après application :
   - `config_snapshot_v2` existe en `jsonb` ; `config_snapshot` conservée ;
   - contrainte `CraapEvaluation_relevance_known_requires_qualification`
     présente ;
   - 0 évaluation / 0 review : aucune ligne historique réécrite ;
   - `prisma migrate status` → « Database schema is up to date! » ;
   - même vérification sur la base isolée `veille_craap_test` : 20 migrations
     appliquées.
6. Base de test isolée créée par `CREATE DATABASE veille_craap_test` puis
   `prisma migrate deploy`. Aucune donnée de développement n'y est copiée.

## 6. Vérifications PostgreSQL réellement exécutées

Suite `craap.postgres.spec.ts` sur `veille_craap_test` : **18/18 tests verts**.

| Vérification | Test |
|---|---|
| structure `config_snapshot_v2` + `config_snapshot` | ✓ |
| CHECK C4, FK composite de qualification, unicité d'empreinte présentes | ✓ |
| CHECK C4 refuse `relevance KNOWN` sans qualification (erreur base réelle) | ✓ |
| FK composite refuse une qualification d'un autre document | ✓ |
| CHECK statut/score refuse `UNKNOWN` avec score | ✓ |
| unicité `(project, item, fingerprint)` refuse un doublon | ✓ |
| snapshot V2 persisté, `config_snapshot` jamais écrite, empreinte `rule:sha256:` | ✓ |
| idempotence : même payload → une seule ligne | ✓ |
| deux créations concurrentes → une seule création | ✓ |
| verrou advisory : création bloquée tant que le verrou est tenu, puis aboutie | ✓ |
| qualification remplacée → `409` | ✓ |
| pertinence historique conservée après requalification (D18) | ✓ |
| ancrages vérifiés contre le contenu réel ; citation inventée → `400` | ✓ |
| permissions : `LECTEUR` → `403`, `EQUIPE_VEILLE` → `403` sur review, `MANAGER` → OK | ✓ |
| chaîne `A → B → C`, `C` effective, reviews sur `A` refusées (`409`), 3 évaluations intactes | ✓ |
| atomicité : correction invalide → `400`, aucune évaluation ni review créée | ✓ |
| rejeu de correction identique sans doublon, payload différent → `409` | ✓ |
| document d'un autre projet → `404` | ✓ |

Les tests sont ignorés sans variable `CRAAP_TEST_DATABASE_URL`
(`18 skipped`) : la CI standard reste verte sans base.

## 7. Endpoints API intégrés au frontend

Consommés par `frontend/src/services/craapService.ts`, sans route inventée :

- `GET /projects/:projectId/craap/documents/:processedItemId/evaluations`
- `GET /projects/:projectId/craap/documents/:processedItemId/evaluations/latest`
- `GET /projects/:projectId/craap/documents/:processedItemId/effective`
- `GET /projects/:projectId/craap/evaluations/:evaluationId`
- `POST /projects/:projectId/craap/evaluations/:evaluationId/reviews`
- routes existantes : `GET /projects/:projectId/processed-items`,
  `GET /processed-items/:id`, `GET /projects/:projectId`,
  `GET /projects/:projectId/processed-items/:processedItemId/qualification`.

Limite : `POST .../evaluations` n'a pas d'interface de création ; la création
d'évaluations reste côté backend/moteur.

## 8. Pages et composants frontend intégrés

- `ProjectCraapPage` : liste réelle des documents évalués du projet, état
  effectif réel, compteurs, filtres état et type de veille.
- `ProjectCraapDetailPage` : document, évaluations successives, bannière d'état
  effectif, diagnostics C2 (`resolutionIssue`, `resolutionDetail`,
  `supersededEdges`), bloc D18 (pertinence enregistrée vs qualification
  actuelle), détail des cinq dimensions, formulaire d'action humaine.
- `CraapReviewForm` : `VALIDATED`, `REJECTED`, `CORRECTED` réellement envoyés ;
  erreurs HTTP 400/403/404/409 affichées avec message ; succès affiché
  seulement après réponse du serveur ; clause C4 explicite.
- `craapMapper.ts` : conversion snake_case → camelCase, `null`/`UNKNOWN`/
  `NOT_APPLICABLE` préservés, erreur explicite sur champ obligatoire absent.

## 9. Mocks restants et leur usage

- `frontend/src/services/craapMocks.ts` : jeux de données de test.
- `frontend/src/services/craapMockService.ts` : service mocké, importé
  uniquement par `scripts/craap-ui-check.mjs`.
- Aucune page ni composant n'importe ces modules. `CRAAP_MODE_MOCK = false`.

## 10. Résultats exacts des tests

| Commande | Résultat observé |
|---|---|
| `cd backend && npx tsc --noEmit -p tsconfig.json` | 0 erreur |
| 8 suites Jest CRAAP (sans base) | 8 suites vertes, **153 tests passés**, 0 échec |
| 9e suite `craap.postgres.spec.ts` sans variable | 18 skipped, aucun échec |
| `CRAAP_TEST_DATABASE_URL=… npx jest … craap.postgres.spec.ts` | **18/18 passés** |
| `cd backend && npx prisma migrate status` (base de test) | « Database schema is up to date! » |
| `cd frontend && npx tsc --noEmit -p tsconfig.json` | 0 erreur |
| `cd frontend && node scripts/craap-ui-check.mjs` | **38/38** contrôles passés |
| `cd frontend && npx eslint` (8 fichiers CRAAP modifiés) | 0 erreur, 0 avertissement |
| `cd frontend && npm run build` | succès (852 modules, `dist/` généré) |

Nouveaux contrôles frontend : mapper DTO (3), 22 `MonitoringType` comparés à
l'enum Prisma, erreurs API 400/403/404/409 et réseau, formulaire branché sur
l'API.

## 11. Limites restantes

1. Aucun test E2E navigateur n'a été exécuté (pas de scénario Playwright CRAAP
   réel) : le parcours Projet → Document → Évaluation → Validation → Historique
   → Correction n'est pas vérifié de bout en bout.
2. La liste CRAAP examine les 20 documents traités les plus récents du projet et
   effectue 2 requêtes par document : pas de pagination d'ensemble ni de route
   d'agrégation.
3. `useOrgRole` s'appuie sur le rôle d'organisation : un propriétaire de projet
   sans rôle d'organisation ne voit pas le formulaire (le backend
   l'autoriserait). Le refus est visible et sans effet de bord.
4. `POST .../evaluations` et `GET .../signals` sont exposés côté client mais
   sans écran dédié.
5. Les tests PostgreSQL ne sont pas branchés dans un runner CI ; ils exigent une
   base isolée et `CRAAP_TEST_DATABASE_URL`.

## 12. État final de Git

- Aucun commit, aucun push, aucun `git add`.
- 64 entrées avant travaux, 67 après ; fichiers préexistants non liés
  inchangés (dont les 21 documents supprimés et `backend/uploads/`).
- Base `veille_db` migrée ; base `veille_craap_test` créée pour les tests ;
  sauvegarde dans `/tmp/craap_backup/`.

## 13. Verdict final

**COMPLET AVEC LIMITES DE VALIDATION.**

Backend, migration et tests PostgreSQL réels validés ; frontend branché sur
l'API réelle et build de production réussi. Les tests E2E navigateur et la
pagination d'ensemble de la liste ne sont pas exécutés ou pas livrés.
