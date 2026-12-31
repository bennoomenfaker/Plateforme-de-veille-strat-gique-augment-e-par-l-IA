CREATE TABLE "DecisionTree" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "recommendation_id" TEXT NOT NULL,
  "options" JSONB NOT NULL,
  "selected_option" TEXT,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DecisionTree_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DecisionTree_recommendation_id_key" ON "DecisionTree"("recommendation_id");
CREATE INDEX "DecisionTree_project_id_idx" ON "DecisionTree"("project_id");
ALTER TABLE "DecisionTree" ADD CONSTRAINT "DecisionTree_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DecisionTree" ADD CONSTRAINT "DecisionTree_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "Recommendation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PreMortem" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "action_plan_id" TEXT NOT NULL,
  "failure_modes" JSONB NOT NULL,
  "mitigation_plan" TEXT NOT NULL,
  "stop_criteria" JSONB NOT NULL,
  "review_date" TIMESTAMP(3) NOT NULL,
  "created_by" TEXT NOT NULL,
  "last_alert_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PreMortem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PreMortem_action_plan_id_key" ON "PreMortem"("action_plan_id");
CREATE INDEX "PreMortem_project_id_review_date_idx" ON "PreMortem"("project_id", "review_date");
ALTER TABLE "PreMortem" ADD CONSTRAINT "PreMortem_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PreMortem" ADD CONSTRAINT "PreMortem_action_plan_id_fkey" FOREIGN KEY ("action_plan_id") REFERENCES "ActionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "StrategicClassification" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "object_type" TEXT NOT NULL,
  "object_id" TEXT NOT NULL,
  "pestel" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "porter" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "swot" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "rationale" TEXT NOT NULL,
  "classified_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StrategicClassification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StrategicClassification_project_id_object_type_object_id_key" ON "StrategicClassification"("project_id", "object_type", "object_id");
CREATE INDEX "StrategicClassification_project_id_object_type_idx" ON "StrategicClassification"("project_id", "object_type");
ALTER TABLE "StrategicClassification" ADD CONSTRAINT "StrategicClassification_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
