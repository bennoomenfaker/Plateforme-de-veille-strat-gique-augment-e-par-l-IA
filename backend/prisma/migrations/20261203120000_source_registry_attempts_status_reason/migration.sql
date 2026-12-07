-- Migration additive : registre de fiabilité des sources, traçabilité des
-- tentatives d'enrichissement et motif explicite du statut QCV.
-- Aucun DROP, aucune suppression de données. Les preuves existantes gardent
-- leur fiabilité historique (0.5 / UNKNOWN) et leurs champs de snapshot vides.

-- CreateEnum
CREATE TYPE "EnrichmentAttemptStatus" AS ENUM ('SUCCESS', 'FAILED_RETRYABLE', 'FAILED_PERMANENT', 'PENDING');

-- CreateEnum
CREATE TYPE "SourceCategory" AS ENUM ('MEDIA', 'OFFICIAL', 'INSTITUTION', 'COMPANY', 'ACADEMIC', 'BLOG', 'AGGREGATOR', 'OTHER');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN "qcv_config" JSONB;

-- AlterTable
ALTER TABLE "Evidence"
    ADD COLUMN "source_registry_id" TEXT,
    ADD COLUMN "registry_version" INTEGER,
    ADD COLUMN "source_category" TEXT,
    ADD COLUMN "is_official" BOOLEAN,
    ADD COLUMN "reliability_evaluated_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "HypothesisEvaluation" ADD COLUMN "status_reason" TEXT;

-- CreateTable
CREATE TABLE "SourceRegistry" (
    "id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "SourceCategory" NOT NULL DEFAULT 'OTHER',
    "reliability_grade" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "reliability_score" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "authority" TEXT,
    "expertise" TEXT,
    "justification" TEXT NOT NULL,
    "is_official" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "last_evaluated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SourceRegistry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceRegistryHistory" (
    "id" TEXT NOT NULL,
    "source_registry_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "reliability_grade" TEXT NOT NULL,
    "reliability_score" DOUBLE PRECISION NOT NULL,
    "justification" TEXT NOT NULL,
    "changed_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceRegistryHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectSourceOverride" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "source_registry_id" TEXT NOT NULL,
    "reliability_grade" TEXT,
    "reliability_score" DOUBLE PRECISION,
    "justification" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectSourceOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnrichmentAttempt" (
    "id" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "processed_item_id" TEXT NOT NULL,
    "status" "EnrichmentAttemptStatus" NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "analysis_version" INTEGER,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnrichmentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SourceRegistry_domain_key" ON "SourceRegistry"("domain");
CREATE INDEX "SourceRegistry_category_idx" ON "SourceRegistry"("category");
CREATE INDEX "SourceRegistry_reliability_grade_idx" ON "SourceRegistry"("reliability_grade");

-- CreateIndex
CREATE UNIQUE INDEX "SourceRegistryHistory_source_registry_id_version_key" ON "SourceRegistryHistory"("source_registry_id", "version");
CREATE INDEX "SourceRegistryHistory_source_registry_id_idx" ON "SourceRegistryHistory"("source_registry_id");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectSourceOverride_project_id_source_registry_id_key" ON "ProjectSourceOverride"("project_id", "source_registry_id");
CREATE INDEX "ProjectSourceOverride_project_id_idx" ON "ProjectSourceOverride"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "EnrichmentAttempt_job_id_processed_item_id_key" ON "EnrichmentAttempt"("job_id", "processed_item_id");
CREATE INDEX "EnrichmentAttempt_project_id_status_idx" ON "EnrichmentAttempt"("project_id", "status");
CREATE INDEX "EnrichmentAttempt_processed_item_id_status_idx" ON "EnrichmentAttempt"("processed_item_id", "status");

-- AddForeignKey
ALTER TABLE "ProjectSourceOverride" ADD CONSTRAINT "ProjectSourceOverride_source_registry_id_fkey" FOREIGN KEY ("source_registry_id") REFERENCES "SourceRegistry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceRegistryHistory" ADD CONSTRAINT "SourceRegistryHistory_source_registry_id_fkey" FOREIGN KEY ("source_registry_id") REFERENCES "SourceRegistry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
