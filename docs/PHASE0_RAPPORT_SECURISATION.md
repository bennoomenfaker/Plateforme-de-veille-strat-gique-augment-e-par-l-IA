# Phase 0 — Rapport de sécurisation et de fiabilisation

> Périmètre autorisé : secrets JWT, isolation multi-projets/multi-tenant des
> endpoints, validation stricte des sorties LLM.
> Contraintes respectées : **aucune** migration Prisma, **aucun** changement de
> schéma, **aucune** modification de données métier, **aucun** commit/push/
> déploiement, pipeline legacy conservé, Mistral/Groq/Ollama conservés.

---

## 1. Synthèse

| Chantier | État | Preuve |
|---|---|---|
| Suppression des secrets JWT de repli | ✅ Terminé | `backend/src/auth/jwt-secret.ts`, 21 modules migrés |
| Isolation des accès API par projet | ✅ Terminé (applicatif) | Contrôleurs + services listés §3 |
| Validation stricte des sorties LLM | ✅ Terminé | `backend/src/ai-enrichment/enrichment-schema.ts` |
| `tsc --noEmit` | ✅ 0 erreur | — |
| `npm run build` | ✅ OK | — |
| `npx jest --runInBand` | ⚠️ 74/75 | 1 échec **préexistant** `scheduler.service.spec.ts` (DI) |
| Migration de schéma | ⛔ Non faite (non autorisée) | Voir §6 (déduplication `RawItem.hash`) |

---

## 2. Secrets JWT

### Problème
Un secret public (`SECRET_KEY_SUPER_FORTE`) servait de repli dans 22 emplacements
(modules + stratégie). Le risque n'était pas une incohérence signature/vérification
(les deux utilisaient la même valeur) mais **un secret public connu**, permettant
de forger des JWT valides.

### Correction
- Nouveau module `backend/src/auth/jwt-secret.ts` :
  - `getJwtSecret()` : source unique ;
  - longueur minimale **32 caractères** ;
  - rejet explicite des placeholders (`SECRET_KEY_SUPER_FORTE`,
    `your_jwt_secret_key`, `changeme`, `secret`, `jwt_secret`) ;
  - `InvalidJwtSecretError` au démarrage si absent/invalide.
- `backend/src/auth/jwt.strategy.ts` et **21 modules** utilisent désormais
  `getJwtSecret()`.
- `backend/.env` et `backend/.env.dev` régénérés avec un secret fort de
  **64 caractères** (non affiché ici). `backend/.env.dev.example` documente le
  minimum de 32 caractères.

### Effet de bord assumé
Les access tokens déjà émis sont invalidés (nouveau secret). **Aucune donnée
métier n'est affectée.** Les utilisateurs doivent se reconnecter.

### Tests
`backend/src/auth/jwt-secret.spec.ts` — **5 tests PASS** : absent, vide, trop
court, placeholder interdit, secret valide.

---

## 3. Isolation multi-projets / multi-tenant

### Modèle de contrôle
`backend/src/common/org-access.service.ts` :
- `assertProjectRead` / `assertProjectWrite` ;
- accès si `project.owner_user_id === userId` **ou** membre
  `MembreOrganisation` `statut = ACTIF` ;
- écriture réservée aux rôles `PROPRIETAIRE`, `MANAGER`, `EQUIPE_VEILLE`
  (`LECTEUR` refusé).

### Endpoints corrigés

