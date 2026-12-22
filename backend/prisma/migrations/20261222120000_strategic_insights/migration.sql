-- CreateEnum
CREATE TYPE "StrategicCategory" AS ENUM ('OPPORTUNITY', 'THREAT', 'RISK', 'ADVANTAGE');

-- CreateEnum
CREATE TYPE "InsightStatus" AS ENUM ('PROPOSED', 'VALIDATED', 'REJECTED');

-- AlterTable
ALTER TABLE "Insight" ADD COLUMN     "analysis_version" INTEGER,
ADD COLUMN     "category" "StrategicCategory",
ADD COLUMN     "dedup_key" TEXT,
ADD COLUMN     "origin" TEXT,
ADD COLUMN     "source_enriched_item_id" TEXT,
ADD COLUMN     "status" "InsightStatus";

-- CreateTable
CREATE TABLE "InsightEvidence" (
    "insight_id" TEXT NOT NULL,
    "evidence_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InsightEvidence_pkey" PRIMARY KEY ("insight_id","evidence_id")
);

-- CreateTable
CREATE TABLE "InsightHypothesisEvaluation" (
    "insight_id" TEXT NOT NULL,
    "hypothesis_evaluation_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InsightHypothesisEvaluation_pkey" PRIMARY KEY ("insight_id","hypothesis_evaluation_id")
);

-- CreateIndex
CREATE INDEX "InsightEvidence_project_id_evidence_id_idx" ON "InsightEvidence"("project_id", "evidence_id");

-- CreateIndex
CREATE INDEX "InsightHypothesisEvaluation_project_id_hypothesis_evaluatio_idx" ON "InsightHypothesisEvaluation"("project_id", "hypothesis_evaluation_id");

-- CreateIndex
CREATE UNIQUE INDEX "HypothesisEvaluation_project_id_id_key" ON "HypothesisEvaluation"("project_id", "id");

-- CreateIndex
CREATE INDEX "Insight_project_id_category_status_idx" ON "Insight"("project_id", "category", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Insight_project_id_id_key" ON "Insight"("project_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Insight_project_id_dedup_key_key" ON "Insight"("project_id", "dedup_key");

-- AddForeignKey
ALTER TABLE "Insight" ADD CONSTRAINT "Insight_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsightEvidence" ADD CONSTRAINT "InsightEvidence_project_id_insight_id_fkey" FOREIGN KEY ("project_id", "insight_id") REFERENCES "Insight"("project_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsightEvidence" ADD CONSTRAINT "InsightEvidence_project_id_evidence_id_fkey" FOREIGN KEY ("project_id", "evidence_id") REFERENCES "Evidence"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsightHypothesisEvaluation" ADD CONSTRAINT "InsightHypothesisEvaluation_project_id_insight_id_fkey" FOREIGN KEY ("project_id", "insight_id") REFERENCES "Insight"("project_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsightHypothesisEvaluation" ADD CONSTRAINT "InsightHypothesisEvaluation_project_id_hypothesis_evaluati_fkey" FOREIGN KEY ("project_id", "hypothesis_evaluation_id") REFERENCES "HypothesisEvaluation"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "CraapEvaluationReview_project_id_processed_item_id_created_at_i" RENAME TO "CraapEvaluationReview_project_id_processed_item_id_created__idx";

-- RenameIndex
ALTER INDEX "DocumentQualificationReview_project_id_processed_item_id_create" RENAME TO "DocumentQualificationReview_project_id_processed_item_id_cr_idx";

-- RenameIndex
ALTER INDEX "DocumentQualificationReview_project_id_qualification_id_created" RENAME TO "DocumentQualificationReview_project_id_qualification_id_cre_idx";

