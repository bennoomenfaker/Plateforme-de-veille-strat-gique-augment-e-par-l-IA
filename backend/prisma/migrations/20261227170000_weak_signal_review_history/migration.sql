-- Lot 3 : migration additive.
CREATE TABLE "WeakSignalReviewHistory" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "weak_signal_id" TEXT NOT NULL,
  "previous_status" TEXT NOT NULL,
  "new_status" TEXT NOT NULL,
  "note" TEXT,
  "user_id" TEXT,
  "emergence_score" DOUBLE PRECISION,
  "confidence_level" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WeakSignalReviewHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WeakSignalReviewHistory_project_id_weak_signal_id_created_a_idx" ON "WeakSignalReviewHistory"("project_id", "weak_signal_id", "created_at");
ALTER TABLE "WeakSignalReviewHistory" ADD CONSTRAINT "WeakSignalReviewHistory_project_id_weak_signal_id_fkey"
  FOREIGN KEY ("project_id", "weak_signal_id") REFERENCES "WeakSignal"("project_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