| Domaine | Endpoints | Contrôle ajouté |
|---|---|---|
| `analyse` | `POST project/:id`, `GET results/stats/dashboard/:id` | read/write projet ; `user-dashboard` reste par `userId` |
| `ai-enrichment` | enrich, retry, attempts, enriched-items, jobs, stats, évaluations, plan | read/write projet ; jobs résolus via `project_id` ou plan→hypothèse→axe→objectif |
| `evidence` | `GET projects/:projectId/evidence`, `/summary` | read projet |
| `insight-engine` | génération, insights, stats, trends, weak-signals, anomalies, read/dismiss | read/write projet ; insight résolu par `project_id` |
| `processing` | process (projet/plan), processed-items (projet/plan/détail), stats | read/write projet ; item résolu par `project_id` |
| `sources` | create, list, delete | write/read projet ; source résolue par `projectId` |
| `etl` | collect projet/source, raw-data | write/read projet ; `POST /etl/collect` global réservé `SuperAdminGuard` |
| `source-registry` | overrides projet | read/write projet ; registre global modifiable par Super Admin uniquement |
| `folders` | create/get/update/delete | rôle écriture org exigé pour créer/modifier ; lecture si membre |
| `alertes` | create, project, read, delete | write/read projet ; `POST /alertes/check` global réservé Super Admin |
| `collection-engine` | collecte legacy projet, jobs, raw-items, run plan | read/write projet ; job résolu via plan |
| `stakeholders` | add/get/delete | lecture si membre ; gestion réservée propriétaire projet/org |
| `perimeters` | create/get/assign/remove/delete | read/write projet ; périmètre vérifié appartenir au projet de l'hypothèse |
| `objectives` | create/get/update/delete/reorder | read/write projet ; réordonnancement borné au projet |
| `axes` | create/get/update/delete/reorder | read/write objectif ; réordonnancement borné à l'objectif |
| `hypotheses` | create/get/update/delete/reorder | read/write axe ; réordonnancement borné à l'axe |
| `collection-plans` | CRUD plans/sources/keywords | via `OrgAccessService` (déjà présent) ; réordonnancement borné à l'hypothèse |
| `projects` | CRUD, export, duplicate, archive | via `OrgAccessService` (déjà présent) |
| `organisations` | membres, invitations, codes | membre / `assertOrgOwner` (déjà présent) |
| `reports` | HTML / download | read projet (déjà présent) |
| `upload` | PDF, liste, suppression | accès plan (déjà présent) |
| `admin` | toutes routes | `SuperAdminGuard` (déjà présent) |

### Durcissements complémentaires
- Rôle `LECTEUR` explicitement bloqué sur les mutations d'objectifs, axes,
  hypothèses et périmètres (auparavant toute personne membre pouvait écrire).
- Réordonnancements (`objectives`, `axes`, `hypotheses`, `collection-plans`)
  limités aux identifiants appartenant réellement au parent — empêche de
  modifier les entités d'un autre projet via une liste d'IDs forgée.
- Assignation d'un périmètre refusée s'il appartient à un autre projet.

---

## 4. Validation stricte des sorties LLM

### Fichier
`backend/src/ai-enrichment/enrichment-schema.ts`

### Règles appliquées
- Racine : objet JSON strict.
- Champs obligatoires non vides : `answer`, `summary`.
- Tableaux de chaînes non vides : `entities`, `topics`.
- Enums normalisés en majuscules puis validés :
  - `sentiment` ∈ `POSITIF | NEGATIF | NEUTRE` ;
  - `hypothesis_impact` ∈ `OPEN | PARTIALLY_SUPPORTED | SUPPORTED |
    CONTRADICTED | NEEDS_MORE_RESEARCH` ;
  - `evidence[].polarity` ∈ `SUPPORT | CONTRADICT | NEUTRAL`.
- Scores : `relevance_score`, `confidence_score` nombres finis dans `[0, 1]`.
- `evidence[]` : objets avec `claim`, `quote`, `polarity` valides.

### Comportement en cas d'échec
`EnrichmentValidationError` (chemins + raisons) est levée. L'appelant enregistre
l'erreur dans `EnrichmentAttempt.error` (`FAILED_PERMANENT`) **sans écrire** de
données métier. Aucun défaut silencieux ne masque plus une sortie invalide.

### Correction associée
Suppression du défaut silencieux `relevance_score = 0 → 0.5` dans
`ai-enrichment.service.ts` : la valeur est désormais validée ou rejetée.

### Tests
`backend/src/ai-enrichment/enrichment-schema.spec.ts` — **9 tests PASS**.

---

## 5. Fichiers modifiés / créés

### Créés
- `backend/src/auth/jwt-secret.ts`
- `backend/src/auth/jwt-secret.spec.ts`
- `backend/src/ai-enrichment/enrichment-schema.ts`
- `backend/src/ai-enrichment/enrichment-schema.spec.ts`

### Modifiés — authentification
- `backend/src/auth/jwt.strategy.ts`
- 21 modules Nest (`admin`, `ai-copilot`, `ai-enrichment`, `alertes`, `analyse`,
  `auth`, `axes`, `collection-engine`, `collection-plans`, `etl`, `evidence`,
  `folders`, `hypotheses`, `insight-engine`, `objectives`, `organisations`,
  `perimeters`, `projects`, `source-registry`, `sources`, `stakeholders`)
