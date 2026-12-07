-- Additive only; apply to the verified test database first, then the production database before deployment.
BEGIN;
ALTER TABLE "Customer"
  ADD COLUMN IF NOT EXISTS "code" TEXT,
  ADD COLUMN IF NOT EXISTS "contactPerson" TEXT,
  ADD COLUMN IF NOT EXISTS "isSalesTaxRegistered" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "paymentTermsDays" INTEGER,
  ADD COLUMN IF NOT EXISTS "defaultAccountId" TEXT,
  ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Vendor"
  ADD COLUMN IF NOT EXISTS "code" TEXT,
  ADD COLUMN IF NOT EXISTS "contactPerson" TEXT,
  ADD COLUMN IF NOT EXISTS "isSalesTaxRegistered" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "paymentTermsDays" INTEGER,
  ADD COLUMN IF NOT EXISTS "defaultAccountId" TEXT,
  ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"Customer"'::regclass AND conname = 'Customer_defaultAccountId_fkey') THEN
    ALTER TABLE "Customer" ADD CONSTRAINT "Customer_defaultAccountId_fkey" FOREIGN KEY ("defaultAccountId") REFERENCES "Account"(id) ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"Vendor"'::regclass AND conname = 'Vendor_defaultAccountId_fkey') THEN
    ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_defaultAccountId_fkey" FOREIGN KEY ("defaultAccountId") REFERENCES "Account"(id) ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
COMMIT;
