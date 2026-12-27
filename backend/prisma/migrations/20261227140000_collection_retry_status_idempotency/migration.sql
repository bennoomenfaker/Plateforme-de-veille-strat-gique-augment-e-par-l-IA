-- Lot 3: conserver les échecs partiels et rendre les relances atomiques.
-- Changements additifs uniquement; aucun job ni log existant n'est supprimé.
ALTER TYPE "JobStatus" ADD VALUE IF NOT EXISTS 'PARTIAL';

ALTER TABLE "CollectionJob"
  ADD COLUMN "retry_of_job_id" TEXT,
  ADD COLUMN "retry_idempotency_key" TEXT;

-- Reconstitue le lien des anciens jobs de retry conservé dans le JSON logs.
UPDATE "CollectionJob"
SET "retry_of_job_id" = "logs"->>'retry_of_job_id'
WHERE "retry_of_job_id" IS NULL
  AND jsonb_typeof("logs") = 'object'
  AND "logs" ? 'retry_of_job_id'
  AND NULLIF("logs"->>'retry_of_job_id', '') IS NOT NULL;

CREATE INDEX "CollectionJob_retry_of_job_id_idx"
  ON "CollectionJob"("retry_of_job_id");

CREATE UNIQUE INDEX "CollectionJob_retry_idempotency_key_key"
  ON "CollectionJob"("retry_idempotency_key");
