# P3.1 — Audit et proposition de schéma (VeilleAI)

> **Mise à jour 2026-12-04 : P3.1 a été autorisée puis APPLIQUÉE localement** (migration `20261204170000_p3_qualification_schema`), après sauvegarde. Ce document conserve l'audit/proposition d'origine (sections 1–9) ; l'état post-application est tracé dans `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md`. **Aucun P3.2/P3.3 lancé.**
> Mode : **local uniquement** (`localhost`, DB `veille-db-1` port hôte `5434`).
> Aucun commit, aucun push, aucune modification de production, aucune donnée modifiée, aucune suppression.
> Date : 2026-12-04.
> SQL appliqué : `/tmp/opencode/p3_1_migration_prepared.sql` (138 lignes, SHA-256 `71ec3ba68acd2f9c660d071137dee72d5ad6bf1f5f247ecafeab9b1e32db1d28`), copié dans `backend/prisma/migrations/20261204170000_p3_qualification_schema/migration.sql` pour la production.

## 1. Objectif

Préparer une migration **additive** pour la qualification multi-projets sans :

- casser les modèles existants ;
- dupliquer `Scope`, `ProjectPerimeter`, `CollectionPlanKeyword` ou `ProjectStakeholder` ;
- introduire un pays, secteur, concurrent, mot-clé ou seuil métier codé en dur ;
- toucher aux analyses, preuves ou versions historiques ;
- activer l'exclusion automatique ou le gate de collecte.

Le projet de test local (`COMPETITIVE`) reste **un cas d'usage**, pas le modèle de l'application.

## 1bis. Validation finale P3.1 (décisions figées)

| # | Décision | Statut |
|---|---|---|
| 1 | Cohérence projet/document | **Validée** : FK composite `DocumentQualification(project_id, processed_item_id) -> ProcessedItem(project_id, id)` + `@@unique([project_id, id])` sur `ProcessedItem`. Garde métier `PROJECT_DOCUMENT_MISMATCH` prévue en P3.3. Test négatif prévu. |
| 2 | Conservation historique | **Validée** : `onDelete: Restrict` sur la FK vers `ProcessedItem` ; **pas** de `Cascade` sur `DocumentQualification`. Impact remplacement upload documenté, flux **non modifié** maintenant. |
| 3 | Configuration | **Validée** : `config_hash` = SHA-256 d'un JSON canonique déterministe ; `config_snapshot` = photographie complète et immuable de la configuration effective. |
| 4 | Isolation multi-projets | **Validée** : test avec deux documents de **même contenu**, mais **deux `RawItem` et deux `ProcessedItem` distincts** (contrainte `RawItem.hash` globale conservée). |
| 5 | Périmètre | **Confirmé** : P3.1 = migration additive schéma uniquement. Aucun P3.2/P3.3, aucun changement `RawItem.hash`, aucune collecte, aucun commit/push. |

## 2. État réel vérifié avant proposition

### 2.1 Données locales

| Table | Lignes | Observation |
|---|---:|---|
| `Project` | 1 | `Test local - veille concurrentielle voyage TN/DZ/FR`, `keywords = {tourisme,hôtellerie,voyage,Tunisie,Algérie,France}`, `qcv_config = NULL` |
| `ProcessedItem` | 25 | Documents traités, tous rattachés au projet de test |
| `RawItem` | 25 | `hash` unique **global** (contrainte existante, non modifiée en P3.1) |
| `EnrichedItem` | 25 | Versions d'analyse 1/2 conservées |
| `Evidence` | 4 | Toutes `UNKNOWN`, conservées telles quelles |
| `ProjectPerimeter` | 4 | 3 `GEOGRAPHIC` (`Tunisie`, `Algérie`, `France`) + 1 `SECTORAL` ; `value` vide, nom porté par `name` |
| `CollectionPlanKeyword` | 6 | Mots-clés de plan, à ne pas confondre avec les mots-clés projet |
| `Scope` | 0 | Modèle gelé (A4) : ne pas réutiliser, ne pas dupliquer |
| `ProjectStakeholder` | 0 | Acteurs organisationnels ; distinct des concurrents à créer |

