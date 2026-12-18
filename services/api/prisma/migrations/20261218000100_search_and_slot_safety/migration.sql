-- Search (CONTRACT §4): pg_trgm + tsvector GIN indexes. searchText is maintained by the API
-- (provider name, qualification, specialty names, hospital name, area); the tsvector is generated from it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE "Provider" DROP COLUMN "searchVector";
ALTER TABLE "Provider" ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce("searchText", ''))) STORED;
ALTER TABLE "LabTest" DROP COLUMN "searchVector";
ALTER TABLE "LabTest" ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce("searchText", ''))) STORED;
ALTER TABLE "Hospital" DROP COLUMN "searchVector";
ALTER TABLE "Hospital" ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce("searchText", ''))) STORED;

CREATE INDEX "Provider_searchVector_idx" ON "Provider" USING GIN ("searchVector");
CREATE INDEX "Provider_searchText_trgm_idx" ON "Provider" USING GIN ("searchText" gin_trgm_ops);
CREATE INDEX "Provider_name_trgm_idx" ON "Provider" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "LabTest_searchVector_idx" ON "LabTest" USING GIN ("searchVector");
CREATE INDEX "LabTest_searchText_trgm_idx" ON "LabTest" USING GIN ("searchText" gin_trgm_ops);
CREATE INDEX "Hospital_searchVector_idx" ON "Hospital" USING GIN ("searchVector");
CREATE INDEX "Hospital_searchText_trgm_idx" ON "Hospital" USING GIN ("searchText" gin_trgm_ops);

-- Human booking codes: B4502 (doctor), L210 (lab), D0088 (diet).
CREATE SEQUENCE IF NOT EXISTS booking_code_doctor_seq START 4501;
CREATE SEQUENCE IF NOT EXISTS booking_code_lab_seq START 201;
CREATE SEQUENCE IF NOT EXISTS booking_code_diet_seq START 81;

-- Slot safety (CONTRACT §9): when a slot holds a single booking, a second live booking on the same
-- slot key is impossible even if the advisory lock were bypassed.
CREATE UNIQUE INDEX "Booking_exclusive_slot_uq" ON "Booking" ("slotKey")
  WHERE "slotExclusive" AND "status" NOT IN ('cancelled_by_patient', 'cancelled_by_clinic', 'payment_failed', 'rescheduled');
CREATE INDEX "Booking_slotKey_idx" ON "Booking" ("slotKey");

-- Ledger entries are append-only.
CREATE OR REPLACE FUNCTION ledger_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'LedgerEntry rows are append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ledger_entry_no_delete BEFORE DELETE ON "LedgerEntry"
  FOR EACH ROW WHEN (current_setting('uh.allow_ledger_delete', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION ledger_no_delete();
