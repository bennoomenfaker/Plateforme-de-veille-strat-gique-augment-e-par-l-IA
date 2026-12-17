-- Validation humaine des documents qualifiés REVIEW.
-- Migration strictement additive : nouvelle table + nouvel enum.
-- Aucune donnée existante n'est modifiée ni supprimée.

CREATE TYPE "HumanReviewDecision" AS ENUM ('APPROVED', 'REJECTED');

CREATE TABLE "DocumentQualificationReview" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "processed_item_id" TEXT NOT NULL,
    "qualification_id" TEXT NOT NULL,
    "decision" "HumanReviewDecision" NOT NULL,
    "reviewer_user_id" TEXT NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentQualificationReview_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DocumentQualificationReview_project_id_processed_item_id_created_at_idx"
    ON "DocumentQualificationReview"("project_id", "processed_item_id", "created_at");

CREATE INDEX "DocumentQualificationReview_project_id_qualification_id_created_at_idx"
    ON "DocumentQualificationReview"("project_id", "qualification_id", "created_at");

CREATE INDEX "DocumentQualificationReview_qualification_id_idx"
    ON "DocumentQualificationReview"("qualification_id");

ALTER TABLE "DocumentQualificationReview"
    ADD CONSTRAINT "DocumentQualificationReview_project_id_processed_item_id_fkey"
    FOREIGN KEY ("project_id", "processed_item_id")
    REFERENCES "ProcessedItem"("project_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "DocumentQualificationReview"
    ADD CONSTRAINT "DocumentQualificationReview_qualification_id_fkey"
    FOREIGN KEY ("qualification_id")
    REFERENCES "DocumentQualification"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "DocumentQualificationReview"
    ADD CONSTRAINT "DocumentQualificationReview_reviewer_user_id_fkey"
    FOREIGN KEY ("reviewer_user_id")
    REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
