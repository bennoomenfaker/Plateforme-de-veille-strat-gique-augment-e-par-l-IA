-- Lot 5 : traçabilité explicite signal faible -> risque interprété par un analyste.
-- Migration additive : les risques existants conservent source_weak_signal_id = NULL.
ALTER TABLE "Risk"
  ADD COLUMN "source_weak_signal_id" TEXT;

CREATE INDEX "Risk_project_id_source_weak_signal_id_idx"
  ON "Risk"("project_id", "source_weak_signal_id");

ALTER TABLE "Risk" ADD CONSTRAINT "Risk_project_id_source_weak_signal_id_fkey"
  FOREIGN KEY ("project_id", "source_weak_signal_id")
  REFERENCES "WeakSignal"("project_id", "id")
  ON DELETE SET NULL ON UPDATE CASCADE;
