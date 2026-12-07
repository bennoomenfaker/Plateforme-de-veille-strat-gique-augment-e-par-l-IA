# Audit post-migration P3.1 — VeilleAI (lecture seule)

> **Date** : 2026-12-04  
> **Mode** : audit local en lecture seule (aucune donnée modifiée, aucune migration supplémentaire, aucun backfill P3.2, aucun moteur P3.3, aucun commit/push).  
> **Périmètre** : vérifier la cohérence schéma Prisma ↔ migration SQL ↔ base PostgreSQL locale après application de P3.1, et recenser les fichiers modifiés/préexistants.

## 1. Résultat

| Contrôle | Résultat |
|---|---|
| Sauvegarde pré-migration | OK — `/tmp/opencode/veille_db_pre_p3_1_apply_20261204_170020.sql` (372K), SHA-256 `792c507bfca9da50c0ab07ffc898b17631c29d005d726ab09eda67c0ec4bca7a` |
| SQL appliqué = SQL préparé validé | OK — SHA-256 identique `71ec3ba68acd2f9c660d071137dee72d5ad6bf1f5f247ecafeab9b1e32db1d28` |
| Migration Prisma conservée (pour prod) | OK — `backend/prisma/migrations/20261204170000_p3_qualification_schema/migration.sql` (identique) |
| Enums P3 (8) | OK — présents |
| Tables P3 (3) | OK — `ProjectKeyword`, `Competitor`, `DocumentQualification` (vides) |
| Colonnes P3 Project/ProjectPerimeter | OK |
| FK composite inter-projets | OK — `DocumentQualification(project_id, processed_item_id) -> ProcessedItem(project_id, id)` `ON DELETE RESTRICT ON UPDATE CASCADE` |
| Self-FK historique | OK — `supersedes_id -> DocumentQualification(id) ON DELETE SET NULL` |
| UNIQUE `(project_id, processed_item_id)` sur DocumentQualification | Absent (conforme : historique conservé) |
| Index/uniques attendus | OK (dont `ProcessedItem_project_id_id_key`, uniques ProjectKeyword/Competitor, index lookup DocumentQualification) |
| Volumes données métier | Identiques avant/après (Project 1, RawItem 25, ProcessedItem 25, Evidence 4, ProjectPerimeter 4, CollectionPlanKeyword 6, EnrichedItem 25, SourceRegistry 4, EnrichedItemVersion 19) |
| `_prisma_migrations` | OK — ligne `20261204170000_p3_qualification_schema` finished, rolled_back_at NULL, applied_steps_count=1 |
| `prisma validate` | OK |
| `prisma generate` | OK |
| `prisma migrate status` | OK — `Database schema is up to date!` (15 migrations) |

## 2. Point de transparence (à conserver)

L'application SQL a réussi (`psql -v ON_ERROR_STOP=1`, exit 0). L'enregistrement dans `_prisma_migrations` a été fait par **insertion SQL contrôlée** (après vérification de l'existence des objets) car `prisma migrate resolve --applied` n'a pas pu s'authentifier depuis l'hôte avec l'URL `.env` pointant sur `db:5432` (hors réseau docker depuis l'hôte). Le checksum enregistré correspond au SHA-256 du fichier migration appliqué.

- **À ne pas reproduire systématiquement.** Méthode préférée en prod : `prisma migrate deploy` (ou `resolve --applied`) avec une `DATABASE_URL` accessible depuis l'environnement d'exécution, après sauvegarde.
- Le statut Prisma est cohérent (`migrate status` à jour). La migration est conservée dans `backend/prisma/migrations/` et doit être exécutée normalement sur le serveur de production lors du déploiement autorisé.

## 3. Cohérence schéma / migration / base

- `backend/prisma/schema.prisma` est byte-identique au candidat P3.1 validé (`/tmp/opencode/schema.p3_final_candidate.prisma`) après synchronisation post-migration.
- Le diff P3.1 du schéma est additif : 8 enums, extension `Project`/`ProjectPerimeter`, 3 tables, relation inverse `ProcessedItem.qualifications`, `@@unique([project_id,id])` sur `ProcessedItem`. Aucune modification destructive, aucun changement de `RawItem.hash`, aucune modification des flux de collecte/upload.
- La base contient bien les objets attendus et uniquement ces ajouts (pas de table/enum P3.2/P3.3).

