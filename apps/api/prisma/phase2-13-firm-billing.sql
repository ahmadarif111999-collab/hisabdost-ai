BEGIN;
SET LOCAL lock_timeout = '3s';
-- CreateTable
CREATE TABLE "FirmBillingEntry" (
    "id" TEXT NOT NULL,
    "firmId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "invoiceId" TEXT,
    "issued" DATE NOT NULL,
    "due" DATE,
    "description" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "firmName" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FirmBillingEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FirmBillingEntry_firmId_clientId_issued_idx" ON "FirmBillingEntry"("firmId", "clientId", "issued");

-- CreateIndex
CREATE UNIQUE INDEX "FirmBillingEntry_firmId_operationId_key" ON "FirmBillingEntry"("firmId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "FirmBillingEntry_firmId_reference_key" ON "FirmBillingEntry"("firmId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "FirmBillingEntry_id_firmId_clientId_currency_key" ON "FirmBillingEntry"("id", "firmId", "clientId", "currency");

-- AddForeignKey
ALTER TABLE "FirmBillingEntry" ADD CONSTRAINT "FirmBillingEntry_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FirmBillingEntry" ADD CONSTRAINT "FirmBillingEntry_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FirmBillingEntry" ADD CONSTRAINT "FirmBillingEntry_invoiceId_firmId_clientId_currency_fkey" FOREIGN KEY ("invoiceId", "firmId", "clientId", "currency") REFERENCES "FirmBillingEntry"("id", "firmId", "clientId", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "FirmBillingEntry"
  ADD CONSTRAINT "firm_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "firm_due" CHECK (("invoiceId" IS NULL AND "due" IS NOT NULL AND "due" >= "issued") OR ("invoiceId" IS NOT NULL AND "invoiceId" <> "id" AND "due" IS NULL));
COMMIT;