Sauvegarde avant toute migration :

- `/tmp/opencode/veille_db_pre_p3_20261204.sql` (372 Ko)
- SHA-256 : `5bd1569485343fc97cce24c61f1ed75ad418474cef544f83c1357667b9cdf3b5`
- Commande : `docker exec veille-db-1 pg_dump -U eya veille_db > ...`

### 2.2 Contraintes et index existants

- `ProjectPerimeter_pkey` sur `id`.
- FK `ProjectPerimeter.project_id → Project.id` (`ON DELETE CASCADE`), FK `HypothesisPerimeter.perimeter_id → ProjectPerimeter.id`.
- `RawItem_hash_key` : `UNIQUE (hash)` **global** — un même article ne peut pas aujourd'hui être inscrit deux fois dans deux projets. P3.1 ne modifie pas cette contrainte (risque déjà suivi au §7 du plan).
- `ProcessedItem_raw_item_id_key` : `UNIQUE (raw_item_id)`.
- `ProcessedItem` porte déjà `project_id` et `collection_plan_id`.
- Aucune table `ProjectKeyword`, `Competitor` ou `DocumentQualification` n'existe.
- Aucun enum `KeywordGroup`, `KeywordMatchMode`, `CompetitorType`, `PerimeterLevel`, `QualificationDecision`, `GeoDecision`, `QualificationTrigger` n'existe.

### 2.3 Compatibilité avec les services existants

| Service | Impact | Conclusion |
|---|---|---|
| `perimeters.service.ts` | `createPerimeter` écrit `name`, `type`, `value`, `objective_id`, `axis_id` ; nouvelles colonnes avec valeurs par défaut | compatible, aucun code à casser |
| `projects.service.ts` | `include: { perimeters: true }` : nouvelles colonnes apparaîtront dans la réponse | compatible (ajout de champs) |
| `collection.manager.ts` | lit `name`/`value`/`type` des périmètres | compatible |
| `ai-enrichment.service.ts` | construit les prompts à partir de `name`/`value` | compatible |
| `CollectionPlanKeyword` | reste la source des mots-clés de **collecte** | ne pas fusionner avec `ProjectKeyword` |
| `ProjectStakeholder` | reste la source des membres/acteurs organisationnels | ne pas fusionner avec `Competitor` |

## 3. Décisions d'architecture (ADR)

### ADR-P3.1-001 — Qualification par paire `(projet, document)`

**Statut : proposé.**

- **Contexte** : un même contenu doit pouvoir recevoir deux décisions différentes selon le projet. `ProcessedItem` est le document traité ; il porte déjà `project_id`. Deux relations indépendantes (`project_id -> Project`, `processed_item_id -> ProcessedItem`) permettraient d'associer un document du projet B à une qualification du projet A.
- **Décision (figée)** : `DocumentQualification` utilise une **FK composite** `(project_id, processed_item_id) -> ProcessedItem(project_id, id)`, avec `@@unique([project_id, id])` ajouté sur `ProcessedItem` comme cible. La cohérence projet/document est donc imposée **en base**, pas seulement dans le service.
- **La clé logique reste `(project_id, processed_item_id)`**, mais **aucune contrainte `UNIQUE` n'est posée** sur `DocumentQualification` car l'historique doit conserver plusieurs qualifications successives. La qualification courante est la plus récente pour la paire.
- **Garde métier (P3.3)** : avant toute écriture, le service chargera `ProcessedItem.project_id` et refusera la création avec `PROJECT_DOCUMENT_MISMATCH` si le projet ne correspond pas. Un test négatif vérifiera `0 ligne créée` ; un test d'insertion SQL directe vérifiera le rejet par la FK composite.
- **Alternatives écartées** :
  - une colonne de décision sur `ProcessedItem` : mélangerait les projets et écraserait l'historique ;
  - un `UNIQUE (project_id, processed_item_id)` : interdirait les requalifications ;
  - deux FK indépendantes : laisserait passer une incohérence inter-projets.
