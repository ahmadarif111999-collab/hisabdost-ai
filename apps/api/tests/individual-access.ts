import assert from 'node:assert/strict';
import { partnerDigest } from '../src/modules/auth/partner-recovery';
import { randomBytes,randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from '../src/modules/auth/auth.service';
import { issueRecoveryCode, validRecoveryCode } from '../src/modules/auth/recovery';
import { PrismaService } from '../src/prisma/prisma.service';
import { BusinessesService } from '../src/modules/businesses/businesses.service';

export async function verifyIndividualAccess(prisma: PrismaService) {
  const url = new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
  if (process.env.CI !== 'true' || url.host !== 'localhost:5432' || url.pathname !== '/pakbooks' || url.username !== 'pakbooks') {
    throw new Error('Use the isolated CI database.');
  }
  const auth = new AuthService(prisma,new JwtService({secret:process.env.JWT_SECRET}));
  const businesses = new BusinessesService(prisma);
  const email = randomUUID()+'@example.invalid';
  const password = randomUUID();
  const initial = await auth.register({name:'Synthetic user', email, password});
  assert.equal(initial.firm,null);
  const imported = 'Legacy_' + randomUUID() + '@example.invalid';
  const legacy = await prisma.user.create({data:{email:' '+imported+' ', name:'Legacy fixture', passwordHash:(await prisma.user.findUniqueOrThrow({where:{email}})).passwordHash}});
  assert.equal((await auth.login({email:imported.toLowerCase(),password})).user.id,legacy.id);
  await assert.rejects(auth.login({email:imported.replace('_','x'),password}),/Invalid/);
  await prisma.user.create({data:{email:imported.toLowerCase(),name:'Duplicate fixture',passwordHash:legacy.passwordHash}});
  await assert.rejects(auth.login({email:imported,password}),/Invalid/);
  await assert.rejects(auth.recover({email:imported,password:randomUUID(),code:issueRecoveryCode(legacy)}),/Invalid/);
  const user = await prisma.user.findUniqueOrThrow({where:{email}});
  const firm = await prisma.organization.create({data:{name:'ProBiz Consultants',type:'ACCOUNTANT_FIRM'}});
  const member = await prisma.organizationMember.create({data:{
    organizationId:firm.id, userId:user.id, role:'FIRM_PARTNER', status:'inactive',
  }});
  await assert.rejects(auth.login({email,password:randomUUID()}),/Invalid/);
  assert.equal((await auth.login({email,password})).firm,null);
  assert.equal((await auth.me(user.id)).memberships.length,0);
  assert.equal((await businesses.list(user.id)).length,0);
  await assert.rejects(businesses.ensureFirmAdministrator(user.id));
  const code = issueRecoveryCode(user);
  assert(!validRecoveryCode({...user, id:randomUUID()},code));
  const now=Date.now;
  try {
    Date.now=()=>now()+16*60000;
    assert(!validRecoveryCode(user,code));
  } finally { Date.now=now; }
  const newPassword = randomUUID();
  const recover = () => auth.recover({email,password:newPassword,code});
  const results = await Promise.allSettled([recover(), recover()]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  await assert.rejects(recover(),/Invalid/);
  await assert.rejects(auth.login({email,password}),/Invalid/);
  assert.equal((await auth.login({email,password:newPassword})).firm,null);
  assert.equal((await prisma.organizationMember.findUniqueOrThrow({where:{id:member.id}})).status,'inactive');
  assert.equal(await prisma.auditLog.count({where:{userId:user.id,action:'INDIVIDUAL_ACCOUNT_RECOVERY'}}),1);
  const secret='HD1-'+randomBytes(32).toString('base64url');
  const current=await prisma.user.findUniqueOrThrow({where:{id:user.id}});
  const addCode=(start:number)=>prisma.$executeRaw`INSERT INTO "PartnerRecovery" ("userId","memberId",digest,version,"issuedAt","expiresAt") VALUES (${user.id},${member.id},${partnerDigest(secret)},${current.updatedAt}::timestamptz AT TIME ZONE 'UTC',${new Date(start)}::timestamptz AT TIME ZONE 'UTC',${new Date(start+900000)}::timestamptz AT TIME ZONE 'UTC') ON CONFLICT ("userId") DO UPDATE SET "issuedAt"=excluded."issuedAt","expiresAt"=excluded."expiresAt"`;
  const password3=randomUUID();
  const tryCode=()=>auth.recover({email,password:password3,code:secret});
  await addCode(Date.now()-1500);
  await assert.rejects(tryCode(),/Invalid/);
  await prisma.organizationMember.update({where:{id:member.id},data:{status:'active'}});
  await addCode(Date.now()-910000); await assert.rejects(tryCode(),/Invalid/);
  await addCode(Date.now()-1500);
  await assert.rejects(auth.recover({email,password:password3,code:secret.slice(0,-2)+'??'}),/Invalid/);
  const pair=await Promise.allSettled([tryCode(),tryCode()]);
  assert.equal(pair.filter(p=>p.status==='fulfilled').length,1);
  await assert.rejects(tryCode(),/Invalid/);
  assert.equal((await auth.login({email,password:password3})).firm?.role,'FIRM_PARTNER');
  assert.equal(await prisma.auditLog.count({where:{userId:user.id,action:'INDIVIDUAL_ACCOUNT_RECOVERY'}}),2);
  console.log('Private operator code, revoked account, expiry, concurrency and replay passed.');
  console.log('Individual login, revoked membership and single-use recovery passed.');
}
