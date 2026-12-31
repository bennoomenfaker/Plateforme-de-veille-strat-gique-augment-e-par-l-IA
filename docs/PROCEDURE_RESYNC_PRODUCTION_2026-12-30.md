# Procédure de resynchronisation production (`/srv/veille`) — 2026-12-30

Objectif : aligner le code de production (`admin@91.134.139.163:/srv/veille`, HEAD `408b6dc` du 29/11) sur `b4d66e4` (`origin/main` au 31/12) **sans perte de données**, et rendre le démarrage de l'API robuste face aux migrations en attente.

> ⚠️ **Statut au 2026-12-31 : procédure préparée, NON exécutée sur le serveur.** Aucune écriture n'a été faite dans `veille_db` côté serveur. Le correctif CH-9 et les deux `@Optional()` NestJS sont désormais dans `origin/main` (`b4d66e4`), et les 3 checks CI de ce commit sont verts.

## 1. Constat

| Élément | Production (`veille_db`) | Local (`b4d66e4`) |
|---|---|---|
| HEAD git | `408b6dc` (29/11) | `b4d66e4` (= `origin/main`) |
| Migrations appliquées | 13 noms distincts (2 doublons dans `_prisma_migrations`), dernière `20261016120000_normalize_email_case` | 35 migrations (ajout de `20261231100000_information_criticality`) |
| Tables (`public`) | 35 (dont `_prisma_migrations`) | 66 (miroir prod : 64 + `InformationCriticality` + `_prod_trendpoint_doublons_20261230`) |
| `CMD` API | `npx prisma migrate deploy && node dist/main` (`backend/Dockerfile`) | identique |
| Collation | `en_US.utf8`, `datcollversion=2.41` enregistrée mais absente (PG 15.17) | `datcollversion` vide (PG 15.18) |

Données prioritaires confirmées côté serveur et importées en local :

- `fakerbennoomen@gmail.com` (`a6b59d4f-2491-425d-9425-fcd6ed3dd0b7`, « Faker BEN NOOMEN », `ORGANISATION`, `ACTIF`)
- org `a1c99b44-9f19-4906-aac2-ad2d06bf1cdf` (« my company », `PROPRIETAIRE` = ce user, 5 membres côté serveur)
- projets `97e421aa-5316-486c-9364-e30d7b4b5f0e` (« Cellule de veille Tunisie Booking ») et `81aa61da-d5b7-4898-abb6-ba614f58a2e5` (« NBC — Radar SaaS B2B & IA »), `is_deleted=f`

Sauvegardes locales (source de vérité des données serveur) : `~/backups/veille/db/`

- `20261230_veille_db_prod.dump` (41 Mo, SHA-256 `e83e02257524aa04ada8a3560d6de3adc112e415317d327220f21a68d24dbb85`)
- `20261230_veille_db_local-avant-restore.dump` (313 Ko, `90cb5ada1400b6caff1628cef98aab3f9cf27e839bfe187f1cb83f0656332a0e`)
- `20261230_veille_db_local-apres-import-prod.dump` (41 Mo, `d4b6f69ba020039a2b58d537ed9e6a68ca1e1f6f57bfcf592b41e300dc4dce52`)
- `20261230_SHA256SUMS.txt`

## 2. Blocages identifiés avant resync

### 2.1 Migration CH-9 corrompue (bloquante)

`backend/prisma/migrations/20261229130000_ch9_rls_defense_in_depth/migration.sql` (commit `69fe572`, présente dans `0e1eebb`) :

- ligne 48 : expression SQL tronquée `current_setting('app.current_project_id', true) =    OR %I::text = ...` → `P3018` / `42601 syntax error at or near "OR"` ;
- `CASE WHEN t = 'Alert' THEN 'projectId' ELSE 'project_id' END` appliqué à la table `Project`, qui n'a pas de colonne `project_id` (identifiant = `id`).

Conséquence : au redémarrage de `veille-api`, `npx prisma migrate deploy` échoue et `node dist/main` ne démarre jamais.