- **Conséquence** : `DocumentQualification` n'a pas de relation Prisma directe vers `Project` ; le champ `project_id` sert de première colonne de la FK composite. Le projet est accessible via `processed_item.project`. Les index par `project_id` restent possibles car la colonne existe.
- **Limite connue** : `RawItem.hash` étant globalement unique, l'ingestion actuelle ne peut pas créer deux `RawItem` pour le même article. P3.1 ne corrige pas ce point ; le test multi-projets utilisera **deux documents de contenu identique mais deux `RawItem` distincts** (donc deux hashes), rattachés à deux projets. Le partage physique d'un `RawItem` entre projets reste un risque suivi séparément.

### ADR-P3.1-002 — Extension additive de `ProjectPerimeter`

- **Contexte** : le modèle existe et est utilisé par la collecte, les objectifs, axes, hypothèses et prompts. Le supprimer ou le renommer casserait ces services.
- **Décision** : ajouter `normalized_value`, `aliases`, `level`, `iso_code`, `is_active` avec valeurs par défaut. Aucun dictionnaire géographique global n'est introduit : les alias et niveaux sont **déclarés par projet**.
- **Conséquence** : les 4 lignes existantes restent valides ; `normalized_value` peut être renseigné plus tard par un backfill idempotent (P3.2), sans réécrire `name` ni `value`.

### ADR-P3.1-003 — `Competitor` distinct de `ProjectStakeholder`

- **Contexte** : `ProjectStakeholder` represente un utilisateur rattaché à un projet (`role`, `user_id`). Un concurrent est une entité externe observée.
- **Décision** : créer `Competitor(project_id, name, normalized_name, aliases, type DIRECT/INDIRECT, website, is_active)`. Aucune FK vers `User`, aucun rôle organisationnel.
- **Conséquence** : deux sources de vérité distinctes ; aucun doublon sémantique.

### ADR-P3.1-004 — Configuration versionnée et snapshot

- **Contexte** : une nouvelle configuration ne doit pas écraser silencieusement une décision passée.
- **Décision** :
  - `Project.qualification_config Json?` + `qualification_config_version Int @default(1)` ;
  - chaque `DocumentQualification` stocke `config_version`, `config_hash`, `config_snapshot` et `supersedes_id` ;
  - les écritures sont **append-only** : une requalification crée une nouvelle ligne et pointe vers la précédente.
