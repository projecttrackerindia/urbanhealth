-- Gateway refund retries (outbox job) and the last error seen.
ALTER TABLE "Refund" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Refund" ADD COLUMN "lastError" TEXT;
