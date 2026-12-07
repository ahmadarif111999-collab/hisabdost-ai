-- Additive only; test on an isolated branch before production.
BEGIN;
CREATE TABLE IF NOT EXISTS "CostCentreTemplateConfig" (
  "organizationId" TEXT NOT NULL,
  "templateId" TEXT NOT NULL,
  "rows" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CostCentreTemplateConfig_pkey" PRIMARY KEY ("organizationId", "templateId"),
  CONSTRAINT "CostCentreTemplateConfig_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
COMMIT;
