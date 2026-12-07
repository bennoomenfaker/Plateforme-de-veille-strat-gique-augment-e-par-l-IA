# Implémentation — Déduplication multi-projets et multi-tenant

> Mission d'implémentation locale. **Aucune migration appliquée en production.**
> Aucune collecte générale lancée, aucun scheduler déclenché, aucune donnée
> supprimée, aucun commit/push/déploiement, P3.4 non démarrée.
>
> Décisions appliquées (validées) :
> - Pipeline moderne : **Option A** — `@@unique([project_id, hash])` sur `RawItem`.
> - Pipeline legacy : **A-legacy-min** — hash `RawData.contentHash` préfixé par le
>   projet, sans migration de `RawData`.
>
> **Vérifications pré-production demandées par la revue** (section 4.4) :
> précision du `P2002`, sécurité des lectures/suppressions inter-organisations,
> cohérence de la migration et sauvegarde restaurable. Toutes exécutées en local.

Date : 2026-12-06
Document d'audit source : `docs/AUDIT_DEDUPLICATION_MULTI_TENANT.md`

---

## 1. Fichiers modifiés

### Schéma et migration

| Fichier | Nature |
|---|---|
| `backend/prisma/schema.prisma` | `RawItem.hash` : `@unique` retiré ; `@@unique([project_id, hash])` ajouté |
| `backend/prisma/migrations/20261206150000_dedup_rawitem_project_hash/migration.sql` | **Nouvelle migration** (DROP index global + CREATE index composite) |

### Code applicatif

| Fichier | Nature |
|---|---|
| `backend/src/upload/upload.service.ts` | Déduplication scopée projet, gestion `P2002`, nettoyage des fichiers orphelins, cohérence projet/plan à la suppression |
| `backend/src/collection-engine/collection.manager.ts` | `catch {}` supprimés, compteur `failed`, hashing legacy scopé projet, nettoyage PDF orphelins |
| `backend/src/etl/etl.service.ts` | `findFirst` scopé projet (explicite) + `P2002` de course traité en `skipped` |

### Tests ajoutés

| Fichier | Contenu |
|---|---|
| `backend/src/collection-engine/__tests__/deduplication.integration.spec.ts` | 12 tests d'intégration base réelle |
| `backend/src/collection-engine/__tests__/collection-manager-dedup.spec.ts` | 12 tests unitaires (Prisma simulé) |

### Diff Git de revue

