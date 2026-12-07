-- CreateEnum
CREATE TYPE "KeywordGroup" AS ENUM ('REQUIRED', 'CONTEXT', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "KeywordMatchMode" AS ENUM ('CONTAINS', 'WORD', 'EXACT');

-- CreateEnum
CREATE TYPE "KeywordSource" AS ENUM ('MANUAL', 'BACKFILL');

-- CreateEnum
CREATE TYPE "CompetitorType" AS ENUM ('DIRECT', 'INDIRECT');

-- CreateEnum
CREATE TYPE "PerimeterLevel" AS ENUM ('COUNTRY', 'REGION', 'CITY', 'MARKET', 'CUSTOM');

-- CreateEnum
CREATE TYPE "QualificationDecision" AS ENUM ('KEEP', 'REVIEW', 'EXCLUDE');

-- CreateEnum
CREATE TYPE "GeoDecision" AS ENUM ('DIRECT', 'INDIRECT', 'OUT_OF_SCOPE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "QualificationTrigger" AS ENUM ('MANUAL', 'COLLECTION', 'RECONFIGURATION');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "qualification_config" JSONB,
ADD COLUMN     "qualification_config_version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "ProjectPerimeter" ADD COLUMN     "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "iso_code" TEXT,
ADD COLUMN     "level" "PerimeterLevel",
ADD COLUMN     "normalized_value" TEXT;

-- CreateTable
CREATE TABLE "ProjectKeyword" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "phrase" TEXT NOT NULL,
    "normalized_phrase" TEXT NOT NULL,
    "group" "KeywordGroup" NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "language" TEXT NOT NULL DEFAULT 'und',
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "match_mode" "KeywordMatchMode" NOT NULL DEFAULT 'WORD',
    "source" "KeywordSource" NOT NULL DEFAULT 'MANUAL',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectKeyword_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Competitor" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "type" "CompetitorType" NOT NULL DEFAULT 'DIRECT',
    "website" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Competitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentQualification" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "processed_item_id" TEXT NOT NULL,
    "decision" "QualificationDecision" NOT NULL,
    "geo_decision" "GeoDecision" NOT NULL DEFAULT 'UNKNOWN',
    "relevance_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "keyword_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "geo_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "competitor_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "found_required" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "found_context" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "found_excluded" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "found_perimeters" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "found_competitors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "matches" JSONB,
    "reasons" JSONB NOT NULL,
    "config_version" INTEGER NOT NULL DEFAULT 1,
    "config_hash" TEXT NOT NULL,
    "config_snapshot" JSONB NOT NULL,
    "trigger" "QualificationTrigger" NOT NULL DEFAULT 'MANUAL',
    "supersedes_id" TEXT,
    "evaluated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentQualification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectKeyword_project_id_group_is_active_idx" ON "ProjectKeyword"("project_id", "group", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectKeyword_project_id_normalized_phrase_group_language_key" ON "ProjectKeyword"("project_id", "normalized_phrase", "group", "language");

-- CreateIndex
CREATE INDEX "Competitor_project_id_type_is_active_idx" ON "Competitor"("project_id", "type", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "Competitor_project_id_normalized_name_key" ON "Competitor"("project_id", "normalized_name");

-- CreateIndex
CREATE INDEX "DocumentQualification_project_id_processed_item_id_evaluate_idx" ON "DocumentQualification"("project_id", "processed_item_id", "evaluated_at");

-- CreateIndex
CREATE INDEX "DocumentQualification_project_id_decision_evaluated_at_idx" ON "DocumentQualification"("project_id", "decision", "evaluated_at");

-- CreateIndex
CREATE INDEX "DocumentQualification_project_id_geo_decision_evaluated_at_idx" ON "DocumentQualification"("project_id", "geo_decision", "evaluated_at");

-- CreateIndex
CREATE INDEX "DocumentQualification_supersedes_id_idx" ON "DocumentQualification"("supersedes_id");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessedItem_project_id_id_key" ON "ProcessedItem"("project_id", "id");

-- AddForeignKey
ALTER TABLE "ProjectKeyword" ADD CONSTRAINT "ProjectKeyword_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Competitor" ADD CONSTRAINT "Competitor_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentQualification" ADD CONSTRAINT "DocumentQualification_project_id_processed_item_id_fkey" FOREIGN KEY ("project_id", "processed_item_id") REFERENCES "ProcessedItem"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentQualification" ADD CONSTRAINT "DocumentQualification_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "DocumentQualification"("id") ON DELETE SET NULL ON UPDATE CASCADE;

