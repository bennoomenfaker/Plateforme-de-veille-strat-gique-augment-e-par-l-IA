-- CH-1 : comptes connectés externes (ingestion webhook/n8n, relais
-- Feedly/Google Alerts, adaptateur Hexabot). Migration additive :
-- le jeton d'ingestion n'est stocké que sous forme de hash SHA-256,
-- le secret optionnel est chiffré au repos (enveloppe AES-256-GCM).
CREATE TABLE "ConnectedAccount" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "secret_encrypted" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_ingestion_at" TIMESTAMP(3),
    "ingestion_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectedAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConnectedAccount_token_hash_key" ON "ConnectedAccount"("token_hash");
CREATE INDEX "ConnectedAccount_user_id_idx" ON "ConnectedAccount"("user_id");

ALTER TABLE "ConnectedAccount"
    ADD CONSTRAINT "ConnectedAccount_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
