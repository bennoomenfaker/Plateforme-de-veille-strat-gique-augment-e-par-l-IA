-- CreateEnum
CREATE TYPE "RiskValidationStatus" AS ENUM ('PROPOSED', 'VALIDATED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('LOW', 'MODERATE', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "RecommendationStatus" AS ENUM ('PROPOSED', 'VALIDATED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ActionItemStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DecisionPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "StrategicReportStatus" AS ENUM ('DRAFT', 'VALIDATED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "Alert" ADD COLUMN     "alert_type" TEXT,
ADD COLUMN     "dedup_key" TEXT,
ADD COLUMN     "explanation" JSONB,
ADD COLUMN     "is_validated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "severity" TEXT,
ADD COLUMN     "source_entity_id" TEXT,
ADD COLUMN     "source_entity_type" TEXT;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "risk_thresholds" JSONB;

-- CreateTable
CREATE TABLE "Risk" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'ANALYST',
    "probability" INTEGER NOT NULL,
    "probability_justification" TEXT NOT NULL,
    "impact" INTEGER NOT NULL,
    "impact_justification" TEXT NOT NULL,
    "criticality" INTEGER NOT NULL,
    "level" "RiskLevel" NOT NULL,
    "time_horizon" TEXT,
    "consequences" TEXT,
    "preventive_measures" TEXT,
    "corrective_measures" TEXT,
    "proposed_owner" TEXT,
    "validation_status" "RiskValidationStatus" NOT NULL DEFAULT 'PROPOSED',
    "validated_by_user_id" TEXT,
    "validated_at" TIMESTAMP(3),
    "validation_comment" TEXT,
    "source_insight_id" TEXT,
    "evidence_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hypothesis_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Risk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RiskHistory" (
    "id" TEXT NOT NULL,
    "risk_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "probability" INTEGER NOT NULL,
    "impact" INTEGER NOT NULL,
    "criticality" INTEGER NOT NULL,
    "level" "RiskLevel" NOT NULL,
    "validation_status" "RiskValidationStatus" NOT NULL,
    "change_reason" TEXT,
    "changed_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RiskHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recommendation" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "strategic_finding" TEXT NOT NULL,
    "interpretation" TEXT,
    "objective" TEXT,
    "proposed_action" TEXT NOT NULL,
    "priority" "DecisionPriority" NOT NULL DEFAULT 'MEDIUM',
    "time_horizon" TEXT,
    "proposed_owner" TEXT,
    "resources_needed" TEXT,
    "kpi" TEXT,
    "expected_outcome" TEXT,
    "inaction_risk" TEXT,
    "status" "RecommendationStatus" NOT NULL DEFAULT 'PROPOSED',
    "origin" TEXT NOT NULL DEFAULT 'ANALYST',
    "source_risk_id" TEXT,
    "source_insight_id" TEXT,
    "evidence_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hypothesis_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "validated_by_user_id" TEXT,
    "validated_at" TIMESTAMP(3),
    "validation_comment" TEXT,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActionPlan" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActionItem" (
    "id" TEXT NOT NULL,
    "action_plan_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "recommendation_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "owner_name" TEXT,
    "due_date" TIMESTAMP(3),
    "priority" "DecisionPriority" NOT NULL DEFAULT 'MEDIUM',
    "status" "ActionItemStatus" NOT NULL DEFAULT 'TODO',
    "kpi" TEXT,
    "expected_outcome" TEXT,
    "completion_note" TEXT,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WatchQuestionAnswer" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "collection_plan_id" TEXT,
    "hypothesis_id" TEXT,
    "is_sufficient" BOOLEAN NOT NULL,
    "deterministic_verdict" TEXT NOT NULL,
    "synthetic_answer" TEXT NOT NULL,
    "llm_interpretation" TEXT,
    "llm_model" TEXT,
    "llm_used" BOOLEAN NOT NULL DEFAULT false,
    "supporting_evidence" JSONB NOT NULL,
    "contradicting_evidence" JSONB NOT NULL,
    "neutral_evidence" JSONB NOT NULL,
    "independent_sources" INTEGER NOT NULL DEFAULT 0,
    "limitations" JSONB NOT NULL,
    "missing_information" JSONB NOT NULL,
    "implications" JSONB NOT NULL,
    "recommended_actions" JSONB NOT NULL,
    "prompt_version" TEXT,
    "analysis_version" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchQuestionAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StrategicReport" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "report_type" TEXT NOT NULL DEFAULT 'FULL',
    "axis_id" TEXT,
    "question_id" TEXT,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "status" "StrategicReportStatus" NOT NULL DEFAULT 'DRAFT',
    "author_user_id" TEXT,
    "validator_user_id" TEXT,
    "validated_at" TIMESTAMP(3),
    "summary_stats" JSONB NOT NULL,
    "snapshot_json" JSONB NOT NULL,
    "html_content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StrategicReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Risk_project_id_level_idx" ON "Risk"("project_id", "level");

-- CreateIndex
CREATE INDEX "Risk_project_id_validation_status_idx" ON "Risk"("project_id", "validation_status");

-- CreateIndex
CREATE INDEX "Risk_project_id_criticality_idx" ON "Risk"("project_id", "criticality");

-- CreateIndex
CREATE INDEX "RiskHistory_risk_id_created_at_idx" ON "RiskHistory"("risk_id", "created_at");

-- CreateIndex
CREATE INDEX "RiskHistory_project_id_idx" ON "RiskHistory"("project_id");

-- CreateIndex
CREATE INDEX "Recommendation_project_id_status_idx" ON "Recommendation"("project_id", "status");

-- CreateIndex
CREATE INDEX "Recommendation_project_id_priority_idx" ON "Recommendation"("project_id", "priority");

-- CreateIndex
CREATE INDEX "Recommendation_source_risk_id_idx" ON "Recommendation"("source_risk_id");

-- CreateIndex
CREATE INDEX "ActionPlan_project_id_idx" ON "ActionPlan"("project_id");

-- CreateIndex
CREATE INDEX "ActionItem_action_plan_id_idx" ON "ActionItem"("action_plan_id");

-- CreateIndex
CREATE INDEX "ActionItem_project_id_status_idx" ON "ActionItem"("project_id", "status");

-- CreateIndex
CREATE INDEX "ActionItem_recommendation_id_idx" ON "ActionItem"("recommendation_id");

-- CreateIndex
CREATE INDEX "WatchQuestionAnswer_project_id_created_at_idx" ON "WatchQuestionAnswer"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "WatchQuestionAnswer_collection_plan_id_idx" ON "WatchQuestionAnswer"("collection_plan_id");

-- CreateIndex
CREATE INDEX "WatchQuestionAnswer_hypothesis_id_idx" ON "WatchQuestionAnswer"("hypothesis_id");

-- CreateIndex
CREATE INDEX "StrategicReport_project_id_created_at_idx" ON "StrategicReport"("project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "StrategicReport_project_id_version_key" ON "StrategicReport"("project_id", "version");

-- CreateIndex
CREATE INDEX "Alert_projectId_dedup_key_idx" ON "Alert"("projectId", "dedup_key");

-- AddForeignKey
ALTER TABLE "Risk" ADD CONSTRAINT "Risk_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RiskHistory" ADD CONSTRAINT "RiskHistory_risk_id_fkey" FOREIGN KEY ("risk_id") REFERENCES "Risk"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_source_risk_id_fkey" FOREIGN KEY ("source_risk_id") REFERENCES "Risk"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionPlan" ADD CONSTRAINT "ActionPlan_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionItem" ADD CONSTRAINT "ActionItem_action_plan_id_fkey" FOREIGN KEY ("action_plan_id") REFERENCES "ActionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionItem" ADD CONSTRAINT "ActionItem_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "Recommendation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchQuestionAnswer" ADD CONSTRAINT "WatchQuestionAnswer_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StrategicReport" ADD CONSTRAINT "StrategicReport_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- DataIntegrity: Enforce 5x5 criticality bounds and P*I formula in Postgres
ALTER TABLE "Risk" ADD CONSTRAINT "Risk_probability_range_check" CHECK ("probability" BETWEEN 1 AND 5);
ALTER TABLE "Risk" ADD CONSTRAINT "Risk_impact_range_check" CHECK ("impact" BETWEEN 1 AND 5);
ALTER TABLE "Risk" ADD CONSTRAINT "Risk_criticality_product_check" CHECK ("criticality" = "probability" * "impact");
ALTER TABLE "RiskHistory" ADD CONSTRAINT "RiskHistory_probability_range_check" CHECK ("probability" BETWEEN 1 AND 5);
ALTER TABLE "RiskHistory" ADD CONSTRAINT "RiskHistory_impact_range_check" CHECK ("impact" BETWEEN 1 AND 5);
ALTER TABLE "RiskHistory" ADD CONSTRAINT "RiskHistory_criticality_product_check" CHECK ("criticality" = "probability" * "impact");
