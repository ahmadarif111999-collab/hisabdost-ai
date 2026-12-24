import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';

export function partnerDigest(code: string) {
  return createHash('sha256').update(code,'utf8').digest('hex');
}

// Only a verified operator can insert a digest. Neither issuance nor account
// enumeration is exposed by HTTP. Repeat checks under row locks at consumption.
export async function eligiblePartner(tx: Prisma.TransactionClient, id: string, code: string, lock=false) {
  if (!/^HD1-[A-Za-z0-9_-]{43}$/.test(code)) return false;
  const found = await tx.$queryRaw<{ok:number}[]>`
    SELECT 1 AS ok FROM "PartnerRecovery" r
    JOIN "User" u ON r."userId"=u.id AND u."updatedAt"=r.version
    JOIN "OrganizationMember" m ON m.id=r."memberId" AND m."userId"=u.id
    JOIN "Organization" o ON m."organizationId"=o.id
    WHERE r."userId"=${id} AND r.digest=${partnerDigest(code)}
    AND m.status='active' AND m.role='FIRM_PARTNER'
    AND o.name='ProBiz Consultants' AND o.type='ACCOUNTANT_FIRM'
    AND r."usedAt" IS NULL AND r."issuedAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
    AND r."expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
    AND r."expiresAt" <= r."issuedAt" + INTERVAL '15 minutes'
    ${lock ? Prisma.sql`FOR UPDATE OF r,u,m` : Prisma.empty}`;
  return found.length===1;
}

export async function consumePartner(tx: Prisma.TransactionClient, id:string, code:string) {
  if (!await eligiblePartner(tx,id,code,true)) return false;
  const count=await tx.$executeRaw`UPDATE "PartnerRecovery"
    SET "usedAt"=clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "userId"=${id} AND digest=${partnerDigest(code)} AND "usedAt" IS NULL
      AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')`;
  return count===1;
}
