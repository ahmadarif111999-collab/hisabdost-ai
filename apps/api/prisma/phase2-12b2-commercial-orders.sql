-- 12B.2. Rehearse on isolated Neon with a recovery point and verify counts before release.
BEGIN;
SET LOCAL lock_timeout = '3s';
-- CreateTable
CREATE TABLE "CommercialOrder" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "referenceNo" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "partyName" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "approvedById" TEXT,
    "postedId" TEXT,
    "postedReference" TEXT,
    "journalReference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommercialOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommercialOrder_businessId_state_createdAt_idx" ON "CommercialOrder"("businessId", "state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CommercialOrder_businessId_createdById_requestId_key" ON "CommercialOrder"("businessId", "createdById", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "CommercialOrder_businessId_referenceNo_key" ON "CommercialOrder"("businessId", "referenceNo");

-- CreateIndex
CREATE UNIQUE INDEX "CommercialOrder_businessId_postedId_key" ON "CommercialOrder"("businessId", "postedId");

-- AddForeignKey
ALTER TABLE "CommercialOrder" ADD CONSTRAINT "CommercialOrder_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CommercialOrder"
  ADD CONSTRAINT "commercial_order_kind" CHECK ("kind" IN ('sales_order','purchase_order','sales_draft','purchase_draft')),
  ADD CONSTRAINT "commercial_order_state" CHECK ("state" IN ('DRAFT','SUBMITTED','APPROVED','REJECTED','POSTED')),
  ADD CONSTRAINT "commercial_order_amount" CHECK ("amount" > 0 AND "version" > 0),
  ADD CONSTRAINT "commercial_order_review" CHECK (("state" IN ('APPROVED','POSTED')) = ("approvedById" IS NOT NULL) AND "createdById" IS DISTINCT FROM "approvedById"),
  ADD CONSTRAINT "commercial_order_conversion" CHECK (
    ("state" = 'POSTED' AND "postedId" IS NOT NULL AND "postedReference" IS NOT NULL AND "journalReference" IS NOT NULL) OR
    ("state" <> 'POSTED' AND "postedId" IS NULL AND "postedReference" IS NULL AND "journalReference" IS NULL)
  );
COMMIT;
