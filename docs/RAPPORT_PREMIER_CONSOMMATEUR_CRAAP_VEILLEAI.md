# Rapport — Premier consommateur CRAAP V1 dans VeilleAI

Date : 2026-12-22. Périmètre : affichage en lecture seule des évaluations CRAAP
dans la consultation d'un document (« Données nettoyées »). Aucune migration,
aucune modification de la logique CRAAP, aucun `.env`, aucun commit, aucun push.

## 1. État initial constaté

- Branche `main`, dernier commit `5c87527`.
- Worktree préexistant sale : 83 entrées (documents supprimés, fichiers
  modifiés et non suivis antérieurs), toutes préservées.
- CRAAP V1 est `COMPLET ET VALIDÉ` (voir `docs/RAPPORT_FINAL_CRAAP_V1.md`) :
  ré-exécuté le 22/12 avant ce lot (157 tests unitaires verts, 24/24 PostgreSQL
  isolé).
- D1 et D2 sont validées ; D3/D4 (chiffrement réel des `api_key`) restent non
  commencées.
- Aucun conteneur, volume, image ou `.env` n'a été modifié.

## 2. Architecture existante (audit lecture seule)

- **Persistance** : table `CraapEvaluation` (append-only), liée au projet et au
  `ProcessedItem` par clés étrangères composites ; `CraapEvaluationReview`
  porte l'historique humain (`VALIDATED` / `REJECTED` / `CORRECTED`).
- **Retrouver l'évaluation d'un document** : `CraapService.listEvaluations`
  (`SELECT` filtré `project_id` + `processed_item_id`, tri
  `created_at DESC, id DESC`), `getLatestEvaluation` (la plus récente, `404` si
  aucune), `getEffectiveEvaluation` (état effectif A9 via la chaîne de
  corrections).
- **Plusieurs versions** : oui. L'historique est conservé ; la plus récente est
  identifiée par tri `created_at DESC, id DESC`, sans suppression.
- **Rattachement au projet** : tous les endpoints passent par
  `assertProjectReadAccess` (`OrgAccessService`) puis vérifient que le document
  appartient au projet (`assertProjectItemExists` → `404` sinon).
- **Endpoints réutilisables** (voir `docs/API_CRAAP_V1.md`) :
  - `GET /projects/:projectId/craap/evaluations` (liste paginée) ;
  - `GET /projects/:projectId/craap/documents/:processedItemId/evaluations` ;
  - `GET .../evaluations/latest`, `GET .../effective`, `GET .../signals` ;
  - `GET /projects/:projectId/craap/evaluations/:evaluationId` ;
  - `POST .../reviews`.
- **Écran le plus adapté** : le modal de détail de
  `frontend/src/pages/projects/ProjectProcessedItemsPage.tsx` (« Données
  nettoyées »). C'est un écran de consultation de document qui ignorait
  totalement CRAAP. Les pages CRAAP existantes ne sont pas modifiées.
- **Autorisations déjà en place** : JWT obligatoire, lecture projet via
  `OrgAccessService`, `404` pour un document ou une évaluation hors projet,
  aucune route PATCH/DELETE.
- **Modification du schéma nécessaire** : non. Aucune migration, aucun nouvel
  endpoint.

## 3. Choix fonctionnel retenu

**Affichage fonctionnel** dans le modal de détail d'un document traité.

Pourquoi :
- Le gate paramétrable exigerait une règle métier non définie, un stockage de
  configuration et probablement une migration ; il est hors périmètre minimal.
- L'affichage valorise immédiatement `CraapEvaluation` sans toucher au moteur,
  aux seuils, aux tests CRAAP ni au pipeline.
- Aucune migration, aucun changement de schéma, aucun recalcul implicite.

Règles respectées :
- Cinq dimensions présentées séparément (Currency, Relevance, Authority,
  Accuracy, Purpose) via le composant existant `CraapDimensionCard`.
- Aucun score global, aucune moyenne, aucune fusion avec Qualification ou QCV.
- Document sans évaluation : affichage explicite « Non évalué ».
- Chargement et erreur distincts du « Non évalué ».
- Consultation seule : aucune écriture, aucun recalcul CRAAP au clic.

## 4. Architecture implémentée

```
ProjectProcessedItemsPage (modal document)
  └─ useQuery ['craap-document', projectId, itemId]
       └─ craapService.listDocumentEvaluations()
            └─ GET /projects/:projectId/craap/documents/:processedItemId/evaluations
                 └─ CraapService.listEvaluations() (RBAC + périmètre + tri)
       └─ CraapDocumentPanel (présentation seule)
            ├─ pickLatestEvaluation()  → évaluation la plus récente (ou null)
            ├─ CraapDimensionCard × 5  → dimensions séparées
            └─ lien vers /projects/:id/craap/evaluations/:id
```

- Backend : aucun changement de code ni d'endpoint (route existante réutilisée).
- Frontend : service réel, mapper existant `mapCraapEvaluation`, utilitaire pur
  `pickLatestEvaluation`, composant présentationnel `CraapDocumentPanel`.

## 5. Fichiers créés et modifiés

