# T-5.10 — Migration additive (étiquetage + offsets Evidence)

> **Date** : 2026-12-10 (préparation) — **appliquée en local le 2026-12-11**.  
> **Statut** : migration **APPLIQUÉE EN LOCAL UNIQUEMENT** sur `veille-db-1`
> (`127.0.0.1:5434`), après précontrôle read-only et sauvegarde restaurée-vérifiée.
> Aucune production touchée, aucun commit/push.  
> **Autorisation reçue** : préparer, puis appliquer en local sous conditions
> (confirmation de cible, précontrôle, sauvegarde vérifiée, migration unique,
> vérifications, câblage, tests, docs). `migrate dev/reset/db push` et toute
> action production restent interdits.

## Résultat d'application (2026-12-11)

- **Cible** : `veille-db-1` (compose `veille`, Postgres 15), publiée uniquement
  sur `127.0.0.1:5434` ; `api` non démarrée. Base `veille_db`.
- **Précontrôle** : `Evidence` 4, `project_id` NULL 0, orphelines 0, doublons
  `(project_id,id)` 0, 16 migrations déjà appliquées.
- **Sauvegarde** : `pg_dump -Fc` (192 465 octets, SHA-256 vérifié), restaurée
  dans `veille_restore_check` (Evidence 4, Project 1, EnrichedItem 25,
  ProcessedItem 25 — identiques), puis base jetable supprimée.
- **Application** : `prisma migrate deploy` → `All migrations have been
  successfully applied` (seule migration en attente).
- **Vérifications post** : `InformationTag` + `ProjectTagDefinition` ; 3 enums ;
  4 colonnes `Evidence` nullables ; 12 index ; 4 FK ; 8 CHECK ; données
  existantes intactes (4 preuves à offsets `NULL`) ; nouvelles tables vides.
- **Câblage** : `TaggingService`/`TaggingController` + offsets dans
  `ai-enrichment.service.ts` ; 12 tests d'intégration DB, 37 suites / 276 tests.

## Objectif

Compléter T-5.10 (P9) avec le modèle d'étiquetage multi-dimensions de la convention `CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` §3.4, sans dupliquer le modèle métier existant :

- valeurs d'étiquetage définies **par projet** (`ProjectTagDefinition`) ;
- étiquettes posées sur une **preuve vérifiée** (`InformationTag` → `Evidence`) ;
- offsets de localisation sur `Evidence` (`paragraph_index`, `char_start`, `char_end`, `page_number`) ;
- isolation multi-projets garantie **en base** (FK composites) ;
- aucune invention (pages/citations non inventées).

## Fichiers préparés

| Fichier | Rôle |
|---|---|
| `backend/prisma/schema.prisma` | schéma proposé (enums + modèles + colonnes + relations + contraintes). |
| `backend/prisma/migrations/20261210120000_t5_10_information_tags_and_evidence_offsets/migration.sql` | SQL généré hors ligne + CHECK métier ajoutés manuellement. **Non exécuté.** |
| `backend/src/qualification/tagging/tag-rules.ts` | validation pure (sans DB) : normalisation, résolution alias/projet/dimension, règles de revue LLM/analyste, offsets. |
| `backend/src/qualification/tagging/__tests__/tag-rules.spec.ts` | 38 tests de règles. |
| `backend/src/qualification/tagging/__tests__/tag-schema.spec.ts` | 9 tests de garde (schéma + migration SQL présente, additive, contraintes attendues). |

## Schema.prisma proposé (extraits)

