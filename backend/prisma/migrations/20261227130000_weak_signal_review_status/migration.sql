-- Mission 1 Lot 5 : validation humaine des signaux faibles.
-- Ajout additif uniquement : les lignes existantes deviennent PROPOSED.
ALTER TABLE "WeakSignal" ADD COLUMN "review_status" TEXT NOT NULL DEFAULT 'PROPOSED';
ALTER TABLE "WeakSignal" ADD COLUMN "review_note" TEXT;
