-- CRAAP V1 (Lot 4a-2) - migration additive uniquement.
-- Aucune modification/suppression de données existantes.
-- Ne modifie pas QCV, SourceRegistry, ni la qualification existante.

-- CreateEnum
CREATE TYPE "CraapStatus" AS ENUM ('KNOWN', 'UNKNOWN', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "CraapDimensionOrigin" AS ENUM ('RULE', 'LLM', 'HUMAN', 'MIXED');

-- CreateEnum
CREATE TYPE "CraapEvaluationOrigin" AS ENUM ('PROPOSED_RULE', 'PROPOSED_LLM', 'PROPOSED_MIXED', 'HUMAN_CORRECTION');

-- CreateEnum
CREATE TYPE "CraapReviewAction" AS ENUM ('VALIDATED', 'REJECTED', 'CORRECTED');

-- CreateIndex
-- Cible FK composite CRAAP : permet de garantir qu'une évaluation référence une qualification du même projet/document.
CREATE UNIQUE INDEX "DocumentQualification_project_id_processed_item_id_id_key" ON "DocumentQualification"("project_id", "processed_item_id", "id");

-- CreateTable
CREATE TABLE "CraapEvaluation" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "processed_item_id" TEXT NOT NULL,
    "qualification_id" TEXT,

    "currency_status" "CraapStatus" NOT NULL,
    "currency_score" INTEGER,
    "currency_rationale" TEXT NOT NULL,
    "currency_origin" "CraapDimensionOrigin" NOT NULL,
    "currency_anchors" JSONB,

    "relevance_status" "CraapStatus" NOT NULL,
    "relevance_score" INTEGER,
    "relevance_rationale" TEXT NOT NULL,
    "relevance_origin" "CraapDimensionOrigin" NOT NULL,
    "relevance_anchors" JSONB,

    "authority_status" "CraapStatus" NOT NULL,
    "authority_score" INTEGER,
    "authority_rationale" TEXT NOT NULL,
    "authority_origin" "CraapDimensionOrigin" NOT NULL,
    "authority_anchors" JSONB,

    "accuracy_status" "CraapStatus" NOT NULL,
    "accuracy_score" INTEGER,
    "accuracy_rationale" TEXT NOT NULL,
    "accuracy_origin" "CraapDimensionOrigin" NOT NULL,
    "accuracy_anchors" JSONB,

    "purpose_status" "CraapStatus" NOT NULL,
    "purpose_score" INTEGER,
    "purpose_rationale" TEXT NOT NULL,
    "purpose_origin" "CraapDimensionOrigin" NOT NULL,
    "purpose_anchors" JSONB,

    "unknowns" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "limitations" TEXT[] DEFAULT ARRAY[]::TEXT[],

    "origin" "CraapEvaluationOrigin" NOT NULL,
    "input_fingerprint" TEXT NOT NULL,
    "ruleset_version" TEXT NOT NULL,
    "prompt_version" TEXT,
    "model_used" TEXT,
    "llm_raw_response" JSONB,
    "config_snapshot" JSONB,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CraapEvaluation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CraapEvaluationReview" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "processed_item_id" TEXT NOT NULL,
    "craap_evaluation_id" TEXT NOT NULL,
    "action" "CraapReviewAction" NOT NULL,
    "reviewer_user_id" TEXT NOT NULL,
    "comment" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "corrected_evaluation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CraapEvaluationReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- Cible FK composite : garantit qu'une review référence une évaluation du même projet/document.
CREATE UNIQUE INDEX "CraapEvaluation_project_id_processed_item_id_id_key" ON "CraapEvaluation"("project_id", "processed_item_id", "id");

-- CreateIndex
CREATE INDEX "CraapEvaluation_project_id_processed_item_id_created_at_idx" ON "CraapEvaluation"("project_id", "processed_item_id", "created_at");

-- CreateIndex
CREATE INDEX "CraapEvaluation_project_id_created_at_idx" ON "CraapEvaluation"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "CraapEvaluation_qualification_id_idx" ON "CraapEvaluation"("qualification_id");

-- CreateIndex
CREATE INDEX "CraapEvaluation_created_by_user_id_idx" ON "CraapEvaluation"("created_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "CraapEvaluation_project_item_fingerprint_key" ON "CraapEvaluation"("project_id", "processed_item_id", "input_fingerprint");

-- CreateIndex
CREATE INDEX "CraapEvaluationReview_project_id_processed_item_id_created_at_idx" ON "CraapEvaluationReview"("project_id", "processed_item_id", "created_at");

-- CreateIndex
CREATE INDEX "CraapEvaluationReview_project_evaluation_created_at_idx" ON "CraapEvaluationReview"("project_id", "craap_evaluation_id", "created_at");

-- CreateIndex
CREATE INDEX "CraapEvaluationReview_reviewer_user_id_idx" ON "CraapEvaluationReview"("reviewer_user_id");

-- CreateIndex
CREATE INDEX "CraapEvaluationReview_corrected_evaluation_id_idx" ON "CraapEvaluationReview"("corrected_evaluation_id");

-- CreateIndex
CREATE UNIQUE INDEX "CraapEvaluationReview_eval_reviewer_action_idempotency_key" ON "CraapEvaluationReview"("craap_evaluation_id", "reviewer_user_id", "action", "idempotency_key");

-- AddForeignKey
ALTER TABLE "CraapEvaluation" ADD CONSTRAINT "CraapEvaluation_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CraapEvaluation" ADD CONSTRAINT "CraapEvaluation_project_id_processed_item_id_fkey" FOREIGN KEY ("project_id", "processed_item_id") REFERENCES "ProcessedItem"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- FK composite : qualification du même projet/document.
-- Nom raccourci (< 63 chars) pour compatibilité identifiant PostgreSQL.
ALTER TABLE "CraapEvaluation" ADD CONSTRAINT "CraapEvaluation_project_item_qualification_fkey" FOREIGN KEY ("project_id", "processed_item_id", "qualification_id") REFERENCES "DocumentQualification"("project_id", "processed_item_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CraapEvaluation" ADD CONSTRAINT "CraapEvaluation_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CraapEvaluationReview" ADD CONSTRAINT "CraapEvaluationReview_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CraapEvaluationReview" ADD CONSTRAINT "CraapEvaluationReview_project_id_processed_item_id_fkey" FOREIGN KEY ("project_id", "processed_item_id") REFERENCES "ProcessedItem"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- FK composite : l'évaluation reviewée doit appartenir au même projet/document.
-- Nom raccourci (< 63 chars) pour compatibilité identifiant PostgreSQL.
ALTER TABLE "CraapEvaluationReview" ADD CONSTRAINT "CraapEvaluationReview_project_item_evaluation_fkey" FOREIGN KEY ("project_id", "processed_item_id", "craap_evaluation_id") REFERENCES "CraapEvaluation"("project_id", "processed_item_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- FK composite : l'évaluation corrigée doit appartenir au même projet/document.
-- Nom raccourci (< 63 chars) pour compatibilité identifiant PostgreSQL.
ALTER TABLE "CraapEvaluationReview" ADD CONSTRAINT "CraapEvaluationReview_project_item_corrected_eval_fkey" FOREIGN KEY ("project_id", "processed_item_id", "corrected_evaluation_id") REFERENCES "CraapEvaluation"("project_id", "processed_item_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CraapEvaluationReview" ADD CONSTRAINT "CraapEvaluationReview_reviewer_user_id_fkey" FOREIGN KEY ("reviewer_user_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Contraintes métier (additives) : cohérence statut/score + bornes + justification non vide.
ALTER TABLE "CraapEvaluation"
  ADD CONSTRAINT "CraapEvaluation_currency_status_score_chk" CHECK (
    ("currency_status" = 'KNOWN' AND "currency_score" IN (0, 1, 2)) OR
    ("currency_status" IN ('UNKNOWN', 'NOT_APPLICABLE') AND "currency_score" IS NULL)
  ),
  ADD CONSTRAINT "CraapEvaluation_relevance_status_score_chk" CHECK (
    ("relevance_status" = 'KNOWN' AND "relevance_score" IN (0, 1, 2)) OR
    ("relevance_status" IN ('UNKNOWN', 'NOT_APPLICABLE') AND "relevance_score" IS NULL)
  ),
  ADD CONSTRAINT "CraapEvaluation_authority_status_score_chk" CHECK (
    ("authority_status" = 'KNOWN' AND "authority_score" IN (0, 1, 2)) OR
    ("authority_status" IN ('UNKNOWN', 'NOT_APPLICABLE') AND "authority_score" IS NULL)
  ),
  ADD CONSTRAINT "CraapEvaluation_accuracy_status_score_chk" CHECK (
    ("accuracy_status" = 'KNOWN' AND "accuracy_score" IN (0, 1, 2)) OR
    ("accuracy_status" IN ('UNKNOWN', 'NOT_APPLICABLE') AND "accuracy_score" IS NULL)
  ),
  ADD CONSTRAINT "CraapEvaluation_purpose_status_score_chk" CHECK (
    ("purpose_status" = 'KNOWN' AND "purpose_score" IN (0, 1, 2)) OR
    ("purpose_status" IN ('UNKNOWN', 'NOT_APPLICABLE') AND "purpose_score" IS NULL)
  ),
  ADD CONSTRAINT "CraapEvaluation_currency_rationale_not_blank" CHECK (length(btrim("currency_rationale")) > 0),
  ADD CONSTRAINT "CraapEvaluation_relevance_rationale_not_blank" CHECK (length(btrim("relevance_rationale")) > 0),
  ADD CONSTRAINT "CraapEvaluation_authority_rationale_not_blank" CHECK (length(btrim("authority_rationale")) > 0),
  ADD CONSTRAINT "CraapEvaluation_accuracy_rationale_not_blank" CHECK (length(btrim("accuracy_rationale")) > 0),
  ADD CONSTRAINT "CraapEvaluation_purpose_rationale_not_blank" CHECK (length(btrim("purpose_rationale")) > 0),
  ADD CONSTRAINT "CraapEvaluation_input_fingerprint_not_blank" CHECK (length(btrim("input_fingerprint")) > 0),
  ADD CONSTRAINT "CraapEvaluation_ruleset_version_not_blank" CHECK (length(btrim("ruleset_version")) > 0);

ALTER TABLE "CraapEvaluationReview"
  ADD CONSTRAINT "CraapEvaluationReview_idempotency_key_not_blank" CHECK (length(btrim("idempotency_key")) > 0),
  ADD CONSTRAINT "CraapEvaluationReview_corrected_action_requires_eval" CHECK (
    ("action" = 'CORRECTED' AND "corrected_evaluation_id" IS NOT NULL) OR
    ("action" IN ('VALIDATED', 'REJECTED') AND "corrected_evaluation_id" IS NULL)
  ),
  ADD CONSTRAINT "CraapEvaluationReview_corrected_not_self" CHECK (
    "corrected_evaluation_id" IS NULL OR "corrected_evaluation_id" <> "craap_evaluation_id"
  );
