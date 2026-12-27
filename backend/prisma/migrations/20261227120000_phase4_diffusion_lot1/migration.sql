-- Phase 4 Lot 1 : modèle de données de diffusion (additif, aucune suppression).
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'DETECTED';
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "title" TEXT;
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "assigned_to_id" TEXT;
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "acknowledged_at" TIMESTAMP(3);
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "acknowledged_by" TEXT;
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "resolved_at" TIMESTAMP(3);
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "resolved_by" TEXT;
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "dismissed_reason" TEXT;
ALTER TABLE "Alert" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "Notification" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "alertId" TEXT,
  "projectId" TEXT,
  "title" TEXT NOT NULL,
  "body" TEXT,
  "type" TEXT NOT NULL DEFAULT 'INFO',
  "severity" TEXT,
  "isRead" BOOLEAN NOT NULL DEFAULT false,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "UserNotificationPreference" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "inAppEnabled" BOOLEAN NOT NULL DEFAULT true,
  "emailEnabled" BOOLEAN NOT NULL DEFAULT true,
  "emailTypes" JSONB,
  "minSeverity" TEXT NOT NULL DEFAULT 'INFO',
  "frequency" TEXT NOT NULL DEFAULT 'IMMEDIATE',
  "projectIds" JSONB,
  "quietStart" TEXT,
  "quietEnd" TEXT,
  "digestEnabled" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserNotificationPreference_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DeliveryHistory" (
  "id" TEXT NOT NULL,
  "alertId" TEXT,
  "projectId" TEXT,
  "channel" TEXT NOT NULL,
  "recipient" TEXT,
  "recipient_id" TEXT,
  "status" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "error_message" TEXT,
  "provider_ref" TEXT,
  "dedup_key" TEXT,
  "sent_at" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeliveryHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Notification_userId_isRead_idx" ON "Notification"("userId", "isRead");
CREATE INDEX IF NOT EXISTS "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_alertId_idx" ON "Notification"("alertId");
CREATE UNIQUE INDEX IF NOT EXISTS "UserNotificationPreference_userId_key" ON "UserNotificationPreference"("userId");
CREATE INDEX IF NOT EXISTS "DeliveryHistory_projectId_createdAt_idx" ON "DeliveryHistory"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "DeliveryHistory_alertId_idx" ON "DeliveryHistory"("alertId");
CREATE INDEX IF NOT EXISTS "DeliveryHistory_dedup_key_idx" ON "DeliveryHistory"("dedup_key");
CREATE INDEX IF NOT EXISTS "Alert_projectId_status_idx" ON "Alert"("projectId", "status");
CREATE INDEX IF NOT EXISTS "Alert_assigned_to_id_idx" ON "Alert"("assigned_to_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Alert_assigned_to_id_fkey') THEN
    ALTER TABLE "Alert" ADD CONSTRAINT "Alert_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Notification_userId_fkey') THEN
    ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Notification_alertId_fkey') THEN
    ALTER TABLE "Notification" ADD CONSTRAINT "Notification_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserNotificationPreference_userId_fkey') THEN
    ALTER TABLE "UserNotificationPreference" ADD CONSTRAINT "UserNotificationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DeliveryHistory_alertId_fkey') THEN
    ALTER TABLE "DeliveryHistory" ADD CONSTRAINT "DeliveryHistory_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
