-- Migration additive : second avis IA sur la qualification.
CREATE TABLE "QualificationAiProposal" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "processed_item_id" TEXT NOT NULL,
  "qualification_id" TEXT NOT NULL,
  "proposed_decision" TEXT NOT NULL,
  "nature" TEXT NOT NULL,
  "confidence" DOUBLE PRECISION NOT NULL,
  "justification" TEXT NOT NULL,
  "citations" TEXT[],
  "prompt_version" TEXT NOT NULL,
  "configured_model" TEXT NOT NULL,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QualificationAiProposal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "QualificationAiProposal_project_id_qualification_id_created_idx" ON "QualificationAiProposal"("project_id", "qualification_id", "created_at");
ALTER TABLE "QualificationAiProposal" ADD CONSTRAINT "QualificationAiProposal_project_id_processed_item_id_quali_fkey"
  FOREIGN KEY ("project_id", "processed_item_id", "qualification_id")
  REFERENCES "DocumentQualification"("project_id", "processed_item_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