```prisma
enum TagDimension {
  NATURE
  SIGNAL_STRENGTH
  ORIENTATION
  EFFECT_TYPE
  THEME
  ATTACHMENT
  TEMPORALITY
  REVIEW_STATUS
}

enum TagSource { LLM ANALYST RULE }

enum TagTargetType { OBJECTIF AXE HYPOTHESE QUESTION }

model Evidence {
  // ...existant inchangé...
  // Localisation vérifiée dans le document (T-5.10). Nullable : preuves existantes valides.
  // page_number null quand l'extracteur ne conserve pas la pagination (pdf-parse).
  paragraph_index Int?
  char_start      Int?
  char_end        Int?
  page_number     Int?

  information_tags InformationTag[]

  @@unique([enriched_item_id, analysis_version, quote_hash])
  // Cible FK composite : garantit même projet pour une étiquette.
  @@unique([project_id, id])
  @@index([enriched_item_id, paragraph_index])
}

model ProjectTagDefinition {
  id               String       @id @default(uuid())
  project_id       String
  project          Project      @relation(fields: [project_id], references: [id], onDelete: Cascade)
  dimension        TagDimension
  value            String
  normalized_value String       // comparaison canonique (accents/espaces/casse)
  aliases          String[]     @default([])
  description      String?      @db.Text
  category         String?
  is_active        Boolean      @default(true)
  is_system        Boolean      @default(false)
  sort_order       Int          @default(0)
  created_at       DateTime     @default(now())
  updated_at       DateTime     @updatedAt

  tags InformationTag[]

  @@unique([project_id, dimension, normalized_value])
  @@unique([project_id, id, dimension]) // cible FK composite (projet + dimension)
  @@index([project_id, dimension, is_active])
}

model InformationTag {
  id            String        @id @default(uuid())
  evidence_id   String
  project_id    String
  dimension     TagDimension
  tag_value     String
  target_type   TagTargetType?
  target_id     String        @default("") // '' = pas de cible ; non NULL pour unicité PG réelle
  confidence    Float         @default(0)
  source        TagSource     @default(LLM)
  justification String?       @db.Text
  validated     Boolean       @default(false)
  definition_id String?
  created_at    DateTime      @default(now())

  // FK composite : preuve du même projet uniquement.
  evidence   Evidence @relation(fields: [project_id, evidence_id], references: [project_id, id], onDelete: Cascade)
  project    Project  @relation(fields: [project_id], references: [id], onDelete: Cascade)
  // FK composite : définition du même projet ET de la même dimension.
  definition ProjectTagDefinition? @relation(fields: [project_id, definition_id, dimension], references: [project_id, id, dimension], onDelete: Restrict)

  @@unique([evidence_id, dimension, tag_value, target_id])
  @@index([project_id, dimension])
  @@index([project_id, tag_value])
  @@index([evidence_id])
  @@index([definition_id])
}

model Project {
  // ...existant...
  tagDefinitions  ProjectTagDefinition[]
  informationTags InformationTag[]
}
```

## SQL de migration (appliqué en local le 2026-12-11)

Source : `prisma migrate diff --from-schema-datamodel /tmp/opencode/schema-before.prisma --to-schema-datamodel prisma/schema.prisma --script` (hors ligne, aucune connexion DB), puis ajout manuel des CHECK métier.

