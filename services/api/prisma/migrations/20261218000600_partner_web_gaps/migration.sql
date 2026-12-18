-- Optional "collector arrived" step in home lab collection.
ALTER TYPE "BookingStatus" ADD VALUE IF NOT EXISTS 'collector_arrived' AFTER 'collector_on_way';

-- Bank linking: only the Razorpay linked-account id, the bank name and the last 4 digits are kept.
ALTER TABLE "Hospital" ADD COLUMN "bankName" TEXT, ADD COLUMN "bankLast4" TEXT, ADD COLUMN "bankLinkedAt" TIMESTAMP(3);

-- Pay-at-clinic method and walk-in extra tokens.
ALTER TABLE "Booking" ADD COLUMN "clinicPayMethod" TEXT, ADD COLUMN "isExtra" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LedgerEntry" ADD COLUMN "method" TEXT;
ALTER TABLE "Settlement" ADD COLUMN "clinicCollections" JSONB NOT NULL DEFAULT '{}';
