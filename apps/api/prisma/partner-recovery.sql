CREATE TABLE "PartnerRecovery" (
  "userId" TEXT NOT NULL PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "memberId" TEXT NOT NULL REFERENCES "OrganizationMember"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "digest" TEXT NOT NULL UNIQUE,
  "version" TIMESTAMP(3) NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  CONSTRAINT "PartnerRecovery_digest" CHECK ("digest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "PartnerRecovery_ttl" CHECK ("expiresAt" > "issuedAt" AND "expiresAt" <= "issuedAt" + INTERVAL '15 minutes')
);
