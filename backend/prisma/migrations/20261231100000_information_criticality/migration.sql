CREATE TABLE "InformationCriticality" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "processed_item_id" TEXT NOT NULL,
  "impact" INTEGER NOT NULL CHECK ("impact" BETWEEN 1 AND 4),
  "urgency" INTEGER NOT NULL CHECK ("urgency" BETWEEN 1 AND 4),
  "nature" TEXT NOT NULL DEFAULT 'NEUTRAL',
  "impact_rationale" TEXT NOT NULL,
  "urgency_rationale" TEXT NOT NULL,
  "origin" TEXT NOT NULL DEFAULT 'HUMAN',
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "action_deadline" TIMESTAMP(3),
  "escalated_at" TIMESTAMP(3),
  "validated_by" TEXT,
  "validated_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InformationCriticality_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InformationCriticality_project_id_processed_item_id_key" ON "InformationCriticality"("project_id","processed_item_id");
CREATE INDEX "InformationCriticality_project_id_status_idx" ON "InformationCriticality"("project_id","status");
ALTER TABLE "InformationCriticality" ADD CONSTRAINT "InformationCriticality_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InformationCriticality" ADD CONSTRAINT "InformationCriticality_project_id_processed_item_id_fkey"
  FOREIGN KEY ("project_id","processed_item_id") REFERENCES "ProcessedItem"("project_id","id") ON DELETE CASCADE ON UPDATE CASCADE;
