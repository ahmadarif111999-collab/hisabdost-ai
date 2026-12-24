import { randomBytes } from 'node:crypto';
import { isEmail } from 'class-validator';
import nodemailer from 'nodemailer';
import { PrismaService } from '../../prisma/prisma.service';
import { partnerDigest } from './partner-recovery';

export type PartnerMailbox = {
  firmId: string;
  deliver: (to: string, code: string) => Promise<void>;
};

// A single production-only secret pins the mailbox and the existing organization.
// The caller cannot select a sender, server, firm, return URL or recipient.
export function partnerMailbox(): PartnerMailbox | null {
  if (process.env.VERCEL_ENV !== 'production' || !process.env.PARTNER_RECOVERY_GMAIL) return null;
  try {
    const {firmId, address, appPassword} = JSON.parse(process.env.PARTNER_RECOVERY_GMAIL);
    if (typeof firmId !== 'string' || !/^[a-z0-9]{20,40}$/.test(firmId) ||
        typeof address !== 'string' || !isEmail(address) ||
        typeof appPassword !== 'string' || !/^[a-z]{16}$/.test(appPassword)) return null;
    return {
      firmId,
      async deliver(to, code) {
        const smtp = nodemailer.createTransport({
          host: 'smtp.gmail.com', port: 465, secure: true,
          auth: {user: address, pass: appPassword},
          connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000,
          disableFileAccess: true, disableUrlAccess: true, logger: false, debug: false,
        });
        try {
          const result = await smtp.sendMail({
            from: {name: 'HisabDost AI', address}, to: [{name: '', address: to}],
            subject: 'Your HisabDost partner recovery code',
            text: [
              'Use this private code once within 15 minutes to set your own partner password.',
              '', code, '', 'https://hisabdost-ai-web.vercel.app/recover', '',
              'Enter the code only on that page. Nobody at the firm needs to know it.',
              'If you did not request this, ignore this message. Your password has not changed.',
            ].join('\n'),
          });
          if (result.accepted.length !== 1) throw new Error('Delivery unavailable');
        } finally { smtp.close(); }
      },
    };
  } catch { return null; }
}

export async function sendPartnerRecovery(db: PrismaService, requested: string, mailbox: PartnerMailbox) {
  // Match the stored address exactly after the same normalization used at login.
  // No fuzzy matching, domain aliases, caller-supplied reply address or CC.
  const matches = await db.$queryRaw<{id:string; email:string; memberId:string}[]>`
    SELECT u.id, btrim(u.email) AS email, m.id AS "memberId"
    FROM "User" u
    JOIN "OrganizationMember" m ON m."userId"=u.id
    JOIN "Organization" o ON o.id=m."organizationId"
    WHERE lower(btrim(u.email))=lower(btrim(${requested}))
      AND o.id=${mailbox.firmId} AND o.name='ProBiz Consultants' AND o.type='ACCOUNTANT_FIRM'
      AND m.status='active' AND m.role='FIRM_PARTNER'
      AND NOT EXISTS (SELECT 1 FROM "User" other
        WHERE lower(btrim(other.email))=lower(btrim(u.email)) AND other.id<>u.id)
    LIMIT 2`;
  if (matches.length !== 1 || !isEmail(matches[0].email)) return;
  const user = matches[0];
  const code = 'HDM-' + randomBytes(32).toString('base64url');
  const digest = partnerDigest(code);
  const audit = { userId:user.id, organizationId:mailbox.firmId, entityType:'User', entityId:user.id };
  const reserved = await db.$transaction(async tx => {
    // Serialize reservations across serverless instances. Never cancel a valid
    // private code in response to a public request, including an operator code.
    const locked = await tx.$queryRaw<{id:string}[]>`
      SELECT u.id FROM "User" u JOIN "OrganizationMember" m ON m."userId"=u.id
      WHERE u.id=${user.id} AND btrim(u.email)=${user.email} AND m.id=${user.memberId}
        AND m."organizationId"=${mailbox.firmId} AND m.status='active' AND m.role='FIRM_PARTNER'
      FOR UPDATE OF u,m`;
    if (locked.length !== 1) return false;
    const recent = await tx.auditLog.count({where: {
      userId:user.id, action:'PARTNER_MAIL_REQUEST', createdAt:{gte:new Date(Date.now()-86400000)},
    }});
    if (recent >= 6) return false;
    const count = await tx.$executeRaw`
      INSERT INTO "PartnerRecovery" ("userId","memberId",digest,version,"issuedAt","expiresAt")
      SELECT id,${user.memberId},${digest},"updatedAt",timezone('UTC',now()),timezone('UTC',now())+interval '15 minutes'
      FROM "User" WHERE id=${user.id}
      ON CONFLICT ("userId") DO UPDATE SET
        "memberId"=excluded."memberId",digest=excluded.digest,version=excluded.version,
        "issuedAt"=excluded."issuedAt","expiresAt"=excluded."expiresAt","usedAt"=NULL
      WHERE "PartnerRecovery"."expiresAt" <= timezone('UTC',now())
        OR ("PartnerRecovery"."usedAt" IS NOT NULL AND "PartnerRecovery"."issuedAt" <= timezone('UTC',now())-interval '2 minutes')`;
    if (count !== 1) return false;
    await tx.auditLog.create({data:{...audit,action:'PARTNER_MAIL_REQUEST'}});
    return true;
  });
  if (!reserved) return;
  try {
    await mailbox.deliver(user.email, code);
  } catch {
    // Suppress SMTP exceptions, which can contain the envelope or credentials.
    await db.$transaction([
      db.partnerRecovery.updateMany({where:{userId:user.id,digest,usedAt:null},data:{usedAt:new Date()}}),
      db.auditLog.create({data:{...audit,action:'PARTNER_MAIL_FAILED'}}),
    ]);
    return;
  }
  await db.auditLog.create({data:{...audit,action:'PARTNER_MAIL_ACCEPTED'}});
}
