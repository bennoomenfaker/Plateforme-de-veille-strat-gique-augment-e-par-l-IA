ALTER TABLE "Project" ADD COLUMN "ahp_weights" JSONB;

CREATE TYPE "ContradictionStatus" AS ENUM ('TO_REVIEW', 'CONFIRMED', 'DISMISSED');
CREATE TABLE "BayesianHistory" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "hypothesis_id" TEXT NOT NULL,
  "evidence_id" TEXT NOT NULL,
  "prior" DOUBLE PRECISION NOT NULL,
  "posterior" DOUBLE PRECISION NOT NULL,
  "bayes_factor" DOUBLE PRECISION NOT NULL,
  "interpretation" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BayesianHistory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BayesianHistory_hypothesis_id_evidence_id_key" ON "BayesianHistory"("hypothesis_id", "evidence_id");
CREATE INDEX "BayesianHistory_project_id_hypothesis_id_created_at_idx" ON "BayesianHistory"("project_id", "hypothesis_id", "created_at");
CREATE INDEX "BayesianHistory_evidence_id_idx" ON "BayesianHistory"("evidence_id");
ALTER TABLE "BayesianHistory" ADD CONSTRAINT "BayesianHistory_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BayesianHistory" ADD CONSTRAINT "BayesianHistory_hypothesis_id_fkey" FOREIGN KEY ("hypothesis_id") REFERENCES "ProjectHypothesis"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BayesianHistory" ADD CONSTRAINT "BayesianHistory_evidence_id_fkey" FOREIGN KEY ("evidence_id") REFERENCES "Evidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ContradictionReview" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "evidence_a_id" TEXT NOT NULL,
  "evidence_b_id" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "similarity" DOUBLE PRECISION NOT NULL,
  "posture_a" TEXT NOT NULL,
  "posture_b" TEXT NOT NULL,
  "explanation" TEXT NOT NULL,
  "status" "ContradictionStatus" NOT NULL DEFAULT 'TO_REVIEW',
  "reviewed_by" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ContradictionReview_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContradictionReview_project_id_evidence_a_id_evidence_b_id_key" ON "ContradictionReview"("project_id", "evidence_a_id", "evidence_b_id");
CREATE INDEX "ContradictionReview_project_id_status_idx" ON "ContradictionReview"("project_id", "status");
ALTER TABLE "ContradictionReview" ADD CONSTRAINT "ContradictionReview_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContradictionReview" ADD CONSTRAINT "ContradictionReview_evidence_a_id_fkey" FOREIGN KEY ("evidence_a_id") REFERENCES "Evidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContradictionReview" ADD CONSTRAINT "ContradictionReview_evidence_b_id_fkey" FOREIGN KEY ("evidence_b_id") REFERENCES "Evidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Risk"
  ADD COLUMN "impact_dimensions" JSONB,
  ADD COLUMN "weighted_impact" DOUBLE PRECISION,
  ADD COLUMN "amdec_severity" INTEGER,
  ADD COLUMN "amdec_occurrence" INTEGER,
  ADD COLUMN "amdec_detection" INTEGER,
  ADD COLUMN "amdec_rpn" INTEGER;