## 4. Fichiers modifiés / ajoutés par cette intervention (P3.1 + correctifs demandés)

| Fichier | Nature | Impact |
|---|---|---|
| `backend/prisma/migrations/20261204170000_p3_qualification_schema/migration.sql` | **Nouveau (à conserver)** | Migration P3.1 additive, à exécuter en prod plus tard |
| `backend/prisma/schema.prisma` | Modifié | Synchronisé avec le candidat P3.1 validé (additif) |
| `frontend/src/services/api.ts` | Modifié | Correction chemins endpoints sources/mots-clés (voir §5) |
| `.github/workflows/ci.yml` | Nouveau (préparation) | CI GitHub Actions (non exécutée sur GitHub, non commit/push) |
| `docs/*` | Modifiés/ajoutés | Documentation fonctionnelle/technique |

> Le worktree contient aussi de nombreuses modifications préexistantes (P2b/QCV/UI/docs/scripts) non liées à cette intervention P3.1. Elles ne doivent pas être mélangées avec P3.2/P3.3.

## 5. Correctif endpoints sources/mots-clés (frontend)

| Appel | Avant (frontend) | Après (frontend) | Backend réel |
|---|---|---|---|
| Supprimer source d'un plan | `DELETE /collection-plan-sources/:id` | `DELETE /collection-plans/sources/:sourceId` | `CollectionPlansController` `@Delete('collection-plans/sources/:sourceId')` |
| Supprimer mot-clé d'un plan | `DELETE /collection-plan-keywords/:id` | `DELETE /collection-plans/keywords/:keywordId` | `CollectionPlansController` `@Delete('collection-plans/keywords/:keywordId')` |
| Lister sources d'un projet | `GET /sources?projectId=...` | `GET /sources/project/${projectId}` | `SourcesController` `@Get('project/:projectId')` |

- `DELETE /sources/:id` existait déjà côté backend et n'a pas été modifié.
- Vérification effectuée : `tsc --noEmit` frontend OK. **Pas de test d'intégration HTTP exécuté** (le fonctionnement réel doit être confirmé en UI/API locale).

## 6. CI YAML (préparation)

- Fichier : `.github/workflows/ci.yml`.
- Backend : `npm ci`, `npx prisma validate`, `npx prisma generate`, `npm run build`, `npm test -- --runInBand` (Node 20, `DATABASE_URL` dummy pour commandes Prisma sans DB).
- Frontend : `npm ci`, `npx tsc --noEmit -p tsconfig.json`, `npm run build`.
- Pas de déploiement, pas de secret requis, `contents: read`, concurrency.
- **Non validé sur GitHub Actions** (pas de push). À vérifier après push explicitement autorisé.

## 7. Risques / points bloqués

| Point | Statut | Action |
|---|---|---|
| `upload.service.ts` deleteUpload non transactionnel + `EnrichedItem` supprimé avant `ProcessedItem` | Bloquant avant usage réel du remplacement PDF qualifié | Traiter séparément (transaction + stratégie de conservation historique) |
| Endpoints frontend corrigés mais non testés en intégration HTTP/UI | À vérifier | Test manuel local ciblé |
| CI non exécutée sur GitHub | À vérifier | Après push explicitement autorisé |
| Enregistrement migration fait par SQL contrôlé (pas `migrate resolve` standard) | Documenté, état cohérent | Utiliser `prisma migrate deploy` en prod avec URL accessible |
| P3.2 backfill mots-clés | Non démarré | Attendre autorisation explicite |
| P3.3 moteur qualification | Non démarré | Attendre P3.2 validé + autorisation |
| P3.4 API/UI qualification | Non démarré | Après P3.3 |

## 8. Confirmation

- Aucune donnée métier modifiée par cet audit.
- Aucun P3.2/P3.3 lancé.
- Aucun commit/push.
- La migration P3.1 et son dossier Prisma sont conservés pour exécution future en production.
