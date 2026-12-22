-- CRAAP V1 — corrections C3/C4 + D19(b). Migration strictement additive.
--
-- 1. `config_snapshot_v2` : snapshot d'auditabilité versionné, construit et
--    validé côté serveur. La colonne historique `config_snapshot` est
--    conservée en lecture seule : aucune ligne existante n'est réécrite et
--    aucun snapshot rétroactif n'est inventé.
-- 2. Contrainte C4 : une pertinence KNOWN exige une qualification.
--    Additive et vérifiable sur les données existantes ; si des lignes
--    historiques la violent, la migration échoue volontairement (aucune
--    réécriture silencieuse). Vérification préalable :
--
--    SELECT count(*) FROM "CraapEvaluation"
--    WHERE "relevance_status" = 'KNOWN' AND "qualification_id" IS NULL;
--
-- Rollback :
--    ALTER TABLE "CraapEvaluation"
--      DROP CONSTRAINT IF EXISTS "CraapEvaluation_relevance_known_requires_qualification";
--    ALTER TABLE "CraapEvaluation" DROP COLUMN IF EXISTS "config_snapshot_v2";

ALTER TABLE "CraapEvaluation" ADD COLUMN IF NOT EXISTS "config_snapshot_v2" JSONB;

ALTER TABLE "CraapEvaluation"
  ADD CONSTRAINT "CraapEvaluation_relevance_known_requires_qualification" CHECK (
    "relevance_status" <> 'KNOWN' OR "qualification_id" IS NOT NULL
  );
