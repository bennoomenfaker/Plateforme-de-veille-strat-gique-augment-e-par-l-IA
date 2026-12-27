-- Lot 5 : confiance informationnelle persistée séparément de la criticité P×I.
ALTER TABLE "Risk"
  ADD COLUMN "information_confidence_level" TEXT,
  ADD COLUMN "information_confidence_rationale" TEXT,
  ADD COLUMN "independent_source_count" INTEGER,
  ADD COLUMN "confidence_rules_version" TEXT;