| Type | Fichier |
|---|---|
| créé | `frontend/src/components/craap/CraapDocumentPanel.tsx` |
| modifié | `frontend/src/services/craapService.ts` (méthode `listDocumentEvaluations`) |
| modifié | `frontend/src/utils/craap.ts` (fonction pure `pickLatestEvaluation`) |
| modifié | `frontend/src/pages/projects/ProjectProcessedItemsPage.tsx` (branchement du panneau) |
| modifié | `frontend/scripts/craap-ui-check.mjs` (6 nouveaux contrôles) |
| modifié | `backend/src/qualification/craap/__tests__/craap.service.spec.ts` (3 tests de lecture par document) |
| modifié | `docs/ROADMAP_GLOBALE_VEILLEAI.md` (statut du consommateur, harmonisation §9.2) |
| créé | `docs/RAPPORT_PREMIER_CONSOMMATEUR_CRAAP_VEILLEAI.md` (ce rapport) |

Aucune modification de `craap.engine.ts`, `craap.service.ts`,
`craap.controller.ts`, `craap-validation.ts`, `SourceRegistry`, QCV ni du schéma
Prisma.

## 6. Endpoints créés ou réutilisés

- **Réutilisé** : `GET /projects/:projectId/craap/documents/:processedItemId/evaluations`.
- **Aucun endpoint créé**, aucun DTO backend modifié.
- Réponses possibles : `200` liste (vide si non évalué), `400` identifiant non
  UUID, `401` sans JWT, `403` hors organisation, `404` document hors projet.

## 7. Tests exécutés et résultats réels

| Commande | Résultat observé |
|---|---|
| `cd backend && npx jest qualification/craap --runInBand` | 8 suites passées, 1 ignorée ; **160 passés / 24 ignorés / 184**, EXIT=0 |
| `cd backend && npx jest qualification evidence qcv --runInBand` | 37 suites passées, 1 ignorée ; **390 passés / 24 ignorés / 414**, EXIT=0 |
| `craap.postgres.spec.ts` sur base isolée `veille_craap_check` (conteneur jetable supprimé ensuite) | **24/24 passés**, EXIT=0 |
| `cd backend && npx tsc --noEmit --pretty false` | EXIT=0 |
| `cd backend && npm run build` | EXIT=0 |
| `cd frontend && npx tsc -b --pretty false` | EXIT=0 |
| `cd frontend && node scripts/craap-ui-check.mjs` | **50/50 contrôles passés** (44 existants + 6 nouveaux), EXIT=0 |
| `cd frontend && npm run build` | EXIT=0 |

Nouveaux tests :
- Backend : document sans évaluation → tableau vide ; plusieurs évaluations
  historiques conservées avec la plus récente en tête ; document hors projet →
  `404` sans lecture d'évaluation.
- Frontend : sélection déterministe de la plus récente (`created_at DESC`,
  `id DESC`), sans mutation ; rendu évalué avec 5 dimensions séparées ;
  rendu « Non évalué » ; chargement et erreur distincts ; note d'historique ;
  vérification statique du branchement sur la route réelle sans mock.

Tests non exécutés :
- Aucun parcours navigateur authentifié (pas de Playwright) : le rendu est
  vérifié par rendu serveur et logique pure, pas dans Chrome.
- `test:e2e` Nest générique non lancé (sans rapport).

## 8. Preuves d'isolation multi-tenant

- La route réutilisée est protégée par `JwtAuthGuard` et
  `OrgAccessService.assertProjectRead(projectId, userId)`.
- Le document est vérifié par `processedItem.findFirst({ where: { id, project_id } })` ;
  un document d'un autre projet ou tenant renvoie `404`.
- L'acteur vient exclusivement du JWT, jamais du payload.
- Tests : `craap.service.spec.ts` (accès refusé avant lecture DB, document hors
  projet → `404`) et `craap.postgres.spec.ts` sur PostgreSQL réel (isolation
  inter-projets, RBAC), 24/24 verts.

## 9. Limites restantes

- Affichage seul : aucune règle ne bloque ou n'influence l'enrichissement, le
  QCV, les alertes ou le rapport à partir de CRAAP. Le lien vers le détail permet
  la revue humaine existante.
- Le panneau affiche la dernière évaluation et signale l'historique ; l'état
  effectif (A9) complet reste sur la page de détail CRAAP.
- Aucune vérification visuelle navigateur du modal (non exécutée).
- Aucune pagination nécessaire : un document a un nombre d'évaluations faible
  et la route renvoie la liste complète, non paginée.
- Pas de suite E2E Playwright versionnée.

## 10. Prochaines étapes

1. Persistance stratégique : `opportunities/threats/risks/advantages` et liens
   `Insight` → `Evidence` / `HypothesisEvaluation` (audit §9.2 ordre 4).
2. Réconciliation `GraphPage` / QCV et étiquetage « non QCV » des alertes
   (ordre 5).
3. D3/D4 uniquement sur autorisation explicite (migration, backfill, rotation).
4. Orchestration fiable et reprise (ordre 6).

Aucun commit, aucun push, aucun déploiement. D3/D4 non commencées.