```sql
-- CreateEnum
CREATE TYPE "TagDimension" AS ENUM ('NATURE', 'SIGNAL_STRENGTH', 'ORIENTATION', 'EFFECT_TYPE', 'THEME', 'ATTACHMENT', 'TEMPORALITY', 'REVIEW_STATUS');

-- CreateEnum
CREATE TYPE "TagSource" AS ENUM ('LLM', 'ANALYST', 'RULE');

-- CreateEnum
CREATE TYPE "TagTargetType" AS ENUM ('OBJECTIF', 'AXE', 'HYPOTHESE', 'QUESTION');

-- AlterTable
ALTER TABLE "Evidence" ADD COLUMN     "char_end" INTEGER,
ADD COLUMN     "char_start" INTEGER,
ADD COLUMN     "page_number" INTEGER,
ADD COLUMN     "paragraph_index" INTEGER;

-- CreateTable
CREATE TABLE "ProjectTagDefinition" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "dimension" "TagDimension" NOT NULL,
    "value" TEXT NOT NULL,
    "normalized_value" TEXT NOT NULL,
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "description" TEXT,
    "category" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectTagDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InformationTag" (
    "id" TEXT NOT NULL,
    "evidence_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "dimension" "TagDimension" NOT NULL,
    "tag_value" TEXT NOT NULL,
    "target_type" "TagTargetType",
    "target_id" TEXT NOT NULL DEFAULT '',
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "source" "TagSource" NOT NULL DEFAULT 'LLM',
    "justification" TEXT,
    "validated" BOOLEAN NOT NULL DEFAULT false,
    "definition_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InformationTag_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectTagDefinition_project_id_dimension_is_active_idx" ON "ProjectTagDefinition"("project_id", "dimension", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectTagDefinition_project_id_dimension_normalized_value_key" ON "ProjectTagDefinition"("project_id", "dimension", "normalized_value");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectTagDefinition_project_id_id_dimension_key" ON "ProjectTagDefinition"("project_id", "id", "dimension");

-- CreateIndex
CREATE INDEX "InformationTag_project_id_dimension_idx" ON "InformationTag"("project_id", "dimension");

-- CreateIndex
CREATE INDEX "InformationTag_project_id_tag_value_idx" ON "InformationTag"("project_id", "tag_value");

-- CreateIndex
CREATE INDEX "InformationTag_evidence_id_idx" ON "InformationTag"("evidence_id");

-- CreateIndex
CREATE INDEX "InformationTag_definition_id_idx" ON "InformationTag"("definition_id");

-- CreateIndex
CREATE UNIQUE INDEX "InformationTag_evidence_id_dimension_tag_value_target_id_key" ON "InformationTag"("evidence_id", "dimension", "tag_value", "target_id");

-- CreateIndex
CREATE INDEX "Evidence_enriched_item_id_paragraph_index_idx" ON "Evidence"("enriched_item_id", "paragraph_index");

-- CreateIndex
CREATE UNIQUE INDEX "Evidence_project_id_id_key" ON "Evidence"("project_id", "id");

-- AddForeignKey
ALTER TABLE "ProjectTagDefinition" ADD CONSTRAINT "ProjectTagDefinition_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InformationTag" ADD CONSTRAINT "InformationTag_project_id_evidence_id_fkey" FOREIGN KEY ("project_id", "evidence_id") REFERENCES "Evidence"("project_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InformationTag" ADD CONSTRAINT "InformationTag_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InformationTag" ADD CONSTRAINT "InformationTag_project_id_definition_id_dimension_fkey" FOREIGN KEY ("project_id", "definition_id", "dimension") REFERENCES "ProjectTagDefinition"("project_id", "id", "dimension") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Contraintes métier (ajout manuel, non exprimables par Prisma)

ALTER TABLE "ProjectTagDefinition"
  ADD CONSTRAINT "ProjectTagDefinition_value_not_blank"
    CHECK (length(btrim("value")) > 0),
  ADD CONSTRAINT "ProjectTagDefinition_normalized_value_not_blank"
    CHECK (length(btrim("normalized_value")) > 0);

ALTER TABLE "InformationTag"
  ADD CONSTRAINT "InformationTag_tag_value_not_blank"
    CHECK (length(btrim("tag_value")) > 0),
  ADD CONSTRAINT "InformationTag_confidence_range"
    CHECK ("confidence" >= 0 AND "confidence" <= 1),
  ADD CONSTRAINT "InformationTag_attachment_target"
    CHECK (
      ("dimension" = 'ATTACHMENT' AND "target_type" IS NOT NULL AND "target_id" <> '')
      OR
      ("dimension" <> 'ATTACHMENT' AND "target_type" IS NULL AND "target_id" = '')
    ),
  ADD CONSTRAINT "InformationTag_llm_cannot_validate"
    CHECK (
      NOT ("source" = 'LLM' AND "validated" = true)
      AND NOT ("dimension" = 'REVIEW_STATUS' AND "source" = 'LLM' AND "tag_value" = 'VALIDE')
    );

ALTER TABLE "Evidence"
  ADD CONSTRAINT "Evidence_offsets_coherent"
    CHECK (
      ("paragraph_index" IS NULL AND "char_start" IS NULL AND "char_end" IS NULL)
      OR
      ("paragraph_index" IS NOT NULL AND "paragraph_index" >= 0
       AND "char_start" IS NOT NULL AND "char_start" >= 0
       AND "char_end" IS NOT NULL AND "char_end" > "char_start")
    ),
  ADD CONSTRAINT "Evidence_page_number_positive"
    CHECK ("page_number" IS NULL OR "page_number" >= 1);
```

