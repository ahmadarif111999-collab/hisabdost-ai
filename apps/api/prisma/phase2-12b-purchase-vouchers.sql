-- Additive only. Rehearse on a fresh isolated database branch before production.
-- Existing rows remain unchanged; nullable fields preserve all legacy records.
BEGIN;
ALTER TABLE "Expense"
  ADD COLUMN IF NOT EXISTS "dueDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "supplierReference" TEXT,
  ADD COLUMN IF NOT EXISTS "supplierReferenceKey" TEXT,
  ADD COLUMN IF NOT EXISTS "commercialDetails" JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS "Expense_businessId_vendorId_supplierReferenceKey_key"
  ON "Expense" ("businessId", "vendorId", "supplierReferenceKey");
COMMIT;
