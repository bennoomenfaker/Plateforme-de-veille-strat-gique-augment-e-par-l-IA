-- Lot 2 : migration additive.
ALTER TABLE "WeakSignal" ADD COLUMN "stale_since" TIMESTAMP(3);