- **Contrat `config_hash` (figé)** : SHA-256 hex d'un **JSON canonique déterministe** de la configuration effective utilisée. Règles de canonicalisation (à implémenter identiquement en P3.2/P3.3) : encodage UTF-8, clés d'objet triées récursivement, tableaux normalisés selon règle déclarée (listes sémantiquement ordonnées conservées, listes d'ensembles triées après normalisation), pas d'espaces insignifiants, même configuration sémantique => même hash.
- **Contrat `config_snapshot` (figé)** : photographie JSON **complète et immuable** de la configuration effective au moment de l'évaluation (version, `auto_exclude`, `gate_collection`, seuils/poids, mots-clés/périmètres/concurrents actifs normalisés). Jamais réécrit ; toute nouvelle évaluation crée une nouvelle ligne.
- **Valeurs par défaut de la configuration** : `auto_exclude = false`, `gate_collection = false`. Aucune exclusion automatique ni blocage de collecte dans P3.
- **Conséquence** : une décision ancienne reste reproductible même si mots-clés, périmètres ou concurrents changent.

### ADR-P3.1-005 — Règles de décision conservatrices

- **Contexte** : l'utilisateur exige qu'un `REQUIRED` absent ou un `EXCLUDED` présent conduise à `REVIEW`, pas à `EXCLUDE`.
- **Décision** : le moteur (P3.3) appliquera :
  - `KEEP` uniquement si au moins un terme `REQUIRED` trouvé **ou** un signal fort configuré, et géographie compatible ;
  - `REVIEW` si `REQUIRED` absent, `EXCLUDED` trouvé, géographie `UNKNOWN`, aucun mot-clé trouvé, ou conflit ;
  - `EXCLUDE` uniquement si une règle explicite du projet l'autorise — désactivée dans P3 (`auto_exclude = false`).
- **Conséquence** : aucune perte de volume pendant la mesure avant/après (P7/P13).

### ADR-P3.1-006 — Conservation de l'historique : `Restrict`, pas `Cascade`

- **Contexte** : `DocumentQualification` est append-only. `Project` est déjà supprimé logiquement (`is_deleted`, `projects.service.ts` fait un `update`), mais `ProcessedItem` peut être supprimé physiquement (`upload.service.ts` : `enrichedItem.deleteMany`, `processedItem.delete`, `rawItem.delete` lors d'un remplacement de PDF).
- **Risque écarté** : `ON DELETE CASCADE` supprimerait silencieusement tout l'historique de qualification lors d'une suppression physique.
- **Décision (figée)** : FK composite vers `ProcessedItem` avec **`onDelete: Restrict`**. Aucune relation `DocumentQualification -> Project` en `Cascade`. La self-relation `supersedes_id` reste en `SetNull` (suppression d'une ancienne qualification ne casse pas la chaîne).
- **Options étudiées** :
  - `Cascade` : simple mais destructif pour l'audit — **rejeté** ;
  - `SetNull` sur les FK projet/document : conserve la ligne mais la rend orpheline — **rejeté** ;
  - suppression logique seule : dépend de la discipline applicative, sans protection DB — à combiner plus tard ;
  - **`Restrict` + FK composite** : cohérence inter-projets **et** conservation — **retenu**.
- **Impact connu, non traité ici** : le remplacement d'un document déjà qualifié sera bloqué par `Restrict`. Il faudra faire évoluer `upload.service.ts` vers une suppression logique ou un remplacement conservant l'historique **avant l'usage réel** (hors P3.1, à planifier avant P3.4). Ce flux n'est **pas modifié** dans cette étape.

## 4. Schéma proposé (additif)

### 4.1 Nouveaux enums

```prisma
enum KeywordGroup { REQUIRED CONTEXT EXCLUDED }
enum KeywordMatchMode { CONTAINS WORD EXACT }
enum KeywordSource { MANUAL BACKFILL }
enum CompetitorType { DIRECT INDIRECT }
enum PerimeterLevel { COUNTRY REGION CITY MARKET CUSTOM }
enum QualificationDecision { KEEP REVIEW EXCLUDE }
enum GeoDecision { DIRECT INDIRECT OUT_OF_SCOPE UNKNOWN }
enum QualificationTrigger { MANUAL COLLECTION RECONFIGURATION }
```

### 4.2 `Project` — deux colonnes

```prisma
/// Règles de qualification du projet : auto_exclude, gate_collection,
/// pondérations et seuils. Valeurs par défaut : exclusion et gate désactivés.
qualification_config        Json?
qualification_config_version Int @default(1)

qualification_keywords      ProjectKeyword[]
qualification_competitors   Competitor[]
// Pas de relation directe Project -> DocumentQualification : le projet est porté
// par la FK composite DocumentQualification -> ProcessedItem(project_id, id).
// Accès : project.processedItems[].qualifications
```

> `Project.keywords String[]` reste intact pour compatibilité ; P3.2 le copiera
> vers `ProjectKeyword` en `CONTEXT` de façon idempotente, sans le supprimer.

### 4.3 `ProjectPerimeter` — cinq colonnes

```prisma
normalized_value String?
aliases          String[]       @default([])
level            PerimeterLevel?
iso_code         String?
is_active        Boolean        @default(true)
```

### 4.4 `ProjectKeyword`

```prisma
model ProjectKeyword {
  id               String            @id @default(uuid())
  project_id       String
  project          Project           @relation(fields: [project_id], references: [id], onDelete: Cascade)
  phrase           String
  normalized_phrase String
  group            KeywordGroup
  weight           Float             @default(1)
  /// "und" = toutes langues ; sinon code déclaré par le projet (ex. BCP-47).
  language         String            @default("und")
  aliases          String[]          @default([])
  match_mode       KeywordMatchMode  @default(WORD)
  source           KeywordSource     @default(MANUAL)
  is_active        Boolean           @default(true)
  created_at       DateTime          @default(now())
  updated_at       DateTime          @updatedAt

  @@unique([project_id, normalized_phrase, group, language])
  @@index([project_id, group, is_active])
}
```

### 4.5 `Competitor`

```prisma
model Competitor {
  id              String         @id @default(uuid())
  project_id      String
  project         Project        @relation(fields: [project_id], references: [id], onDelete: Cascade)
  name            String
  normalized_name String
  aliases         String[]       @default([])
  type            CompetitorType @default(DIRECT)
  website         String?
  is_active       Boolean        @default(true)
  created_at      DateTime       @default(now())
  updated_at      DateTime       @updatedAt

  @@unique([project_id, normalized_name])
  @@index([project_id, type, is_active])
}
```

### 4.6 `DocumentQualification`

```prisma
model DocumentQualification {
  id                String                @id @default(uuid())
  project_id        String
  processed_item_id String
  // FK composite : garantit en base que le document appartient au projet.
  // Pas de relation Prisma séparée vers Project (le champ project_id est déjà
  // utilisé par cette relation composite : Prisma interdit sa réutilisation).
  processed_item    ProcessedItem         @relation(fields: [project_id, processed_item_id], references: [project_id, id], onDelete: Restrict)

  decision          QualificationDecision
  geo_decision      GeoDecision           @default(UNKNOWN)

  relevance_score   Float                 @default(0)
  keyword_score     Float                 @default(0)
  geo_score         Float                 @default(0)
  competitor_score  Float                 @default(0)

  found_required    String[]              @default([])
  found_context     String[]              @default([])
  found_excluded    String[]              @default([])
  found_perimeters  String[]              @default([])
  found_competitors String[]              @default([])
  matches           Json?
  reasons           Json

  config_version    Int                   @default(1)
  config_hash       String
  config_snapshot   Json
  trigger           QualificationTrigger  @default(MANUAL)

  supersedes_id     String?
  supersedes        DocumentQualification? @relation("QualificationHistory", fields: [supersedes_id], references: [id], onDelete: SetNull)
  superseded_by     DocumentQualification[] @relation("QualificationHistory")

  evaluated_at      DateTime              @default(now())
  created_at        DateTime              @default(now())

  @@index([project_id, processed_item_id, evaluated_at])
  @@index([project_id, decision, evaluated_at])
  @@index([project_id, geo_decision, evaluated_at])
  @@index([supersedes_id])
}
```

`ProcessedItem` reçoit la contrainte cible et la relation inverse :

```prisma
@@unique([project_id, id])        // cible de la FK composite P3.1
qualifications DocumentQualification[]
```

### 4.7 Relations (vue simplifiée)

```mermaid
graph TD
  P["Project"] -->|"1..*"| PK["ProjectKeyword"]
  P -->|"1..*"| PP["ProjectPerimeter"]
  P -->|"1..*"| C["Competitor"]
  P -->|"1..*"| PI["ProcessedItem"]
  PI -->|"FK composite (project_id,id) Restrict"| DQ["DocumentQualification"]
  DQ -->|"supersedes_id SetNull"| DQ
  PS["ProjectStakeholder"] -. "aucune relation" .- C
  S["Scope (gelé)"] -. "aucune duplication" .- PP
```

**Note Prisma** : pas de `project Project @relation(...)` direct sur `DocumentQualification` car le champ `project_id` est déjà porté par la FK composite vers `ProcessedItem`. C'est une contrainte de modélisation Prisma ; l'intégrité DB est plus forte (elle empêche un mismatch projet/document).

## 5. Plan de migration additive (P3.1)

1. `CREATE TYPE` pour les 8 enums (noms inexistants vérifiés).
2. `ALTER TABLE "Project" ADD COLUMN qualification_config JSONB, ADD COLUMN qualification_config_version INTEGER NOT NULL DEFAULT 1`.
3. `ALTER TABLE "ProjectPerimeter" ADD COLUMN ...` avec defaults (`ARRAY[]::TEXT[]`, `true`, `NULL`).
4. `CREATE TABLE ProjectKeyword`, `Competitor`, `DocumentQualification`.
5. `CREATE UNIQUE INDEX ProcessedItem_project_id_id_key` sur `ProcessedItem(project_id, id)` (cible FK composite).
6. `ADD CONSTRAINT ... FOREIGN KEY (project_id, processed_item_id) REFERENCES ProcessedItem(project_id, id) ON DELETE RESTRICT ON UPDATE CASCADE`.
7. `ADD CONSTRAINT ... supersedes_id ... ON DELETE SET NULL ON UPDATE CASCADE`.
8. Aucun `DROP`, aucun `DELETE`, aucun `TRUNCATE`, aucun `UPDATE` des données existantes.
9. **Migration préparée, non appliquée** : SQL inspecté dans `/tmp/opencode/p3_1_migration_prepared.sql`.
10. Après autorisation explicite uniquement : appliquer sur base locale sauvegardée, puis vérifier compteurs et absence de lignes dans les 3 nouvelles tables.

### 5.1 Vérifications effectuées (préparation, sans application)

- `npx prisma validate --schema /tmp/opencode/schema.p3_final_candidate.prisma` : **valid**.
- `npx prisma migrate diff --from-schema-datamodel backend/prisma/schema.prisma --to-schema-datamodel /tmp/opencode/schema.p3_final_candidate.prisma --script` : **SQL généré** (138 lignes).
- Scan SQL : **0** `DROP TABLE/INDEX/CONSTRAINT/TYPE`, **0** `DELETE`, **0** `TRUNCATE`, **0** `UPDATE` de données, **0** `ALTER COLUMN ... TYPE/DROP DEFAULT/SET NOT NULL` destructif. Uniquement `CREATE TYPE`, `ALTER TABLE ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX/UNIQUE INDEX`, `ADD CONSTRAINT FOREIGN KEY`.
- FK composite présente : `("project_id", "processed_item_id") REFERENCES "ProcessedItem"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE`.
- Self-FK historique présente : `("supersedes_id") REFERENCES "DocumentQualification"("id") ON DELETE SET NULL ON UPDATE CASCADE`.
- Aucun index/contrainte `UNIQUE(project_id, processed_item_id)` sur `DocumentQualification` (historique préservé).
- DB locale non modifiée : `_prisma_migrations` ne contient aucune migration `p3`/`qualification` ; `backend/prisma/migrations/` inchangé.
- `RawItem.hash` global inchangé ; aucune table/colonne existante supprimée ou renommée.
- Fichier de travail uniquement modifié : `docs/P3_AUDIT_SCHEMA_VEILLEAI.md`. `backend/prisma/schema.prisma` **non modifié** (modifs préexistantes du worktree laissées intactes).

## 6. Tests prévus

### P3.1 (après autorisation d'appliquer la migration)
- `prisma validate` / `prisma generate` sans erreur.
- Migration appliquée sur la base locale sauvegardée, puis `SELECT count(*)` identique pour `Project`, `ProcessedItem`, `RawItem`, `Evidence`, `ProjectPerimeter`.
- Aucune ligne dans `ProjectKeyword`, `Competitor`, `DocumentQualification` immédiatement après migration.
- Le SQL de migration ne contient aucun `DROP`, `DELETE`, `TRUNCATE`.
- TypeScript backend/frontend : `npx tsc --noEmit` (non relancé ici pour ne pas modifier l'état ; à faire avant/après application autorisée).

### P3.3 (tests métier obligatoires)
- 9 cas du plan (REQUIRED absent -> REVIEW, EXCLUDED seul -> REVIEW, signal fort/REQUIRED+géo compatible -> KEEP, géo UNKNOWN -> REVIEW, aucun mot-clé -> REVIEW, exclu désactivé -> pas EXCLUDE auto, reconfiguration -> nouvelle qualification append-only, **même contenu / 2 RawItem+ProcessedItem distincts / 2 projets => décisions isolées**, trace explicable).
- **Négatif cohérence** : qualification avec `project_id=A` et `processed_item_id` appartenant au projet B => rejet service `PROJECT_DOCUMENT_MISMATCH` + **0 ligne créée**.
- **Négatif DB** : insertion SQL directe incohérente => rejet par FK composite.
- **Historique** : suppression physique d'un `ProcessedItem` qualifié => rejetée par `Restrict` (ou flux de remplacement adapté avant usage réel).

## 7. Hors périmètre P3.1 / risques restants

- P3.2 : backfill idempotent `Project.keywords` → `ProjectKeyword` (`CONTEXT`) et normalisation des périmètres existants.
- P3.3 : moteur de qualification pur + tests.
- P3.4 : API et interface de configuration.
- P4, E5, E3, E4, E7 : non traités.
- Aucune modification de `RawItem.hash`, aucune suppression, aucun retry automatique.
- **Risque restant (assumé, tracé)** : `upload.service.ts` supprime physiquement `ProcessedItem/RawItem` en remplacement de PDF. Avec `Restrict`, ce flux échouera pour un document déjà qualifié — comportement protecteur voulu, mais le flux devra être adapté (soft-delete/remplacement conservant l'historique) avant usage réel. **Non modifié en P3.1.**
- **Risque restant** : `Project.keywords` (String[]) coexistera avec `ProjectKeyword` jusqu'à P3.2/P3.4 ; pas de double écriture en P3.1.
- **Risque restant** : test multi-projets = même contenu / RawItem distincts (contrainte hash globale inchangée).

## 8. Rapport de préparation (étape b) — migration NON exécutée

- **Document P3.1 mis à jour** : `docs/P3_AUDIT_SCHEMA_VEILLEAI.md` (cette version).
- **Schéma final proposé (non appliqué au fichier Prisma)** : `/tmp/opencode/schema.p3_final_candidate.prisma` (validé `prisma validate`).
- **SQL préparé** : `/tmp/opencode/p3_1_migration_prepared.sql` (138 lignes, additif uniquement).
- **Vérifications SQL** : 0 `DROP`/`DELETE`/`TRUNCATE`/`UPDATE`; uniquement `CREATE TYPE`, `ALTER TABLE ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX/UNIQUE INDEX`, `ADD CONSTRAINT FOREIGN KEY`.
- **FK composite vérifiée** : `DocumentQualification(project_id, processed_item_id) -> ProcessedItem(project_id, id) ON DELETE RESTRICT ON UPDATE CASCADE`.
- **Historique vérifié** : `supersedes_id -> DocumentQualification(id) ON DELETE SET NULL`; aucun `UNIQUE(project_id, processed_item_id)` sur `DocumentQualification`.
- **Aucune migration appliquée** : aucune entrée `p3/qualification` dans `_prisma_migrations` ; aucun nouveau dossier dans `backend/prisma/migrations/`.
- **Aucune donnée modifiée** : aucune commande SQL d'écriture exécutée, aucun `migrate dev/deploy`, aucun `db push/execute`.
- **Backend schema.prisma réel non modifié par cette étape** (les modifications visibles au `git status` étaient préexistantes).

**Autorisation explicite requise avant toute application de migration.**

## 9. Validation attendue avant migration

Merci de confirmer uniquement si ce schéma est validé :

- [ ] `ProjectKeyword` avec 3 groupes, poids, alias, langue, mode, activation.
- [ ] `ProjectPerimeter` étendu, `Scope` intact et non dupliqué.
- [ ] `Competitor` distinct de `ProjectStakeholder`.
- [x] Cohérence projet/document : FK composite + garde service `PROJECT_DOCUMENT_MISMATCH` + test négatif.
- [x] Historique : `Restrict` (pas `Cascade`), impact `upload.service.ts` documenté, flux non modifié.
- [x] `config_hash` = SHA-256 JSON canonique ; `config_snapshot` complet/immuable.
- [x] Test multi-projets : même contenu, deux `RawItem`/`ProcessedItem` distincts.
- [x] `DocumentQualification` append-only avec snapshot, hash, version et `supersedes_id`.
- [x] `auto_exclude = false`, `gate_collection = false`.
- [x] Migration additive uniquement, sauvegarde déjà effectuée.

> **Arrêt ici.** Prochaine action uniquement sur autorisation explicite : appliquer P3.1, puis enchaîner P3.2 → P3.3 → P3.4 avec tests et vérification réelle à chaque étape.
