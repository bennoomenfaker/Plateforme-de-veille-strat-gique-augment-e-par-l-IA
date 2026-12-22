# Rapport — Persistance stratégique et traçabilité `Insight → Evidence → HypothesisEvaluation`

Date : 2026-12-22. Périmètre autorisé : migration additive sur **base isolée
jetable**, implémentation applicative, tests sur base isolée. **Aucune migration
sur la base de développement principale, aucun backfill, aucun commit, aucun
push.**

## 1. Architecture initiale (rappel de l'audit)

- `Insight` générique (`type`, `title`, `description`, `metadata` Json), sans FK
  vers `Project`, `Evidence` ou `HypothesisEvaluation`.
- `Evidence` avec `@@unique([project_id, id])` ; `HypothesisEvaluation` unique
  par hypothèse mais sans `@@unique([project_id, id])`.
- Les 4 catégories stratégiques (`opportunities`, `threats`, `risks`,
  `advantages`) étaient validées puis stockées uniquement dans
  `EnrichedItem.raw_response.strategic` (JSON), sans API ni UI.
- `analyseProject()` reste un stub (`analysed: 0`).

## 2. Modèle cible et migration

Migration additive créée :
`backend/prisma/migrations/20261222120000_strategic_insights/migration.sql`.

Contenu :
- enums `StrategicCategory { OPPORTUNITY, THREAT, RISK, ADVANTAGE }` et
  `InsightStatus { PROPOSED, VALIDATED, REJECTED }` ;
- colonnes nullables sur `Insight` : `category`, `status`, `origin`,
  `source_enriched_item_id`, `analysis_version`, `dedup_key` ;
- index unique `(project_id, dedup_key)` et `(project_id, id)` ;
- tables `InsightEvidence` et `InsightHypothesisEvaluation` avec PK composites
  et FK composites `(project_id, id)` vers `Insight`, `Evidence`,
  `HypothesisEvaluation` ;
- `@@unique([project_id, id])` sur `HypothesisEvaluation` ;
- FK `Insight.project_id → Project.id` ;
- 3 renommages d'index historiques non liés, générés par `prisma migrate diff`
  (harmonisation des noms tronqués ; sans effet sur les données).

### Validation sur PostgreSQL isolé (conteneur jetable `veille-strategic-test-db`, port 5436, supprimé après)

1. Toutes les migrations (20 existantes + nouvelle) appliquées avec
   `prisma migrate deploy` : succès.
2. Contrôles : 3 tables (`Insight`, `InsightEvidence`,
   `InsightHypothesisEvaluation`), 6 colonnes ajoutées, 2 enums, 6 FK
   (dont 4 composites), index attendus présents.
3. **Rollback** testé sur une seconde base isolée (`veille_strategic_rollback`) :
   suppression des 2 tables, des 6 colonnes, des index, de la FK et des enums ;
   vérification `0` objet restant ; les 3 tables historiques (`Insight`,
   `Evidence`, `HypothesisEvaluation`) restent présentes. Conteneur supprimé.
4. **Base principale non touchée** : aucune commande Prisma sans `DATABASE_URL`
   explicite vers la base isolée (le client Prisma de test est construit avec
   `STRATEGIC_TEST_DATABASE_URL`).

## 3. Modifications effectuées

### Backend

- `backend/src/insight-engine/strategic-insight.service.ts` (nouveau) :
  - `generateForProject` / `generateProjectInsights` : lit
    `EnrichedItem.raw_response.strategic` (uniquement si
    `evidence_sufficient === true`), résout `factIds → citations vérifiées →
    Evidence` du même projet/version, exige au moins une preuve persistée,
    rejette toute relation d'hypothèse sans `HypothesisEvaluation` du projet,
    calcule une clé `dedup_key` (SHA-256), persiste `Insight` +
    `InsightEvidence` + `InsightHypothesisEvaluation` dans une transaction ;
  - `listStrategic` : liste paginée, filtres `category`/`status` validés,
    scellée au projet ;
  - `getStrategicDetail` : détail scellé au projet avec preuves, document
    source et évaluations d'hypothèses QCV (affichées séparément).
- `backend/src/insight-engine/insight-engine.controller.ts` :
  - `POST /insight-engine/strategic/generate/:projectId` (écriture) ;
  - `GET /insight-engine/strategic/:projectId?category=&status=&page=&limit=`
    (lecture) ;
  - `GET /insight-engine/strategic/:projectId/:insightId` (lecture).
  - Toutes passent par `OrgAccessService` (writer/read) dans le service.
- `backend/src/insight-engine/insight-engine.module.ts` : enregistrement du
  service.
- `backend/prisma/schema.prisma` : modèle cible.
- `backend/prisma/migrations/20261222120000_strategic_insights/migration.sql`.

### Frontend

- `frontend/src/services/api.ts` : méthodes `generateStrategic`,
  `getStrategicInsights`, `getStrategicInsight`.