- `backend/.env`, `backend/.env.dev`, `backend/.env.dev.example`

### Modifiés — validation LLM
- `backend/src/ai-enrichment/ai-enrichment.service.ts`

### Modifiés — isolation
- Contrôleurs : `analyse`, `ai-enrichment`, `evidence`, `insight-engine`,
  `processing`, `sources`, `etl`, `source-registry`, `folders` (via service),
  `alertes`, `collection-engine`
- Services : `sources`, `etl`, `processing`, `insight-generator`,
  `ai-enrichment`, `folders`, `stakeholders`, `perimeters`,
  `collection-plans`, `collection.manager`, `objectives`, `axes`, `hypotheses`

*(Le reste des fichiers modifiés du dépôt — qualification, source-registry,
preuves, docs, migrations P3 — relève de travaux antérieurs et n'est pas
attribuable à cette phase.)*

---

## 6. Risques résiduels

### 6.1 🟢 Déduplication `RawItem.hash` globale — **corrigée (migration prête)**

> Mise à jour 2026-12-06 : corrigée par la mission de déduplication multi-projets.
> Voir `docs/IMPLEMENTATION_DEDUPLICATION_MULTI_TENANT.md`. La contrainte est
> devenue `@@unique([project_id, hash])`, l'upload et la collecte sont scopés
> projet, les `catch {}` sont remplacés par une gestion typée `P2002`.
> **Migration appliquée en local uniquement** ; production en attente
> d'autorisation.

- Ancien défaut : `prisma/schema.prisma` `hash String @unique` (global).
- Le pipeline moderne (`collection.manager.ts`) et l'upload PDF
  (`upload.service.ts`) calculaient un hash **sans identifiant de projet**.
- Conséquences qui existaient alors : item du 2e projet silencieusement ignoré ;
  `POST /uploads/pdf` renvoyant l'`raw_item_id` d'un autre projet en cas de
  doublon global.
- Correctif appliqué : contrainte composite `(project_id, hash)` + requêtes de
  déduplication scopées + `P2002` typé.

### 6.2 🟠 Pipeline legacy `RawData.contentHash` global
- `RawData.contentHash` est unique globalement ; la collecte legacy fait un
  `upsert` sans portée projet → un article déjà vu par un autre projet est
  silencieusement ignoré. Legacy conservé par consigne ; correctif = migration.

### 6.3 🟡 État de lecture des insights
- `PATCH /insight-engine/insights/:id/read` utilise `assertProjectRead`
  (un `LECTEUR` peut marquer comme lu). Impact limité, pas de fuite de données.

### 6.4 🟡 Registre de sources global
- `GET /source-registry` est lisible par tout utilisateur authentifié
  (registre partagé, non rattaché à un projet). Les overrides restent scopés
  projet ; les modifications globales sont réservées au Super Admin.

### 6.5 🟡 `ai-copilot`
- Routes sans données serveur : le contenu (hypothèses/questions/projet) est
  fourni par le client et renvoyé par le LLM. Pas d'accès à des entités d'un
  autre projet, mais coût LLM non borné par projet.

---

## 7. Tests de non-régression exécutés

| Commande | Résultat |
|---|---|
| `npx tsc --noEmit` | ✅ 0 erreur |
| `npm run build` (`nest build`) | ✅ OK |
| `npx jest --runInBand` | ⚠️ **74/75 PASS**, 1 échec préexistant |

Échec préexistant : `src/scheduler/scheduler.service.spec.ts` —
`SchedulerService` ne peut pas être résolu (provider manquant dans le module de
test). **Non lié à la Phase 0**, reproduit avant les modifications.

Suites Phase 0 nouvellement vertes :
- `src/auth/jwt-secret.spec.ts` — 5 PASS
- `src/ai-enrichment/enrichment-schema.spec.ts` — 9 PASS

---

## 8. Points bloqués en attente d'accord

1. **Déduplication multi-tenant** : migration composite `(project_id, hash)` sur
   `RawItem` et adaptation `upload.service.ts` / `collection.manager.ts`.
2. **P3.4** et backfill réel : non démarrés.
3. Commit / push / déploiement : non effectués.

Toute demande touchant le schéma Prisma, les données ou le pipeline de collecte
sera soumise à validation avant exécution.
