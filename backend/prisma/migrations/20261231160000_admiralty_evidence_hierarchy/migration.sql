CREATE TYPE "EvidenceLevel" AS ENUM ('PRIMARY', 'SECONDARY', 'TERTIARY');

ALTER TABLE "Evidence"
ADD COLUMN "evidence_level" "EvidenceLevel" NOT NULL DEFAULT 'SECONDARY',
ADD COLUMN "level_rationale" TEXT;

CREATE TABLE "SourceReliability" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "source_name" TEXT NOT NULL,
  "reliability" TEXT NOT NULL,
  "credibility" INTEGER NOT NULL,
  "rationale" TEXT NOT NULL,
  "evaluated_by" TEXT NOT NULL,
  "evaluated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SourceReliability_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SourceReliability_project_id_source_name_key" ON "SourceReliability"("project_id", "source_name");
CREATE INDEX "SourceReliability_project_id_idx" ON "SourceReliability"("project_id");
ALTER TABLE "SourceReliability" ADD CONSTRAINT "SourceReliability_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