**Correctif intégré dans `origin/main` (`b4d66e4`, PR #36)** : `col := CASE t WHEN 'Project' THEN 'id' WHEN 'Alert' THEN 'projectId' ELSE 'project_id' END` utilisé dans `USING` et `WITH CHECK`, politique permissive si `app.current_project_id` est NULL (comportement applicatif inchangé, cf. `docs/EXPLOITATION_CH9.md`). Les deux constructeurs NestJS non injectables (`CollectionPlansService`, `CollectionManager`) portent aussi `@Optional()` dans `b4d66e4` (PR #35).

Validation effectuée sur le miroir `veille_prod_mirror` (copie exacte des 34 tables / 41 430 lignes) : `migrate resolve --rolled-back` puis `migrate deploy` → 34/34 migrations, **0 écart de comptage**, 11 politiques `veille_tenant_isolation` créées. Rejouée avec la version amont de CH-9 : 11 politiques identiques. Appliqué aussi à `veille_db` locale (checksum CH-9 aligné sur la version amont) → `35/35` migrations.

### 2.2 Collation et doublons `TrendPoint`

La production porte `datcollversion=2.41` pour une collation absente du serveur → l'index unique `TrendPoint_project_id_entity_name_date_key` (`indisvalid=t`) ne contraint pas les clés : **145 groupes dupliqués (290 lignes)** sur `(project_id, entity_name, date)`, soit 10 042 lignes au lieu de 9 897 dédupliquées. Un `pg_restore --single-transaction` complet échoue sur la recreation de cet index.

Les 290 lignes sont archivées sans perte dans `public."_prod_trendpoint_doublons_20261230"` en local. Le dédoublonnage en production doit être fait **après sauvegarde**, en choisissant délibérément la ligne conservée par groupe (ex. la plus récente par `updated_at`/`id`), en transaction, puis `REINDEX TABLE "TrendPoint"`.

### 2.3 CI

Sur l'ancien HEAD `2b3cd24`, `GitGuardian Security Checks` était en `failure` (check-run `161140759166`) sans alerte GitHub secret-scanning. Sur `b4d66e4` (workflow `52937417594`, 31/12 09:11 UTC), les 3 checks sont `success` : `Backend (build/tests/prisma)`, `Intégration réelle (S3/RustFS, ClamAV, PostgreSQL)` et `Frontend (typecheck/build)`.

## 3. Procédure (à exécuter dans l'ordre, jamais en écriture aveugle)

### Étape 0 — Pré-requis local

1. Vérifier que `origin/main` est à `b4d66e4` ou plus récent et que les checks CI sont verts (correctif CH-9 et `@Optional()` déjà inclus).
2. Garder `~/backups/veille/db/20261230_veille_db_prod.dump` intact et vérifier son SHA-256.

### Étape 1 — Connexion et sauvegarde fraîche sur le serveur

```bash
ssh admin@91.134.139.163
cd /srv/veille
git status --short
git log -1 --oneline
# Sauvegarde AVANT tout changement de code ou de schéma
docker exec veille-db-1 sh -c 'pg_dump -U "$POSTGRES_USER" -d veille_db -Fc --no-owner --no-acl' \
  > /srv/veille/backups/20261230_avant_resync.dump
sha256sum /srv/veille/backups/20261230_avant_resync.dump
# Relevé des comptes avant resync (à comparer après)
docker exec veille-db-1 psql -U "$POSTGRES_USER" -d veille_db -tAF'|' -c "
  SELECT 'User', count(*) FROM \"User\" UNION ALL SELECT 'Organisation', count(*) FROM \"Organisation\"
  UNION ALL SELECT 'MembreOrganisation', count(*) FROM \"MembreOrganisation\"
  UNION ALL SELECT 'Project', count(*) FROM \"Project\" UNION ALL SELECT 'RawItem', count(*) FROM \"RawItem\"
  UNION ALL SELECT 'ProcessedItem', count(*) FROM \"ProcessedItem\" UNION ALL SELECT 'Insight', count(*) FROM \"Insight\"
  UNION ALL SELECT 'TrendPoint', count(*) FROM \"TrendPoint\";"
```

### Étape 2 — Mise à jour du code (fast-forward, sans force)

```bash
cd /srv/veille
git fetch origin
git pull --ff-only origin main
# Vérifier que la migration CH-9 corrigée est bien présente
grep -n "WHEN 'Project' THEN 'id'" \
  backend/prisma/migrations/20261229130000_ch9_rls_defense_in_depth/migration.sql
```

### Étape 3 — Assainissement de la collation et de `TrendPoint`

```bash
docker exec -i veille-db-1 psql -U "$POSTGRES_USER" -d veille_db <<'SQL'
ALTER DATABASE veille_db REFRESH COLLATION VERSION;
-- Contrôle des doublons avant suppression
SELECT count(*) FROM (
  SELECT project_id, entity_name, date FROM "TrendPoint"
  GROUP BY 1,2,3 HAVING count(*)>1
) d;
SQL
```

Dédoublonnage **uniquement après validation du choix de ligne conservée** (en transaction, avec `ROLLBACK` possible) :

```sql
BEGIN;
CREATE TABLE public."_prod_trendpoint_doublons_20261230" AS
  SELECT * FROM "TrendPoint"
  WHERE (project_id, entity_name, date) IN (
    SELECT project_id, entity_name, date FROM "TrendPoint" GROUP BY 1,2,3 HAVING count(*)>1
  );
DELETE FROM "TrendPoint" a USING "TrendPoint" b
  WHERE a.project_id = b.project_id AND a.entity_name = b.entity_name AND a.date = b.date
    AND a.ctid > b.ctid;
REINDEX TABLE "TrendPoint";
COMMIT;
```

### Étape 4 — Migrations additives

Le `CMD` du conteneur API lance déjà `npx prisma migrate deploy && node dist/main` : redémarrer l'API après le pull.

```bash
docker compose up -d --build api frontend
docker compose logs -f --tail=100 api
```

Vérifier : `npx prisma migrate status` → `Database schema is up to date!` (35/35), et 22 migrations appliquées par rapport à l'état initial du serveur (13 → 35). Aucune migration ne supprime de table ni de données (toutes additives, validées sur `veille_prod_mirror`).

### Étape 5 — Vérification post-resync

Comparer les comptes avec l'étape 1 (tous identiques sauf `TrendPoint` si dédoublonné : 10 042 → 9 897), puis :

```sql
SELECT id, email, nom, type_utilisateur, statut FROM "User"
  WHERE email = 'fakerbennoomen@gmail.com';
SELECT o.id, o.nom, o.owner_id FROM "Organisation" o
  WHERE o.owner_id = 'a6b59d4f-2491-425d-9425-fcd6ed3dd0b7';
SELECT id, nom, is_deleted FROM "Project"
  WHERE id IN ('97e421aa-5316-486c-9364-e30d7b4b5f0e','81aa61da-d5b7-4898-abb6-ba614f58a2e5');
SELECT count(*) FROM pg_policies WHERE policyname = 'veille_tenant_isolation';  -- 11 attendues
```

Contrôles applicatifs : `GET /health/live`, `GET /health/ready`, connexion `fakerbennoomen@gmail.com`, ouverture des deux projets.

### Étape 6 — Rollback si échec

Ne pas tenter de `migrate resolve --rolled-back` à l'aveugle en production. Arrêter l'API, restaurer le dump de l'étape 1 dans une base temporaire, comparer, puis décider avec validation explicite avant toute écriture sur `veille_db`.

## 4. Ce qui a été vérifié en local (sans toucher au serveur)

- Dump prod complet du 30/12 (41 Mo, 34 tables / 41 430 lignes) restauré dans `veille_prod_mirror`. Les collectes automatiques côté serveur ont continué depuis : au 31/12, +100 `RawItem` et +24 `CollectionJob` par rapport au miroir (à inclure dans la sauvegarde fraîche de l'étape 1).
- `prisma migrate deploy` sur `veille_prod_mirror` après correction CH-9 : 34/34, comptes identiques à ceux du dump.
- Fusion `ON CONFLICT DO NOTHING` via `postgres_fdw` dans `veille_db` locale : 46 users, 9 orgs, 19 membres, 96 projets, 18 572 `RawItem`, 638 `ProcessedItem`, 101 `Insight`, 10 217 `TrendPoint` au moment de la fusion (données serveur + données de test locales préservées).
- `prisma migrate status` sur `veille_db` locale : `Database schema is up to date!` (35/35 après `20261231100000_information_criticality`).
- Vérification navigateur (Playwright + Chrome DevTools) avec `fakerbennoomen@gmail.com` : `/organisation`, `/projects`, plan `c8e3ba59-bb81-4e2d-a35b-ff4222bf865c`, run manuel `c55924d9-4525-4724-8458-df38869e5c57` (`PARTIAL`, 56 collects, 2 échecs `robots.txt`), ajout d'une source de test via l'UI confirmé en base puis supprimé, rebuild `b4d66e4` (`/health/ready` OK, 0 erreur console, `/pipeline-status` et `/criticality` en 200).
- Bug UI observé (non corrigé) : `Invalid Date` pour `Dernier run`, `Prochain run` et `Début de collecte` sur la page du plan (l'API renvoie `{}` pour ces champs Date).
- Aucun commit/push de la session, aucune écriture sur `veille_db` serveur. Patch des modifications locales pré-pull conservé : `~/backups/veille/code/20261231_avant_pull_main.patch`.
