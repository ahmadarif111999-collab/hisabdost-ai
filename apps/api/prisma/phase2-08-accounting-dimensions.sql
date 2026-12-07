-- Additive only. Test on an isolated database branch before production rollout.
BEGIN;
CREATE TABLE IF NOT EXISTS "CostCentre" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "parentId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CostCentre_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CostCentre_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CostCentre"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "CostCentre_businessId_code_key" ON "CostCentre"("businessId", "code");
CREATE INDEX IF NOT EXISTS "CostCentre_businessId_parentId_idx" ON "CostCentre"("businessId", "parentId");
ALTER TABLE "JournalLine" ADD COLUMN IF NOT EXISTS "costCentreId" TEXT;
ALTER TABLE "AccountHeadRequest" ADD COLUMN IF NOT EXISTS "suggestedParentAccountId" TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"JournalLine"'::regclass AND conname = 'JournalLine_costCentreId_fkey') THEN
    ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_costCentreId_fkey" FOREIGN KEY ("costCentreId") REFERENCES "CostCentre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"AccountHeadRequest"'::regclass AND conname = 'AccountHeadRequest_suggestedParentAccountId_fkey') THEN
    ALTER TABLE "AccountHeadRequest" ADD CONSTRAINT "AccountHeadRequest_suggestedParentAccountId_fkey" FOREIGN KEY ("suggestedParentAccountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "JournalLine_costCentreId_idx" ON "JournalLine"("costCentreId");
COMMIT;