## Impacts sur les données existantes

- **Aucune donnée modifiée** : migration additive uniquement (`CREATE TYPE/TABLE/INDEX`, `ADD COLUMN` nullable, `ADD CONSTRAINT`).
- **`Evidence` existantes** : restent valides ; les 4 nouvelles colonnes sont `NULL` (compatible avec `Evidence_offsets_coherent`).
- **Aucun backfill requis** à l'application : les preuves historiques n'ont pas d'offsets/page connus (et la page n'est pas inventée). Vérifié après application : les 4 `Evidence` existantes ont leurs 4 offsets `NULL`.
- **Aucune table/colonne supprimée**, aucun `UPDATE/DELETE/TRUNCATE/DROP`.
- **Index ajouté** : `Evidence(project_id, id)` unique (cible FK) et `(enriched_item_id, paragraph_index)` ; coût d'écriture marginal, lecture de traçabilité facilitée.
- **Risque contrôlé avant application** : les FK composites supposent que `Evidence.project_id` référence un `Project` existant. Précontrôle local : 0 orpheline, 0 `NULL`, 0 doublon. Un précontrôle read-only équivalent reste obligatoire **avant toute application prod** (fenêtre de maintenance, ADR-011/T-0.10).
- **Verrouillage** : création d'index/FK/contraintes prendra des verrous sur `Evidence`/`Project` pendant l'application ; à faire en fenêtre de maintenance (cohérent ADR-011/T-0.10).

## Vérifications exécutées

| Vérification | Résultat |
|---|---|
| `npx prisma validate` | OK (schéma valide). |
| `npx prisma migrate diff --from-schema-datamodel ... --to-schema-datamodel ... --script` | OK (SQL généré hors ligne). |
| `npx prisma generate` | OK (client Prisma régénéré localement ; **pas de DB**). |
| `npx jest --runInBand src/qualification/tagging` | **3 suites / 59 tests PASS** (dont 12 d'intégration DB). |
| `npx tsc --noEmit` (backend) | **0 erreur**. |
| `npx jest --runInBand` (backend complet) | **37 suites / 276 tests PASS**. |
| `npm run build` (backend) | **OK** (`dist/main.js`). |
| `npx tsc --noEmit` (frontend) | **0 erreur**. |
| `npm run build` (frontend) | **OK** (warning chunk > 500 kB préexistant). |
| `prisma migrate status` (local) | 17 migrations, seule `20261210120000_…` en attente avant application. |
| `prisma migrate deploy` (local) | **OK** — migration appliquée, aucune autre. |
| Vérification post-application (SQL read-only) | Tables/enums/colonnes/index/FK/CHECK présents ; données existantes intactes. |
| Sauvegarde `pg_dump` + restauration jetable | **OK** — comptages identiques, base jetable supprimée. |

## Ce qui n'a PAS été fait (volontairement)

- Pas de `prisma migrate dev`, `prisma db push`, `prisma migrate reset`.
- Aucune production touchée, aucun SQL exécuté sur la base de production.
- Pas de backfill des preuves historiques (elles restent à offsets `NULL`).
- Pas de commit/push.

## Étapes restantes

1. ~~Autorisation explicite d'appliquer la migration en local~~ ✅ 2026-12-11.
2. ~~Précontrôle read-only + sauvegarde restaurée-vérifiée~~ ✅.
3. ~~Appliquer la migration sur la base locale~~ ✅ (`migrate deploy`).
4. ~~Câbler l'écriture : définitions de base, validation via `tag-rules.ts`, persistance `InformationTag` + offsets `Evidence`~~ ✅ (`TaggingService`, `TaggingController`, `ai-enrichment.service.ts`).
5. Tests d'intégration DB (isolation inter-projets, unicité, CHECK, non-régression preuves existantes).
6. Mettre à jour docs + passation + statut `T-5.10`.
