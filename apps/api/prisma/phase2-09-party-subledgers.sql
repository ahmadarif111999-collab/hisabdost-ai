-- Additive only. Test against a fresh isolated branch before production rollout.
BEGIN;
CREATE TABLE IF NOT EXISTS "PartyOpeningSplit" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "partyKind" TEXT NOT NULL,
  "partyId" TEXT NOT NULL,
  "lineId" TEXT NOT NULL,
  "amount" DECIMAL(65,30) NOT NULL CHECK ("amount" > 0),
  "dueDate" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartyOpeningSplit_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PartyOpeningSplit_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "JournalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CHECK ("partyKind" IN ('customer','vendor'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "PartyOpeningSplit_businessId_partyKind_partyId_lineId_key" ON "PartyOpeningSplit"("businessId","partyKind","partyId","lineId");
CREATE INDEX IF NOT EXISTS "PartyOpeningSplit_lineId_idx" ON "PartyOpeningSplit"("lineId");
CREATE TABLE IF NOT EXISTS "PartySettlement" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "partyKind" TEXT NOT NULL,
  "partyId" TEXT NOT NULL,
  "openLineId" TEXT NOT NULL,
  "creditLineId" TEXT NOT NULL,
  "amount" DECIMAL(65,30) NOT NULL CHECK ("amount" > 0),
  "effectiveDate" TIMESTAMP(3) NOT NULL,
  "reversedDate" TIMESTAMP(3),
  "reversalReason" TEXT,
  "createdById" TEXT NOT NULL,
  "reversedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartySettlement_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PartySettlement_openLineId_fkey" FOREIGN KEY ("openLineId") REFERENCES "JournalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PartySettlement_creditLineId_fkey" FOREIGN KEY ("creditLineId") REFERENCES "JournalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CHECK ("partyKind" IN ('customer','vendor')),
  CHECK ("openLineId" <> "creditLineId"),
  CHECK ("reversedDate" IS NULL OR "reversedDate" >= "effectiveDate")
);
CREATE INDEX IF NOT EXISTS "PartySettlement_businessId_partyKind_partyId_effectiveDate_idx" ON "PartySettlement"("businessId","partyKind","partyId","effectiveDate");
CREATE INDEX IF NOT EXISTS "PartySettlement_openLineId_idx" ON "PartySettlement"("openLineId");
CREATE INDEX IF NOT EXISTS "PartySettlement_creditLineId_idx" ON "PartySettlement"("creditLineId");
CREATE INDEX IF NOT EXISTS "JournalLine_accountId_journalEntryId_idx" ON "JournalLine"("accountId","journalEntryId");
COMMIT;