| Fichier | Contenu |
|---|---|
| `docs/review/dedup-schema.patch` | Diff isolé du modèle `RawItem` (le schéma est par ailleurs modifié par d'autres chantiers) |
| `docs/review/dedup-services.patch` | Diff des 3 services (`upload`, `collection.manager`, `etl`) |
| `docs/review/dedup-new-files.patch` | Migration SQL + 2 fichiers de tests (fichiers non suivis) |

### Non modifiés (volontairement)

- `RawData` / `contentHash` : schéma inchangé (A-legacy-min).
- `ProcessedItem`, `EnrichedItem`, `Evidence`, `DocumentQualification` : aucune
  modification, aucune relation touchée.
- Connecteurs RSS / WEB / PDF / API : calcul du hash inchangé (le scope projet est
  appliqué au stockage, pas dans le connecteur) — aucun risque de régression sur
  les URLs ou les contenus.
- Contrôles `OrgAccessService` de la Phase 0 : conservés intégralement.

---

## 2. Modifications effectuées

### 2.1 Schéma `RawItem`

```prisma
model RawItem {
  // ...
  hash String            // ← plus de @unique global
  // ...
  @@unique([project_id, hash])
  @@index([project_id])
  @@index([collection_plan_id])
}
```

### 2.2 Upload PDF (`upload.service.ts`)

- Recherche du doublon **dans le projet du plan uniquement** :
  ```ts
  findUnique({ where: { project_id_hash: { project_id: project.id, hash } } })
  ```
  Un fichier identique d'un autre projet n'est plus jamais renvoyé comme doublon.
- Création encadrée : seul un `P2002` **dont la cible est bien `(project_id, hash)`**
  est interprété comme doublon (`err.meta.target` vérifié). Un `P2002` sur une
  autre contrainte, ou une cible absente, n'est **pas** deviné : l'erreur est
  remontée. Après un `P2002` valide, relecture du **couple projet/hash** uniquement.
- Toute autre erreur (panne DB, FK…) est **remontée** (plus de faux « déjà
  présent »).
- Le fichier déposé sur disque est supprimé s'il ne donne pas lieu à une ligne
  (doublon ou échec) : plus de PDF orphelins dans `uploads/pdfs/`.
- `deleteUpload` vérifie désormais que le `RawItem` appartient bien au projet de
  son `CollectionPlan` avant suppression (garde de cohérence).
- `deleteUpload` ne révèle plus l'existence d'un document d'un autre tenant :
  un identifiant étranger et un identifiant inexistant renvoient tous deux
  `404`, jamais `403` (pas d'oracle d'existence).

### 2.3 Collecte par plan (`collection.manager.ts`)

- `catch {}` génériques remplacés par une classification typée :
  - `P2002` **ciblant `(project_id, hash)`** → `duplicates++` (doublon réel
    intra-projet) ;
  - `P2002` sur une autre contrainte ou cible inconnue → `failed++` (jamais un
    faux doublon) ;
  - toute autre erreur → `failed++`, `sourceLog.errors++`, log `error` explicite.
- Nouveau compteur `failed` propagé dans les logs du `CollectionJob`
  (`progress`, `DONE`) et dans la valeur de retour.
- `filePath` déclaré hors du `try` pour permettre le nettoyage du PDF téléchargé
  quand l'insertion échoue (doublon ou erreur).
- Legacy `startCollection` :
  - hash préfixé par le projet : `sha256(`${projectId}_${rawHash}`)` ;
  - `upsert` sur ce hash scopé, `create` réutilise le même hash ;
  - `P2002` sur `contentHash` → `duplicates`, autre erreur (ou autre contrainte)
    → `failed` + log ;
  - retour enrichi `{ collected, duplicates, failed }` (champs additifs).

### 2.4 ETL legacy (`etl.service.ts`)

- `findFirst` inclut désormais explicitement `projectId` (le hash contenait déjà
  le projet ; l'intention est maintenant portée par la requête).
- `create` encadré : `P2002` **sur `contentHash`** (course entre `findFirst` et
  `create`) → `skipped++` ; toute autre erreur — y compris un `P2002` sur une
  autre contrainte — est propagée et comptée en `errors` par l'appelant.
- Comportement fonctionnel conservé (mêmes hash, mêmes compteurs, mêmes routes).

### 2.5 Cohérence projet / plan

- `RawItem.project_id` et `collection_plan_id` sont toujours dérivés du même plan
  (`project = plan.hypothesis.axis.objective.project`) dans la collecte et
  l'upload.
- La suppression d'un upload vérifie explicitement cette cohérence en base.

---

## 3. Migration Prisma générée et SQL

Migration : `backend/prisma/migrations/20261206150000_dedup_rawitem_project_hash/`

```sql
-- DropIndex
DROP INDEX "RawItem_hash_key";

-- CreateIndex
CREATE UNIQUE INDEX "RawItem_project_id_hash_key" ON "RawItem"("project_id", "hash");
```

Notes :

- Aucun `DROP`/`UPDATE` de données, aucune colonne modifiée.
- L'ancienne contrainte globale garantissait déjà l'unicité du couple
  `(project_id, hash)` : **toutes les lignes existantes satisfont la nouvelle
  contrainte**. Le pré-contrôle est néanmoins fourni §7 pour la production.
- Migration générée via `prisma migrate diff` (SQL revu) puis appliquée
  **uniquement à la base de développement locale** (`veille-db-1`, port hôte
  5434) pour exécuter les tests. `prisma migrate status` → *Database schema is up
  to date* (16 migrations).
- Client Prisma régénéré (`npx prisma generate`), type composite
  `project_id_hash` disponible.

---

## 4. Tests ajoutés et résultats exacts

### 4.1 Intégration base réelle (`deduplication.integration.spec.ts`)

Fixtures préfixées `dedup-*`, nettoyées en `afterAll` (aucune ligne résiduelle
vérifiée après exécution).

| # | Cas | Résultat |
|---|---|---|
| 1 | Même document 2× dans le même projet | ✅ 1 seule ligne, `P2002` |
| 2 | Même document dans 2 projets du même tenant | ✅ 2 lignes indépendantes |
| 3 | Même document dans 2 tenants | ✅ lecture croisée par couple projet/hash = `null` |
| 4 | Upload PDF identique dans 2 projets | ✅ 2 ids distincts, chacun dans son projet, même hash |
| 5 | Upload PDF répété dans le même projet | ✅ `duplicate: true`, id du projet courant, fichier orphelin supprimé |
| 6 | 2 uploads concurrents du même PDF | ✅ même id retourné, 1 seule ligne, pas de 500 |
| 7 | Panne DB simulée à la création | ✅ erreur remontée (pas de doublon), aucun enregistrement, fichier nettoyé |
| 8 | Suppression limitée au projet | ✅ ligne A supprimée, ligne B intacte |
| 9 | Deux contenus différents | ✅ aucun faux doublon |
| 10 | Suppression inter-tenant par id | ✅ `404` (pas `403`), document et fichier intacts |
| 11 | Lecture inter-tenant par plan | ✅ `403` |
| 12 | `P2002` sur une autre contrainte (upload) | ✅ erreur remontée, pas de doublon, fichier nettoyé |

Résultat : **12/12 PASS**.

### 4.2 Unitaires (`collection-manager-dedup.spec.ts`)

| # | Cas | Résultat |
|---|---|---|
| 1 | Hash legacy préfixé projet (A-legacy-min) | ✅ `sha256(projectId_rawHash)` sur `where` et `create` |
| 2 | Deux projets → deux hash distincts | ✅ |
| 3 | Legacy : `P2002` `contentHash` → doublon, autre erreur → échec | ✅ `{ duplicates: 1, failed: 1 }` |
| 4 | Plan : `P2002` `(project_id, hash)` → doublon, pas échec | ✅ logs `DONE` cohérents |
| 5 | Plan : `P2002` sur une autre contrainte | ✅ `duplicates: 0`, `failed: 1` |
| 6 | Legacy : `P2002` sur une autre contrainte | ✅ `duplicates: 0`, `failed: 1` |
| 7 | Plan : panne DB → échec + log, pas doublon | ✅ `failed: 1`, `sourceLog.errors: 1` |
| 8 | EtlService : hash préfixé conservé | ✅ `sha256('proj-1_url')` |
| 9 | EtlService : projets différents → hash différents | ✅ |
| 10 | EtlService : `P2002` `contentHash` de course → `skipped` | ✅ |
| 11 | EtlService : `P2002` autre contrainte → erreur visible | ✅ `errors: 1`, `skipped: 0` |
| 12 | EtlService : vraie erreur DB → `errors` | ✅ |

Résultat : **12/12 PASS**.

### 4.3 Suite complète

```
Test Suites: 1 failed, 20 passed, 21 total
Tests:       1 failed, 98 passed, 99 total
```

Seul échec : `src/scheduler/scheduler.service.spec.ts` — **préexistant**, lié à
un provider manquant dans le module de test (`SchedulerService` non résolu). Non
touché par cette mission.

### 4.4 Vérifications pré-production demandées par la revue

#### A. Précision de la gestion `P2002`

- Le code d'erreur seul ne suffit plus. Chaque site vérifie maintenant la
  **cible** de la contrainte (`err.meta.target`) :
  - `upload.service.ts` → `isProjectHashUniqueError` exige `project_id` **et**
    `hash` ;
  - `collection.manager.ts` → `isProjectHashUniqueError` pour `RawItem`,
    `isContentHashUniqueError` pour `RawData` ;
  - `etl.service.ts` → `isContentHashUniqueError`.
- Si la cible est absente, la violation **n'est pas** classée doublon : elle
  devient un échec visible. Aucune perte silencieuse.
- `RawItem` ne possède qu'une contrainte unique métier (`project_id, hash`) en
  plus de sa clé primaire `id` (uuid généré), mais la vérification reste
  explicite pour résister aux évolutions du schéma.
- Tests dédiés : cas 12 (intégration), cas 5/6/11 (unitaires) ci-dessus.

#### B. Sécurité des lectures et suppressions inter-organisations

- Seule route exposant un `RawItem` par identifiant : `DELETE
  /uploads/raw-item/:rawItemId`. Aucune route de lecture directe par id.
- `deleteUpload` résout le projet via le plan, puis applique la règle de la
  Phase 0 (propriétaire ou membre `ACTIF`). Un identifiant appartenant à un autre
  tenant renvoie **404**, exactement comme un identifiant inexistant : pas
  d'oracle d'existence, aucune suppression, aucun fichier effacé.
- `GET /uploads/plan/:planId` reste protégé par `assertPlanAccess` (`403`).
- Lecture par projet / plan (`processing`, `analyse`, `reports`,
  `ai-enrichment`, `evidence`, `insight-engine`) : toutes scopées par
  `OrgAccessService` (Phase 0), aucune lecture `RawItem` par hash hors upload.
- Tests dédiés : cas 10 et 11 (intégration).
- Limite connue : le test couvre la couche service, pas le routage HTTP complet
  (JWT + guards) ; un test adversarial API bout-en-bout reste à planifier.

#### C. Cohérence de la migration

Vérifié sur la base cible accessible (locale, `veille-db-1`) :

| Contrôle | Résultat |
|---|---|
| `_prisma_migrations` | `20261206150000_dedup_rawitem_project_hash` appliquée, `rolled_back_at` vide, `applied_steps_count = 1` |
| Ancien index `RawItem_hash_key` | absent |
| Nouvel index `RawItem_project_id_hash_key` | présent, `UNIQUE (project_id, hash)` |
| Index `RawItem_pkey` / `project_id` / `collection_plan_id` | présents (intacts) |
| `prisma migrate status` | *Database schema is up to date* (16 migrations) |
| Doublons `(project_id, hash)` | 0 |
| Sauvegarde `pg_dump -Fc` | 188 Ko, créée |
| Restauration dans base jetable | 25 `RawItem`, 16 migrations, 4 index — **identiques à la source** |
| SQL de migration rejoué sur copie remise dans l'état « avant » | ✅ ancien index supprimé, nouvel index composite créé |
| SQL de rollback rejoué sur la même copie | ✅ nouvel index supprimé, ancien index global recréé |
| Base jetable | supprimée après contrôle |

> ⚠️ La **production** n'est pas accessible depuis cet environnement (aucun
> fichier d'environnement de production, aucune URL de base cible). Les mêmes
> contrôles doivent être rejoués sur la base cible avant `migrate deploy` : ils
> sont fournis §7.2. Rien n'a été appliqué en production.

Le SQL exact et le rollback sont en §3 et §8. Le rollback d'index n'est sûr que
tant qu'aucune ligne dupliquée inter-projets n'a été créée après migration.

---

## 5. Résultats TypeScript et build

| Commande | Résultat |
|---|---|
| `npx tsc --noEmit` | ✅ 0 erreur |
| `npm run build` (`nest build`) | ✅ OK |
| `npx prisma generate` | ✅ client régénéré (type `project_id_hash`) |
| `npx prisma migrate status` (local) | ✅ *Database schema is up to date* |

---

## 6. Risques et limites restantes

### 6.1 🟡 Duplication de stockage (assumée)
Option A stocke le document (texte + éventuel PDF) **une fois par projet**. Coût :
linéaire en nombre de projets. À surveiller via la requête de volumétrie de
l'audit (§5.2). Évolution possible vers un stockage documentaire centralisé
(option C) sans casser l'API, mais hors périmètre.

### 6.2 🟡 Hash non salé
`sha256(contenu)` reste identique entre tenants. L'oracle inter-tenant est fermé
côté API (plus d'id renvoyé), mais un HMAC par tenant supprimerait aussi
l'inférence par calcul de hash. Non requis pour cette étape.

### 6.3 🟡 Hash RSS/WEB basé sur `titre+url`
Une mise à jour de contenu d'un article n'est pas vue comme un nouveau document.
Comportement inchangé, indépendant de la déduplication.

### 6.4 🟡 Contrainte d'appartenance en base
`RawItem.project_id` et `collection_plan_id` ne sont pas liés par une FK
composite : la cohérence est garantie par le code (et vérifiée à la suppression
d'upload), pas par PostgreSQL. À étudier plus tard.

### 6.5 🟠 Production non contrôlée
Les volumes et doublons de production n'ont pas été inspectés (mission locale).
La cohérence de la migration et la restaurabilité de la sauvegarde ont été
vérifiées **en local** (§4.4 C), pas sur la base cible. Les requêtes de
pré-contrôle §7.2 restent **obligatoires** avant migration.

### 6.8 🟡 `P2002` sans cible fournie
Si Prisma ne renseigne pas `err.meta.target`, la violation n'est pas classée
doublon : elle devient un échec visible (`failed`/`errors`). Choix conservateur
(préférer une alerte à une perte silencieuse). Prisma renseigne normalement la
cible sur PostgreSQL.

### 6.6 🟡 Sémantique de hash legacy hétérogène
`EtlService` : `sha256(projectId_lien)`.
`CollectionManager.startCollection` : `sha256(projectId_sha256(titre+url))`.
Les deux sont scopés projet et ne se bloquent pas entre projets, mais un même
document collecté par les deux chemins peut produire deux lignes `RawData`
différentes. Limite déjà présente, sans impact multi-tenant.

### 6.7 🟡 Document déjà perdus avant migration
Les documents qu'un 2e projet n'a pas pu conserver restent absents : ils ne
peuvent être récupérés que par une **relance de collecte** (idempotente après
migration), pas par copie manuelle. Non exécuté (hors autorisation).

---

## 7. Procédure de sauvegarde et de migration en production

> À exécuter uniquement après autorisation explicite et dans une fenêtre de
> maintenance.

### 7.1 Sauvegarde

```bash
# Sauvegarde logique complète
pg_dump --format=custom --file=veille_avant_dedup_$(date +%Y%m%d_%H%M).dump "$DATABASE_URL"

# Compteurs de référence
psql "$DATABASE_URL" -c 'SELECT count(*) FROM "RawItem";'
psql "$DATABASE_URL" -c 'SELECT count(*) FROM "RawData";'
```

**Sauvegarde restaurable — déjà vérifiée en local** : `pg_dump -Fc` puis
`pg_restore` dans une base jetable a redonné 25 `RawItem`, 16 migrations et
4 index identiques à la source (base jetable supprimée ensuite). Rejouer ce
contrôle sur la sauvegarde de production **avant** de migrer :

```bash
createdb veille_restore_check
pg_restore --dbname=veille_restore_check veille_avant_dedup_*.dump
psql veille_restore_check -c 'SELECT count(*) FROM "RawItem";'
psql veille_restore_check -c '\d "RawItem"'
dropdb veille_restore_check
```

### 7.2 Pré-contrôles (lecture seule, obligatoires)

```sql
-- Doit retourner 0 ligne
SELECT project_id, hash, count(*)
FROM "RawItem"
GROUP BY project_id, hash
HAVING count(*) > 1;

-- Doit retourner 0
SELECT count(*) FROM "RawItem" WHERE hash IS NULL OR hash = '';

-- Doublons legacy éventuels
SELECT "contentHash", count(*) FROM "RawData"
GROUP BY "contentHash" HAVING count(*) > 1;

-- Documents déjà perdus (informationnel)
SELECT article_url, count(DISTINCT project_id) AS projets
FROM "RawItem"
WHERE article_url IS NOT NULL
GROUP BY article_url HAVING count(DISTINCT project_id) > 1;

-- Volumétrie (arbitrage stockage)
SELECT project_id, count(*),
       pg_size_pretty(sum(octet_length(coalesce(content_raw, '')))) AS texte
FROM "RawItem" GROUP BY project_id ORDER BY 2 DESC;
```

### 7.3 Migration

```bash
# 1. Vérifier que la migration est la seule en attente
npx prisma migrate status

# 2. Appliquer (arrêter API + scheduler au préalable)
npx prisma migrate deploy

# 3. Vérifier l'index
psql "$DATABASE_URL" -c '\d "RawItem"'
# attendu : "RawItem_project_id_hash_key" UNIQUE (project_id, hash)
#           et plus de "RawItem_hash_key"
```

### 7.4 Vérification post-migration

```sql
SELECT project_id, hash, count(*) FROM "RawItem"
GROUP BY project_id, hash HAVING count(*) > 1;   -- 0 ligne
```

Puis redémarrer l'API et le scheduler, surveiller `duplicates` / `failed` dans les
`CollectionJob.logs`.

---

## 8. Procédure de rollback

### 8.1 Rollback immédiat (avant nouvelles collectes inter-projets)

```sql
DROP INDEX "RawItem_project_id_hash_key";
CREATE UNIQUE INDEX "RawItem_hash_key" ON "RawItem"("hash");
```

> Ce rollback n'est possible que si aucune ligne dupliquée inter-projets n'a été
> créée depuis la migration. Sinon, la recréation de l'index global échouera.
> **Le tester d'abord sur la base de restauration jetable**, jamais directement
> en production :

```bash
psql veille_restore_check -c 'DROP INDEX "RawItem_project_id_hash_key"; CREATE UNIQUE INDEX "RawItem_hash_key" ON "RawItem"("hash");'
psql veille_restore_check -c '\d "RawItem"'
```

### 8.2 Rollback complet

```bash
# Restauration de la sauvegarde
pg_restore --clean --if-exists --dbname="$DATABASE_URL" veille_avant_dedup_*.dump
```

Puis redéployer le code précédent. **Le rollback détruit les données créées
après la sauvegarde : opération destructive, à valider explicitement.**

---

## 9. Commandes à exécuter pour les prochaines étapes

### 9.1 Récupération des documents perdus (après migration autorisée)

Aucun script fourni dans cette mission. Procédure recommandée :

1. Exécuter la requête §7.2 « documents déjà perdus » et archiver le résultat.
2. Relancer les plans concernés depuis l'interface ou via l'API
   (`POST /collection-engine/plans/:id/run`) avec un compte autorisé.
3. Comparer `RawItem` par projet avant/après ; vérifier `duplicates`/`failed`.
4. Ne jamais copier un `RawItem` d'un projet vers un autre à la main.

### 9.2 Contrôle de non-régression

```bash
npx tsc --noEmit
npm run build
npx jest --runInBand
```

### 9.3 Points bloqués en attente d'autorisation

- Application de la migration en production.
- Relance des collectes pour récupérer les documents perdus.
- Commit / push / déploiement.
- P3.4 et audit de généricité (hors périmètre de cette mission).

---

## 10. Architecture, fonctionnement et plan d'amélioration

### 10.1 Ce qui change dans l'architecture

**Avant** : la déduplication était un verrou **global** sur le contenu. Un
document n'existait qu'une seule fois dans toute la plateforme, quel que soit le
projet. Le multi-tenant était donc structurellement impossible pour les
documents partagés.

**Après** : la déduplication est un verrou **par projet**. La clé d'identité d'un
document est désormais `(project_id, hash)`. Le projet devient l'unité
d'isolation documentaire, ce qui est cohérent avec le modèle d'accès de la
Phase 0 (accès projet) et avec le modèle commercial (projets indépendants par
organisation).

```
Organisation A ── Projet A1 ── RawItem(hash H)
                └ Projet A2 ── RawItem(hash H)   ← autorisé
Organisation B ── Projet B1 ── RawItem(hash H)   ← autorisé, aucune lecture croisée
```

### 10.2 Ce qui change dans le fonctionnement

| Aspect | Avant | Après |
|---|---|---|
| 2e projet collectant le même article | item perdu, compté « doublon » | item conservé dans son projet |
| Upload PDF d'un fichier déjà présent ailleurs | id d'un autre projet renvoyé | upload normal dans le projet courant |
| Panne DB pendant la collecte | comptée « doublon », invisible | comptée `failed`, loguée |
| Course entre 2 uploads identiques | HTTP 500 possible | réponse `duplicate: true` cohérente |
| PDF téléchargé mais non enregistré | fichier orphelin sur disque | fichier supprimé |
| Legacy `RawData` | ligne d'un autre projet réutilisée | hash préfixé projet, plus de réutilisation |

### 10.3 Plan d'amélioration (proposé, non engagé)

1. **Court terme** — contrôles production + migration + relance des collectes
   (procédures §7 et §9.1).
2. **Court terme** — tests adversariaux d'isolation inter-organisations au niveau
   API (Phase 0) : lecture d'ids d'un autre tenant, uploads, jobs, exports.
3. **Moyen terme** — HMAC de hash par tenant (suppression de l'oracle par calcul
   de hash) avec stratégie de backfill dédiée.
4. **Moyen terme** — contrainte d'appartenance `RawItem(project_id,
   collection_plan_id)` → plan du même projet, au niveau PostgreSQL.
5. **Long terme** — stockage documentaire centralisé (option C) si le coût de
   duplication devient significatif : `Document` + `ProjectDocument`, sans
   changer le contrat d'API.
6. **Long terme** — versionnement de contenu (détecter les mises à jour d'un
   article dont l'URL ne change pas).

### 10.4 Ce qui reste / ce qui bloque

| Élément | État |
|---|---|
| Corrections locales (schéma, code, tests) | ✅ fait |
| Migration préparée et revue | ✅ fait (SQL vérifié) |
| Migration appliquée en **production** | ⛔ en attente d'autorisation |
| Relance des collectes de récupération | ⛔ en attente d'autorisation |
| Contrôles de volumétrie production | ⛔ à exécuter (accès prod requis) |
| Tests adversariaux inter-organisations | ⏳ à planifier (après migration) |
| P3.4 (branchement qualification API/UI) | ⛔ non démarré |
| Audit de généricité (dont `geo-matcher.ts`, 24 pays) | ⏳ audit déjà livré, corrections non engagées |
| Commit / push / déploiement | ⛔ non effectués |
