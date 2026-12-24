ALTER TABLE "OrganizationMember" ADD COLUMN designation text, ADD COLUMN "extraAccess" text[] NOT NULL DEFAULT '{}';

ALTER TABLE "BusinessMember" ADD COLUMN designation text, ADD COLUMN "extraAccess" text[] NOT NULL DEFAULT '{}';

CREATE TABLE "TeamInvitation" (
 id text PRIMARY KEY,
 "organizationId" text NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "businessId" text REFERENCES "Business"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "issuedBy" text NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 email text NOT NULL,
 designation text NOT NULL,
 role text NOT NULL,
 "extraAccess" text[] NOT NULL DEFAULT '{}',
 digest text NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'pending',
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" timestamp(3) NOT NULL,
 "acceptedAt" timestamp(3),
 CONSTRAINT "TeamInvitation_scope" CHECK (("businessId" IS NULL AND role IN ('FIRM_PARTNER','FIRM_MANAGER','FIRM_ACCOUNTANT','FIRM_STAFF')) OR ("businessId" IS NOT NULL AND role IN ('CLIENT_OWNER','CLIENT_MANAGER','CLIENT_STAFF'))),
 CONSTRAINT "TeamInvitation_status" CHECK (status IN ('pending','accepted','cancelled','failed')),
 CONSTRAINT "TeamInvitation_expiry" CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '24 hours'),
 CONSTRAINT "TeamInvitation_digest" CHECK (digest ~ '^[a-f0-9]{64}$')
);

CREATE INDEX "TeamInvitation_organizationId_status_idx" ON "TeamInvitation" ("organizationId",status);
