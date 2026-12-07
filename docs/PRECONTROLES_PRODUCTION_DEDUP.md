# Précontrôles production — déduplication multi-projets / multi-tenant

**Date** : 2026-12-06
**Environnement contrôlé** : serveur `vps-0d2e993e` (`<IP_VPS_PROD>` masquée), conteneur
`veille-db-1`, PostgreSQL 15.17, base `veille_db`, schéma `public`.
**Mode** : SSH + `docker exec` en **lecture seule**. Aucun secret affiché (les
identifiants sont lus depuis les variables du conteneur). Aucune écriture, aucune
migration, aucune collecte, aucun redémarrage.

---

## 0. Résumé exécutif

| Point | Conclusion |
|---|---|
| Compatibilité des données avec `@@unique([project_id, hash])` | ✅ **GO** — 0 doublon de hash, 0 incohérence, 0 orphelin |
| Format des hash existants | ✅ Déjà compatible : `sha256(titre‖url)` (100 % des lignes), **aucun backfill nécessaire** |
| Correction de la migration | ✅ Déjà validée en local (§4.4 du rapport d'implémentation) |
| Sauvegarde restaurable récente | ❌ **Absente** — seule sauvegarde du 2026-03-06, antérieure à `RawItem` |
| Écart de migrations | ⚠️ **5 migrations en attente**, pas seulement la déduplication |
| Code déployé | ⚠️ Image obsolète (ancien `catch { duplicates++ }`), sans le correctif |
| Verdict opérationnel | 🔴 **NO-GO en l'état** — GO technique sous conditions (§12) |

### Découverte majeure : la perte de documents est confirmée et mesurable

Le code **actuellement déployé** avale silencieusement toute erreur d'insertion :

```ts
} catch {
  duplicates++;
}
```

Or la production stocke `hash = sha256(title + article_url)` **sans le projet**
(15 819/15 819 lignes vérifiées). Sous l'index global `RawItem_hash_key`, un même
article ne peut donc exister que dans **un seul projet** : le second projet qui
collecte le même article reçoit un `P2002`, compté à tort comme « doublon », et
**perd le document sans aucune trace**.

Estimation bornée : **≈ 6 463 documents** manquants sur **10 projets**, via 24
sources partagées entre plusieurs plans (§8). Ces documents ne sont **pas
récupérables depuis la base** — ils devront être recollectés après migration.

---

## 1. Cadre et méthode

Les requêtes proviennent de `docs/AUDIT_DEDUPLICATION_MULTI_TENANT.md` §5.2 et
ont été complétées par des contrôles propres à la base cible :

1. connexion et identité de la base ;
2. index de `RawItem` / `RawData` ;
3. état et intégrité de `_prisma_migrations` (checksums) ;
4. doublons, hash invalides, cohérence projet/plan/`ProcessedItem`/`EnrichedItem` ;
5. volumétrie et estimation des documents perdus ;
6. sauvegardes disponibles ;
7. infrastructure (volumes, uploads, schedulers, disque).

Aucune commande n'a écrit en base. Aucun fichier n'a été créé sur le serveur.

---

## 2. Connexion à la base cible

```
base            : veille_db
rôle connecté   : eya
version         : PostgreSQL 15.17
```

Le conteneur `veille-db-1` n'expose aucun port sur l'hôte (réseau Docker
interne) : l'accès se fait uniquement via `docker exec`. Avertissement non
bloquant :

```
WARNING: database "veille_db" has no actual collation version, but a version was recorded
```

(Collation héritée d'une restauration ; cosmétique, sans impact sur la migration.)

---

## 3. Index actuels

| Table | Index | Définition |
|---|---|---|
| `RawItem` | `RawItem_hash_key` | `UNIQUE (hash)` ← **index global à remplacer** |
| `RawItem` | `RawItem_pkey` | `UNIQUE (id)` |
| `RawItem` | `RawItem_project_id_idx` | `(project_id)` |
| `RawItem` | `RawItem_collection_plan_id_idx` | `(collection_plan_id)` |
| `RawData` | `RawData_contentHash_key` | `UNIQUE ("contentHash")` |
| `RawData` | `RawData_pkey` | `UNIQUE (id)` |

- L'index composite `RawItem_project_id_hash_key` **n'existe pas** → état « avant migration » conforme.
- Contraintes de `RawItem` : **uniquement** `RawItem_pkey`. `project_id` et
  `collection_plan_id` n'ont **aucune FK** → la création de l'index unique ne
  peut pas être bloquée par une contrainte référentielle.
- `RawData` est **vide** (0 ligne) → la stratégie A-legacy-min est sans impact.

---

## 4. État de `_prisma_migrations`

| Élément | Valeur |
|---|---|
| Lignes dans `_prisma_migrations` | 13 |
| Migrations distinctes appliquées | **11** |
| Migrations en attente (référentiel local) | **5** |
| Lignes en double | 2 (une tentative annulée + une réussie, `applied_steps_count = 0`) |

Les deux doublons (`20260520000000_rbac_profile_org_codes`,
`20260601202001_make_project_perimeter_value_nullable`) correspondent à un
rollback suivi d'une réapplication ; **non bloquant**.

### 4.1 Les 5 migrations en attente

| Migration | Nature | Risque |
|---|---|---|
| `20261202192919_add_evidence_qcv_versioning` | nouvelle table `Evidence`, colonnes additives | faible |
| `20261203120000_source_registry_attempts_status_reason` | nouvelles tables `SourceRegistry*`, `ProjectSourceOverride` | faible |
| `20261203140000_qcv_evidence_visibility` | colonnes additives sur `EnrichedItem` / `Evidence` | faible |
| `20261204170000_p3_qualification_schema` | `ProjectKeyword`, `Competitor`, `DocumentQualification`, colonnes `Project` | faible |
| `20261206150000_dedup_rawitem_project_hash` | **objet de la mission** | faible |

Contrôles de sûreté sur ces 5 fichiers :

- **aucune** instruction `UPDATE`, `DELETE`, `TRUNCATE`, `DROP TABLE`,
  `DROP COLUMN`, changement de type ou `SET NOT NULL` ;
- aucun `ADD COLUMN ... NOT NULL` sans `DEFAULT` ;
- index uniques créés soit sur des **tables neuves** (donc vides), soit sur
  `ProcessedItem(project_id, id)` où `id` est déjà clé primaire → unicité
  garantie par construction ;
- les 4 tables P3 (`Evidence`, `EnrichedItemVersion`, `SourceRegistry`,
  `ProjectKeyword`, `Competitor`, `DocumentQualification`) sont bien **absentes**
  de la production, ce qui confirme que le décalage est réel et non un simple
  problème de comptabilité Prisma.

⚠️ Conséquence directe : `prisma migrate deploy` appliquerait **les 5
migrations d'un coup**, pas seulement la déduplication. Ce point dépasse
l'autorisation donnée (déduplication seule) et doit être arbitré (§12).

> Remarque : `npx prisma migrate status` exécuté **dans le conteneur API
> actuel** répond « Database schema is up to date! » parce que cette image
> ancienne ne contient que **11** dossiers de migration. Ce résultat est
> trompeur : le référentiel local en compte 16.

### 4.2 Intégrité des checksums

Les **11 checksums** enregistrés en production ont été comparés aux
`sha256` des fichiers `prisma/migrations/*/migration.sql` locaux :
**11/11 identiques**. Aucune dérive, aucun fichier de migration modifié après
application.

---

## 5. Résultats des requêtes de contrôle (§5.2 de l'audit)

| Contrôle | Attendu | Production |
|---|---|---|
| Doublons de `RawItem.hash` | 0 | **0** |
| Doublons de `RawData.contentHash` | 0 | **0** |
| Hash nuls / vides | 0 | **0** |
| Hash non-SHA256 (64 hex) | 0 | **0** |
| `article_url` présent sur plusieurs projets | information | **654** |
| `title` présent sur plusieurs projets | information | **239** |
| `RawItem.project_id` ≠ projet du plan | 0 | **0** |
| `ProcessedItem.project_id` ≠ `RawItem.project_id` | 0 | **0** |
| `EnrichedItem.project_id` ≠ `ProcessedItem.project_id` | 0 | **0** |
| `RawItem` sans projet | 0 | **0** |
| `RawItem` sans plan | 0 | **0** |

**Conclusion** : aucune donnée n'entre en conflit avec la contrainte composite.
Les 654 URL et 239 titres partagés entre projets expliquent la perte : dès que
`title + url` sont identiques, le hash l'est aussi, et l'index global interdit la
seconde insertion.

### 5.1 Format réel des hash (contrôle décisif)

Recalcul de `sha256(titre ‖ article_url)` sur chaque ligne :

| `source_type` | Lignes | Hash recalculé = hash stocké |
|---|---|---|
| `RSS` | 12 404 | **12 404 (100 %)** |
| `WEB` | 3 415 | **3 415 (100 %)** |
| `UPLOAD` | 2 | 0 % (hash = `sha256(fichier)`, attendu) |

👉 Le hash est **déjà un empreinte de contenu, indépendante du projet**. La
migration ne change donc **pas** la valeur des hash existants : dans chaque
projet, la déduplication intra-projet continue de fonctionner, et **aucun
backfill n'est nécessaire**. Seule l'unicité inter-projets est relâchée.

---

## 6. Volumétrie

| Métrique | Production |
|---|---|
| Taille de la base | 99 MB |
| Projets | 87 |
| Organisations | 5 |
| Utilisateurs | 35 |
| `RawItem` | 15 821 |
| `RawItem` UPLOAD | 2 |
| `RawData` (legacy) | 0 |
| `ProcessedItem` / `EnrichedItem` | 590 / 469 |
| Projets avec au moins un `RawItem` | 17 |
| Texte cumulé (`content_raw`) | 88 MB |
| `RSS` / `WEB` / `UPLOAD` | 12 404 / 3 415 / 2 |
| Plans de collecte (actifs) | 68 (68) |
| Plans dus à l'instant du contrôle | **1** |
| Dernier job terminé | 2026-12-06 14:00:08 |
| Disque serveur | 20 Go libres (73 % utilisé) |

Top projets : `9a4bf191…` (5 747 items, 36 MB), `81aa61da…` (4 706, 32 MB),
`1b44fd6f…` (2 008, 7,5 MB).

---

## 7. Sauvegardes disponibles

| Fichier | Date | Taille | Contenu |
|---|---|---|---|
| `/srv/shared/backups/veille_db.sql` | 2026-03-06 | 17 Ko | 13 tables, **pas de table `RawItem`** |
| `/srv/shared/backups/veille_project_2026-03-06_0841.tar.gz` | 2026-03-06 | 32 Mo | archive projet (code/config) |

**Aucune sauvegarde récente de la base.** Le dump de mars est antérieur à
l'introduction de `RawItem` (il ne contient que l'ancien modèle `RawData`) : il
ne constitue **pas** un point de restauration acceptable pour cette migration
(perte de 9 mois de données). Aucun cron de sauvegarde (`crontab` admin vide,
`/etc/cron.d` sans entrée veille).

👉 **Créer et tester une sauvegarde fraîche est un prérequis bloquant.**

---

## 8. Documents perdus — estimation

Sources partagées entre plusieurs plans : **24 URL**. Pour chaque document
présent dans un projet, on compte comme « manquant » toute occurrence attendue
dans un autre projet qui surveille la même source, sur la fenêtre de publication
commune, et qui ne possède pas le couple `(title, article_url)`.

| Métrique | Valeur |
|---|---|
| Sources partagées entre plans | 24 |
| Documents potentiellement perdus | **6 463** |
| Projets impactés | **10** |

Détail par projet (docs manquants) :

| Projet | Manquants |
|---|---|
| `ee45fc11-7bfd-4e66-8a7d-c76aad815fe4` | 2 188 |
| `9a4bf191-93cb-43cd-8da7-bce20cecb293` | 1 943 |
| `d345df64-af0d-45b9-be74-aa12a5b33de8` | 1 521 |
| `18aaf0a3-eac1-486e-8133-086ef2d1278d` | 368 |
| `97e421aa-5316-486c-9364-e30d7b4b5f0e` | 147 |
| `81aa61da-d5b7-4898-abb6-ba614f58a2e5` | 131 |
| `49fe150e-f389-4b45-bb9f-33eccee73da2` | 59 |
| `1b44fd6f-c6d9-4a81-8451-5a98513b0ef1` | 58 |
| `b8a9f8ca-955a-411f-a166-643e0585800f` | 19 |
| `c2a2c671-308f-4c48-a292-576fa113cfef` | 15 |
| autres (`247c41da…`, `f10136ce…`) | 12 + 2 |

**Nature de l'estimation** : borne **haute**. Elle suppose que chaque projet
surveillant une source aurait dû recevoir tous les documents publiés pendant sa
fenêtre d'activité. Les filtres de mots-clés par projet et les limites de pagination
des flux peuvent réduire le chiffre réel. La perte n'en est pas moins **structurelle
et certaine** : un couple `(title, url)` identique ne peut pas coexister dans deux
projets sous l'index global actuel.

Exemples parlants :

| Source | Projet A | Projet B | Projet C |
|---|---|---|---|
| `techcrunch.com/category/artificial-intelligence/feed/` | 1 605 | 59 | 1 |
| `bbc.com/news/topics/ce1qrvleleqt` | 1 304 | 1 039 | 828 |
| `technologyreview.com/feed/` | 402 | 47 | — |
| `africanmanager.com/feed/` | 138 | 3 | — |

Ces écarts, sur des flux identiques, sont la signature de la perte silencieuse.

---

## 9. Anomalies d'infrastructure

| # | Anomalie | Impact |
|---|---|---|
| A1 | Le conteneur `veille-api-1` n'a **aucun volume monté** | Les fichiers uploadés vivent dans le conteneur : tout redéploiement les efface |
| A2 | Les 2 `file_path` en base (`/app/uploads/pdfs/…`) sont **absents** du conteneur (`/app/uploads` vide) | Les 2 PDF uploadés sont **déjà perdus** (perte antérieure, hors mission) |
| A3 | Le code déployé date de **6 jours** (`/srv/veille` à `408b6dc`, image sans le correctif) | L'image ne contient ni le nouveau code ni les 5 migrations |
| A4 | Les changements locaux ne sont **pas commités** | Impossible de déployer depuis git ; build nécessaire depuis le worktree |
| A5 | Scheduler actif : 68 plans, 1 dû, dernier job à 14:00 | Une migration pendant l'activité peut se chevaucher avec une collecte |
| A6 | Titre d'un UPLOAD = `srvveillefrontendsrcpageswizardCreateProjectWizard.tsx` | Upload utilisateur erroné, sans lien avec la mission |

---

## 10. Comparaison local ↔ production

| Métrique | Local (`veille_db`, port 5434) | Production |
|---|---|---|
| Projets | 1 | 87 |
| Organisations | 1 | 5 |
| Utilisateurs | 2 | 35 |
| `RawItem` | 25 | 15 821 |
| `RawData` | 0 | 0 |
| `ProcessedItem` / `EnrichedItem` | 25 / 25 | 590 / 469 |
| Doublons de hash | 0 | 0 |
| Hash invalides | 0 | 0 |
| Incohérences projet/plan/processed | 0 | 0 |
| Orphelins | 0 | 0 |
| Index global `RawItem_hash_key` | supprimé (après migration locale) | **présent** |
| Index composite | présent | **absent** |
| Migrations appliquées | 16 | 11 |
| Format de hash moderne | `sha256(titre‖url)` | `sha256(titre‖url)` |

Le comportement du hash est **identique** entre local et production : la
migration a été testée localement sur le même format de données que celui qui
sera rencontré en production.

---

## 11. Décision technique

### 🔴 NO-GO pour une exécution immédiate

Trois blocages non techniques s'opposent à la fenêtre de maintenance :

1. **Aucune sauvegarde restaurable récente** (le dump de mars ne contient pas
   `RawItem`). Le rollback serait impossible en cas de problème.
2. **5 migrations en attente**, pas une : `prisma migrate deploy` appliquerait
   aussi les 4 migrations P3, ce qui dépasse l'autorisation « déduplication
   seule ».
3. **Image déployée obsolète** et uploads non persistés : le déploiement du
   correctif nécessite un build depuis le worktree non commité et une sauvegarde
   préalable du contenu de `/app/uploads`.

### ✅ GO technique sur le fond

Sous réserve des prérequis ci-dessous, **rien ne bloque la migration elle-même** :

- 0 doublon, 0 hash invalide, 0 incohérence, 0 orphelin ;
- hash déjà scopés par contenu → **aucun backfill**, aucun risque de casser la
  déduplication intra-projet ;
- SQL de migration et de rollback **rejoués avec succès** sur une copie ;
- checksums 11/11 conformes ;
- migration purement additive pour les données (index uniquement).

---

## 12. Prérequis pour la fenêtre de maintenance

| # | Prérequis | Responsable |
|---|---|---|
| P1 | **Sauvegarde fraîche** `pg_dump -Fc` de `veille_db`, restaurée et vérifiée dans une base jetable | à autoriser |
| P2 | **Arbitrage de périmètre** : appliquer les 5 migrations (P3 + dedup) **ou** appliquer uniquement le SQL de déduplication puis `prisma migrate resolve --applied 20261206150000_dedup_rawitem_project_hash` | décision requise |
| P3 | **Build/déploiement** depuis le worktree (aucun commit autorisé) ou gel explicite du code | décision requise |
| P4 | **Sauvegarde de `/app/uploads`** avant recréation du conteneur API (volume absent) | à autoriser |
| P5 | **Arrêt de l'API** (qui porte le scheduler) pendant la migration ; vérifier `CollectionJob` sans job en cours | à autoriser |
| P6 | Après migration : vérifier `\d "RawItem"`, lancer la requête anti-doublon (§13), puis redémarrer et surveiller `duplicates` / `failed` | à autoriser |
| P7 | Prévoir la **recollecte des ≈ 6 463 documents perdus** après migration (phase dédiée) | à planifier |

---

## 13. Annexe — SQL exact rejoué (lecture seule)

```sql
-- Volumétrie
SELECT 'Project' AS t, count(*) FROM "Project"
UNION ALL SELECT 'Organisation', count(*) FROM "Organisation"
UNION ALL SELECT 'User', count(*) FROM "User"
UNION ALL SELECT 'RawItem', count(*) FROM "RawItem"
UNION ALL SELECT 'RawData', count(*) FROM "RawData"
UNION ALL SELECT 'ProcessedItem', count(*) FROM "ProcessedItem"
UNION ALL SELECT 'EnrichedItem', count(*) FROM "EnrichedItem";

-- Index
SELECT indexname, indexdef FROM pg_indexes
WHERE tablename IN ('RawItem','RawData') ORDER BY tablename, indexname;

-- Doublons et validité des hash
SELECT count(*) FROM (SELECT hash FROM "RawItem" GROUP BY hash HAVING count(*) > 1) x;
SELECT count(*) FILTER (WHERE hash IS NULL OR hash = '') AS vides,
       count(*) FILTER (WHERE hash !~ '^[0-9a-f]{64}$') AS non_sha256
FROM "RawItem";

-- Cohérence projet / plan
SELECT count(*) FROM "RawItem" r
JOIN "CollectionPlan" p ON p.id = r.collection_plan_id
JOIN "ProjectHypothesis" h ON h.id = p.hypothesis_id
JOIN "ProjectAxis" a ON a.id = h.axis_id
JOIN "ProjectObjective" o ON o.id = a.objective_id
WHERE o.project_id <> r.project_id;

-- Cohérence ProcessedItem / EnrichedItem
SELECT count(*) FROM "ProcessedItem" pi
JOIN "RawItem" r ON r.id = pi.raw_item_id WHERE pi.project_id <> r.project_id;
SELECT count(*) FROM "EnrichedItem" e
JOIN "ProcessedItem" pi ON pi.id = e.processed_item_id WHERE e.project_id <> pi.project_id;

-- Format de hash
SELECT source_type, count(*) AS total,
       count(*) FILTER (
         WHERE encode(sha256(convert_to(coalesce(title,'')||coalesce(article_url,''),'UTF8')),'hex') = hash
       ) AS match_global
FROM "RawItem" GROUP BY source_type;

-- Estimation des documents perdus
WITH plan_project AS (
  SELECT DISTINCT cps.source_url, o.project_id
  FROM "CollectionPlanSource" cps
  JOIN "CollectionPlan" cp ON cp.id = cps.collection_plan_id
  JOIN "ProjectHypothesis" h ON h.id = cp.hypothesis_id
  JOIN "ProjectAxis" a ON a.id = h.axis_id
  JOIN "ProjectObjective" o ON o.id = a.objective_id
),
shared AS (SELECT source_url FROM plan_project GROUP BY 1 HAVING count(DISTINCT project_id) > 1),
win AS (
  SELECT source_url, project_id, min(published_at) AS lo, max(published_at) AS hi
  FROM "RawItem" WHERE source_url IN (SELECT source_url FROM shared) GROUP BY 1,2
),
docs AS (
  SELECT DISTINCT source_url, title, article_url, published_at
  FROM "RawItem" WHERE source_url IN (SELECT source_url FROM shared)
)
SELECT count(*) AS docs_potentiellement_perdus
FROM docs d
JOIN plan_project pp ON pp.source_url = d.source_url
JOIN win w ON w.source_url = d.source_url AND w.project_id = pp.project_id
WHERE d.published_at BETWEEN w.lo AND w.hi
  AND NOT EXISTS (
    SELECT 1 FROM "RawItem" x
    WHERE x.source_url = d.source_url AND x.project_id = pp.project_id
      AND x.title IS NOT DISTINCT FROM d.title
      AND x.article_url IS NOT DISTINCT FROM d.article_url
  );
```

---

## 14. Interdictions respectées

- ❌ Aucun `prisma migrate deploy`
- ❌ Aucune modification de schéma
- ❌ Aucune modification de données
- ❌ Aucune collecte lancée
- ❌ Aucun scheduler relancé
- ❌ Aucun backfill
- ❌ Aucun commit, push ou déploiement

**Arrêt après les précontrôles** — en attente d'une nouvelle autorisation
explicite pour la fenêtre de maintenance.
