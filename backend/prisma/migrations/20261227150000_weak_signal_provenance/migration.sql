-- Lot 1 : migration additive (aucune donnée existante modifiée).
ALTER TABLE "WeakSignal"
  ADD COLUMN "independent_source_count" INTEGER,
  ADD COLUMN "legacy_score" DOUBLE PRECISION,
  ADD COLUMN "method_version" TEXT;

CREATE UNIQUE INDEX "WeakSignal_project_id_id_key" ON "WeakSignal"("project_id", "id");

CREATE TABLE "WeakSignalDocument" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "weak_signal_id" TEXT NOT NULL,
  "processed_item_id" TEXT NOT NULL,
  "window" TEXT NOT NULL,
  "first_linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_detected_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WeakSignalDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WeakSignalDocument_weak_signal_id_processed_item_id_key" ON "WeakSignalDocument"("weak_signal_id", "processed_item_id");
CREATE INDEX "WeakSignalDocument_project_id_processed_item_id_idx" ON "WeakSignalDocument"("project_id", "processed_item_id");

ALTER TABLE "WeakSignalDocument" ADD CONSTRAINT "WeakSignalDocument_project_id_weak_signal_id_fkey"
  FOREIGN KEY ("project_id", "weak_signal_id") REFERENCES "WeakSignal"("project_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeakSignalDocument" ADD CONSTRAINT "WeakSignalDocument_project_id_processed_item_id_fkey"
  FOREIGN KEY ("project_id", "processed_item_id") REFERENCES "ProcessedItem"("project_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
