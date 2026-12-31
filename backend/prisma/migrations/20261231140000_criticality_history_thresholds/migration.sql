ALTER TABLE "Project" ADD COLUMN "criticality_thresholds" JSONB;
CREATE TABLE "InformationCriticalityHistory" (
  "id" TEXT NOT NULL,
  "criticality_id" TEXT NOT NULL,
  "old_zone" TEXT,
  "new_zone" TEXT NOT NULL,
  "changed_by" TEXT,
  "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InformationCriticalityHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InformationCriticalityHistory_criticality_id_changed_at_idx" ON "InformationCriticalityHistory"("criticality_id","changed_at");
ALTER TABLE "InformationCriticalityHistory" ADD CONSTRAINT "InformationCriticalityHistory_criticality_id_fkey"
  FOREIGN KEY ("criticality_id") REFERENCES "InformationCriticality"("id") ON DELETE CASCADE ON UPDATE CASCADE;
