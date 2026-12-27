-- Lot 4 : normalisation des tendances par le volume global de collecte.
-- Migration strictement additive : les snapshots historiques restent lisibles
-- et utilisent frequency quand les nouvelles colonnes sont NULL.
ALTER TABLE "TrendPoint"
  ADD COLUMN "corpus_volume" INTEGER,
  ADD COLUMN "normalized_frequency" DOUBLE PRECISION;

ALTER TABLE "TrendPoint"
  ADD CONSTRAINT "TrendPoint_corpus_volume_non_negative"
    CHECK ("corpus_volume" IS NULL OR "corpus_volume" >= 0),
  ADD CONSTRAINT "TrendPoint_normalized_frequency_range"
    CHECK ("normalized_frequency" IS NULL OR ("normalized_frequency" >= 0 AND "normalized_frequency" <= 1));
