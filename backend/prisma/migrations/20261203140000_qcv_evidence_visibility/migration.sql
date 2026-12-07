-- Migration additive : visibilité des preuves exploitables (E6) et distinction
-- entre preuves vérifiées, preuves exploitables et preuves exclues pour faible
-- pertinence. Aucun DROP, aucune suppression de données. Les évaluations
-- existantes restent valides ; les deux nouveaux compteurs démarrent à 0 et
-- seront recalculés au prochain QCV.

ALTER TABLE "HypothesisEvaluation"
    ADD COLUMN "exploitable_evidence_count" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "excluded_low_relevance_count" INTEGER NOT NULL DEFAULT 0;
