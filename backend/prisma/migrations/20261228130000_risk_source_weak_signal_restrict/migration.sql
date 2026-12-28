-- Correction post PR #9 : la FK composite (project_id, source_weak_signal_id)
-- ne peut pas utiliser ON DELETE SET NULL, car PostgreSQL mettrait aussi
-- project_id (NOT NULL, obligatoire) à NULL. Restrict refuse proprement la
-- suppression d'un signal encore lié à un risque. Migration additive :
-- aucune donnée existante n'est modifiée, Risk.project_id reste NOT NULL.
ALTER TABLE "Risk"
  DROP CONSTRAINT "Risk_project_id_source_weak_signal_id_fkey";

ALTER TABLE "Risk" ADD CONSTRAINT "Risk_project_id_source_weak_signal_id_fkey"
  FOREIGN KEY ("project_id", "source_weak_signal_id")
  REFERENCES "WeakSignal"("project_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
