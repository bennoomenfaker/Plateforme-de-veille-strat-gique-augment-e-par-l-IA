-- CreateEnum
CREATE TYPE "EvidencePolarity" AS ENUM ('SUPPORT', 'CONTRADICT', 'NEUTRAL');

-- AlterTable
ALTER TABLE "EnrichedItem" ADD COLUMN     "analysis_version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "HypothesisEvaluation" ADD COLUMN     "analysis_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "independent_evidence_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "verified_evidence_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "weighted_score" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL,
    "enriched_item_id" TEXT NOT NULL,
    "hypothesis_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "analysis_version" INTEGER NOT NULL DEFAULT 1,
    "claim" TEXT NOT NULL,
    "quote" TEXT NOT NULL,
    "quote_hash" TEXT NOT NULL,
    "polarity" "EvidencePolarity" NOT NULL DEFAULT 'NEUTRAL',
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "reliability" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "reliability_grade" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "relevance" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "source_url" TEXT,
    "independence_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnrichedItemVersion" (
    "id" TEXT NOT NULL,
    "processed_item_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "hypothesis_id" TEXT,
    "analysis_version" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnrichedItemVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Evidence_hypothesis_id_idx" ON "Evidence"("hypothesis_id");

-- CreateIndex
CREATE INDEX "Evidence_project_id_idx" ON "Evidence"("project_id");

-- CreateIndex
CREATE INDEX "Evidence_verified_idx" ON "Evidence"("verified");

-- CreateIndex
CREATE UNIQUE INDEX "Evidence_enriched_item_id_analysis_version_quote_hash_key" ON "Evidence"("enriched_item_id", "analysis_version", "quote_hash");

-- CreateIndex
CREATE INDEX "EnrichedItemVersion_project_id_idx" ON "EnrichedItemVersion"("project_id");

-- CreateIndex
CREATE INDEX "EnrichedItemVersion_hypothesis_id_idx" ON "EnrichedItemVersion"("hypothesis_id");

-- CreateIndex
CREATE UNIQUE INDEX "EnrichedItemVersion_processed_item_id_analysis_version_key" ON "EnrichedItemVersion"("processed_item_id", "analysis_version");
