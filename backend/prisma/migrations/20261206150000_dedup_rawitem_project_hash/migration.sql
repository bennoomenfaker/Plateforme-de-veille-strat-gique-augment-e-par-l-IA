-- Déduplication multi-projets : l'unicité du hash d'un RawItem devient scopée
-- au projet. Deux projets peuvent désormais conserver le même document sans
-- que le second soit silencieusement ignoré.
--
-- Aucune donnée n'est modifiée : l'ancienne contrainte globale impliquait déjà
-- l'unicité du couple (project_id, hash), donc la nouvelle contrainte est
-- satisfaite par toutes les lignes existantes.
--
-- Prérequis production : exécuter avant migration le contrôle
--   SELECT project_id, hash, count(*) FROM "RawItem"
--   GROUP BY project_id, hash HAVING count(*) > 1;
-- qui doit retourner 0 ligne.

-- DropIndex
DROP INDEX "RawItem_hash_key";

-- CreateIndex
CREATE UNIQUE INDEX "RawItem_project_id_hash_key" ON "RawItem"("project_id", "hash");
