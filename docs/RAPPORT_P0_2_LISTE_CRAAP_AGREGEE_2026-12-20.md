# Rapport P0.2 — Liste CRAAP agrégée et paginée

Date : 2026-12-20. Périmètre exclusif : P0.2 (fin du N+1 de la liste CRAAP).
Aucun commit, aucun push, aucun `.env` modifié, aucune migration ajoutée.

## 1. État initial (travail OpenCode)

OpenCode avait laissé un travail partiel et incohérent :

- Backend : route `GET /projects/:projectId/craap/evaluations` ajoutée dans
  `craap.controller.ts` ; `listProjectEvaluations` ajoutée dans
  `craap.service.ts` ; types `CraapProjectEvaluationListRow/Result/Options`
  dans `craap.types.ts`. La pagination était faite en mémoire après chargement
  de **toutes** les évaluations et de **toutes** les reviews du projet.
  Le contrôleur ne compilait pas : `TS1016` (paramètre obligatoire après un
  paramètre optionnel).
- Frontend : types `CraapProjectEvaluationRowDto`, `CraapProjectEvaluationListDto`,
  `CraapListResult` et mapper `mapCraapListResponse` créés, mais **jamais
  utilisés** : `craapService.listEvaluations` appelait toujours l'ancien
  parcours N+1 (`processed-items` + `latest` + `effective` par document).
- `ProjectCraapPage.tsx` : toujours sur l'ancien contrat, compteurs calculés
  sur la page courante, aucune pagination.
- Aucun test backend ni contrôle frontend sur la nouvelle route.

## 2. Travail complété

### Backend

- `craap.controller.ts` : signature corrigée (`@Request()` avant les
  paramètres optionnels), validation `state` / `monitoring_type` conservée.
- `craap.service.ts` : `listProjectEvaluations` réécrite. Pagination, tri et
  filtre d'état exécutés par PostgreSQL, deux requêtes SQL par page, dans une
  transaction `RepeatableRead` (page et compteurs cohérents entre eux).
  Compteurs `counts` calculés sur tous les documents évalués du projet, avant
  le filtre d'état ; `total` = nombre de lignes du filtre.
  `monitoring_type` incohérent avec le projet → liste vide, sans requête.
  `page`/`limit` normalisés (`min 1`, `limit` plafonné à 100).
- Aucune règle CRAAP, QCV, RBAC, qualification ou review modifiée.

### Frontend

- `craapService.listEvaluations` appelle la route agrégée et renvoie
  `CraapListResult` (mapping par `mapCraapListResponse`). Suppression du
  parcours N+1 et de l'helper de concurrence.
- `ProjectCraapPage.tsx` : pagination serveur (`page` dans la clé React Query),
  compteurs issus du serveur, filtres serveur, retour page 1 à chaque
  changement de filtre, boutons Précédent/Suivant, total affiché, états
  chargement / erreur / liste vide conservés.
- `craapMockService.ts` : même contrat (compteurs globaux + pagination),
  toujours réservé aux tests (`CRAAP_MODE_MOCK = false`).

### Tests

- `craap.controller.spec.ts` : 4 tests (délégation des paramètres, filtres
  absents, valeurs invalides, UUID invalide).
- `craap.postgres.spec.ts` : 6 tests sur base isolée (pagination multi-pages,
  compteurs globaux, filtre d'état, dernière review, isolation projet, RBAC,
  paramètres invalides).
- `scripts/craap-ui-check.mjs` : contrôles mock/mapper pagination.

## 3. Fichiers modifiés

- `backend/src/qualification/craap/craap.service.ts`
- `backend/src/qualification/craap/craap.controller.ts`
- `backend/src/qualification/craap/craap.types.ts` (types P0.2, issus d'OpenCode)
- `backend/src/qualification/craap/__tests__/craap.controller.spec.ts`
- `backend/src/qualification/craap/__tests__/craap.postgres.spec.ts`
- `frontend/src/services/craapService.ts`
- `frontend/src/services/craapMapper.ts` (mapper P0.2, issu d'OpenCode)
- `frontend/src/services/craapMockService.ts`
- `frontend/src/types/craap.ts` (types P0.2, issus d'OpenCode)
- `frontend/src/pages/projects/ProjectCraapPage.tsx`
- `frontend/scripts/craap-ui-check.mjs`
- `docs/API_CRAAP_V1.md`, `docs/TESTS_CRAAP_V1.md`, ce rapport

## 4. Contrat API final

`GET /projects/:projectId/craap/evaluations?page&limit&state&monitoring_type`

```json
{
  "data": [{
    "id": "uuid", "title": "…|null", "source_name": "…|null",
    "published_at": "ISO|null", "monitoring_type": "TECHNOLOGICAL",
    "evaluation_id": "uuid", "evaluated_at": "ISO",
    "effective_state": "NO_REVIEWS|VALIDATED|REJECTED|CORRECTED"
  }],
  "total": 0, "page": 1, "limit": 20, "totalPages": 0,
  "counts": { "NO_REVIEWS": 0, "VALIDATED": 0, "REJECTED": 0, "CORRECTED": 0 },
  "project_name": "…", "monitoring_type": "TECHNOLOGICAL"
}
```

`400` si `state` ou `monitoring_type` est inconnu, si `projectId` n'est pas un
UUID, ou sans JWT (`401`). Les routes de détail, de reviews et d'écriture sont
inchangées.

## 5. Stratégie Prisma / SQL

Deux requêtes SQL par page, dans une transaction `RepeatableRead` :

1. page courante : `DISTINCT ON (processed_item_id)` sur `CraapEvaluation`
   (dernière évaluation) et sur `CraapEvaluationReview` (dernière action),
   jointure sur `ProcessedItem` du projet, `WHERE` sur l'état, `ORDER BY
   created_at DESC, id DESC`, `LIMIT/OFFSET` ;
2. compteurs : mêmes CTE, `GROUP BY` sur l'état effectif.

Aucune boucle, aucune requête par document.

## 6. Requêtes avant / après

Pour une page de N documents (N = 20 auparavant) :

- avant : 1 `GET projects/:id` + 1 `GET processed-items` + 2 × N (latest et
  effective) = **42 requêtes HTTP**, et N × 2 évaluations lues par le serveur.
- après : **1 requête HTTP** par page, 2 requêtes SQL, indépendamment de N.

## 7. Résultats réels des tests

- Backend `npx tsc --noEmit` : 0 erreur.
- 8 suites CRAAP : **157/157** tests passés.
- `craap.postgres.spec.ts` (base isolée `veille_craap_test`) :
  **24/24** tests passés.
- Frontend `npx tsc -b` : 0 erreur ; ESLint ciblé : 0 erreur.
- `node scripts/craap-ui-check.mjs` : **42/42** contrôles passés.
- `npm run build` : succès.
- Docker local : `docker compose up -d --build api` effectué. Le journal confirme
  `Mapped {/projects/:projectId/craap/evaluations, GET}`. Sans jeton, la route
  répond `401` (le proxy Vite retire le préfixe `/api`).

## 8. Limites restantes

- Aucun parcours navigateur authentifié n'a été exécuté : l'écran n'a pas été
  vérifié visuellement, ni avec de vraies données de développement.
- `total` dépend du filtre d'état, `counts` non : c'est le comportement voulu
  (afficher les quatre compteurs), à garder en tête à l'affichage.
- Aucune suite E2E Playwright pour la liste.

## 9. Git

Aucun commit, aucun push. Toutes les modifications locales préexistantes et
les fichiers non suivis ont été conservés.