- `frontend/src/components/StrategicInsightsPanel.tsx` (nouveau) : filtres par
  catégorie, liste des insights persistés, bouton de génération, détail avec
  preuves (citation, document, source) et hypothèses évaluées QCV séparées.
- `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx` : onglet
  « Synthèse stratégique ».
- `frontend/src/pages/dashboard/DashboardPage.tsx` : libellé `STRATEGIC` dans le
  flux d'insights.

### Tests

- `backend/src/insight-engine/__tests__/strategic-insight.service.spec.ts`
  (11 tests unitaires) ;
- `backend/src/insight-engine/__tests__/strategic-insight.controller.spec.ts`
  (3 tests) ;
- `backend/src/insight-engine/__tests__/strategic-insight.postgres.spec.ts`
  (4 tests PostgreSQL réels, ignorés sans `STRATEGIC_TEST_DATABASE_URL`) ;
- `frontend/scripts/strategic-insights-ui-check.mjs` (6 contrôles UI).

## 4. Relations persistées

- `Insight` (type `STRATEGIC`) → `Project` par FK.
- `Insight` ↔ `Evidence` via `InsightEvidence` : PK `(insight_id,
  evidence_id)`, FK composites `(project_id, id)` des deux côtés → un lien
  inter-projets est refusé par PostgreSQL.
- `Insight` ↔ `HypothesisEvaluation` via `InsightHypothesisEvaluation` :
  mêmes garanties composites.
- Idempotence : `(project_id, dedup_key)` unique ; une réexécution ne crée pas
  de doublon.
- Suppression : `Insight` supprimé → liens supprimés (CASCADE) ; une preuve ou
  une évaluation liée ne peut pas être supprimée (RESTRICT).

## 5. Tests exécutés et résultats réels

| Commande | Résultat |
|---|---|
| `jest src/insight-engine/__tests__/strategic-insight.service.spec.ts` | **11/11 passés** |
| `jest src/insight-engine/__tests__/strategic-insight.controller.spec.ts` | **3/3 passés** |
| `STRATEGIC_TEST_DATABASE_URL=… jest src/insight-engine/__tests__/strategic-insight.postgres.spec.ts` (base isolée migrée) | **4/4 passés** (4 catégories + liens + idempotence ; rejets sans preuve / relation invalide ; FK inter-projets + scellement projet ; rollback transactionnel) |
| `jest insight-engine --runInBand` (sans base) | 5 suites passées, 1 ignorée ; 22 passés / 4 ignorés |
| `jest qualification evidence qcv --runInBand` | 37 suites passées, 1 ignorée ; **390 passés / 24 ignorés** |
| `cd backend && npx tsc --noEmit --pretty false` | EXIT=0 |
| `cd backend && npm run build` | EXIT=0 |
| `cd frontend && npx tsc -b --pretty false` | EXIT=0 |
| `cd frontend && node scripts/strategic-insights-ui-check.mjs` | **6/6 contrôles passés** |
| `cd frontend && npm run build` | EXIT=0 |

Tests non exécutés :
- suite CRAAP PostgreSQL isolée 24/24 non rejouée dans ce lot (code CRAAP non
  modifié ; les suites CRAAP unitaires sont dans les 390 passés ci-dessus) ;
- parcours navigateur authentifié non exécuté (rendu serveur + logique pure
  uniquement).

## 6. Limites restantes

- **La migration n'est pas appliquée sur la base de développement principale** :
  l'API pointerait sur une base sans les nouvelles tables/colonnes. Pour
  l'utiliser en local ou en production, une autorisation explicite pour
  appliquer la migration sur la base cible est nécessaire.
- Le backfill des `EnrichedItem.raw_response.strategic` historiques n'est pas
  fait (non autorisé). Le bouton de génération traite les enrichissements
  existants **au moment de son exécution**, au rythme borné de 200 enrichissements
  les plus récents, sans modifier les enrichissements eux-mêmes.
- Les preuves persistées sont limitées à 8 citations par enrichissement : une
  conclusion dont les `factIds` ne correspondent à aucune preuve persistée est
  rejetée (comportement voulu).
- `analyseProject()` n'a pas été modifié (reste un stub) ; la génération passe
  par l'endpoint dédié.
- Aucun test de l'interface dans Chrome ; pas de Playwright versionné.

## 7. Risques résiduels

- Avant d'appliquer la migration sur la base principale : vérifier l'absence
  d'`Insight.project_id` orphelin (FK `Insight → Project`) et de doublons sur
  les index uniques ajoutés (`id` est PK, `dedup_key` est nullable et n'existe
  que sur les nouvelles lignes).
- Les 3 renommages d'index dans la migration sont cosmétiques mais modifient
  des noms existants ; un rollback complet doit aussi les restaurer si besoin.
- La génération lit `raw_response` en JSON : un enrichissement futur qui
  changerait la forme `{ factual, strategic }` serait ignoré (rejet ou absence
  de sortie), sans erreur destructive.
- Aucune fusion de scores : CRAAP, QCV et Qualification ne sont pas modifiés
  par ce lot.
