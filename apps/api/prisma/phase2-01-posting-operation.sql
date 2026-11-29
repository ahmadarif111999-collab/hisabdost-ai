-- Review and apply to a verified database branch before deploying Phase II 01.
-- Additive only. Do NOT run prisma db push against production for this change.
BEGIN;
CREATE TABLE IF NOT EXISTS "PostingOperation" (
  "businessId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "response" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PostingOperation_pkey" PRIMARY KEY ("businessId", "userId", "operationId"),
  CONSTRAINT "PostingOperation_businessId_fkey" FOREIGN KEY ("businessId")
    REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
COMMIT;
