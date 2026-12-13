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


-- ---------------------------------------------------------------------------
-- Contraintes métier non exprimables dans le schéma Prisma (T-5.10).
-- Elles sont ajoutées dans la migration pour que la base refuse les états
-- incohérents même si un appel contourne la validation applicative.
-- ---------------------------------------------------------------------------

-- Une définition d'étiquette doit porter une valeur non vide.
ALTER TABLE "ProjectTagDefinition"
  ADD CONSTRAINT "ProjectTagDefinition_value_not_blank"
    CHECK (length(btrim("value")) > 0),
  ADD CONSTRAINT "ProjectTagDefinition_normalized_value_not_blank"
    CHECK (length(btrim("normalized_value")) > 0);

-- Une étiquette doit être exploitable et cohérente avec la convention §3.4.
ALTER TABLE "InformationTag"
  ADD CONSTRAINT "InformationTag_tag_value_not_blank"
    CHECK (length(btrim("tag_value")) > 0),
  ADD CONSTRAINT "InformationTag_confidence_range"
    CHECK ("confidence" >= 0 AND "confidence" <= 1),
  -- ATTACHMENT exige une cible ; les autres dimensions n'en portent pas.
  ADD CONSTRAINT "InformationTag_attachment_target"
    CHECK (
      ("dimension" = 'ATTACHMENT' AND "target_type" IS NOT NULL AND "target_id" <> '')
      OR
      ("dimension" <> 'ATTACHMENT' AND "target_type" IS NULL AND "target_id" = '')
    ),
  -- Le LLM ne peut ni produire VALIDE ni valider lui-même une étiquette.
  ADD CONSTRAINT "InformationTag_llm_cannot_validate"
    CHECK (
      NOT ("source" = 'LLM' AND "validated" = true)
      AND NOT ("dimension" = 'REVIEW_STATUS' AND "source" = 'LLM' AND "tag_value" = 'VALIDE')
    );

-- Les offsets d'une preuve sont soit tous absents (preuves historiques), soit
-- tous présents et cohérents. Une page, si elle est connue, est >= 1.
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
