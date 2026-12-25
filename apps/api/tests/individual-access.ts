import assert from 'node:assert/strict';
import { eligiblePartner, partnerDigest } from '../src/modules/auth/partner-recovery';
import { partnerMailbox, sendPartnerRecovery } from '../src/modules/auth/partner-mail';
import { randomBytes,randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { partnerHome } from '../src/modules/firm/partner-home';
import { FirmService } from '../src/modules/firm/firm.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { issueRecoveryCode, validRecoveryCode } from '../src/modules/auth/recovery';
import { PrismaService } from '../src/prisma/prisma.service';
import { BusinessesService } from '../src/modules/businesses/businesses.service';
import { TeamService } from '../src/modules/firm/team';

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
  const legacySession = await auth.login({email:imported.toLowerCase(),password});
  assert.equal(legacySession.user.id,legacy.id);
  assert.deepEqual(legacySession.workspace,await businesses.workspace(legacy.id));
  assert.deepEqual(legacySession.workspace?.list,[]);
  const utfPassword = 'Finance-' + randomUUID() + '-حساب';
  const unicode = await auth.register({email: randomUUID()+'@example.invalid',password:utfPassword,name:'Unicode'});
  assert.equal((await auth.login({email:unicode.user.email,password:utfPassword})).user.id,unicode.user.id);
  await assert.rejects(auth.login({email:unicode.user.email,password:utfPassword+'x'}),/Invalid/);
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
  const inactiveLogin = await auth.login({email,password,includePartnerHome:true});
  assert.equal(inactiveLogin.firm,null);
  assert.equal(inactiveLogin.partnerHome,undefined);
  await assert.rejects(partnerHome(prisma,user.id,user.updatedAt,firm.id),/Sign in again/);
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
  await assert.rejects(auth.login({email,password:newPassword}),/Invalid/);
  const logins = {userId:user.id,action:'PARTNER_LOGIN'};
  assert.equal(await prisma.auditLog.count({where:logins}),0);
  const signedIn = await auth.login({email,password:password3,includePartnerHome:true});
  const home = signedIn.partnerHome;
  assert(home && home.firm.id === firm.id);
  const standard = await new FirmService(prisma,businesses).dashboard(user.id);
  for (const key of ['clientSlotsUsed','clientSlotLimit','pendingAiActions','pendingAccountHeadRequests',
    'pendingReportRequests','missingDocuments','clientPendingInvoices','canManageTeam'] as const) {
    assert.equal(home[key],standard[key]);
  }
  assert.deepEqual(home.members.map(m=>m.id).sort(),standard.members.map(m=>m.id).sort());
  assert.deepEqual(home.clients.map(c=>c.id),standard.clients.map(c=>c.id));
  assert.equal(home.members.length,1);
  assert.deepEqual(Object.keys(home.members[0].user).sort(),['email','name']);
  const revision = (await prisma.user.findUniqueOrThrow({where:{id:user.id}})).updatedAt;
  await assert.rejects(partnerHome(prisma,user.id,new Date(0),firm.id),/Sign in again/);
  await assert.rejects(partnerHome(prisma,user.id,revision,randomUUID()),/Sign in again/);
  assert.equal((await auth.login({email:unicode.user.email,password:utfPassword,includePartnerHome:true})).partnerHome,undefined);
  assert.equal(signedIn.firm?.role,'FIRM_PARTNER');
  assert.deepEqual(signedIn.workspace,await businesses.workspace(user.id));
  assert(!JSON.stringify(signedIn.workspace).includes('passwordHash'));
  await auth.me(user.id);
  const events = await prisma.auditLog.findMany({where:logins,select:{
    organizationId:true, entityId:true, beforeJson:true, afterJson:true, ipAddress:true,
  }});
  assert.deepEqual(events,[{organizationId:firm.id, entityId:user.id, beforeJson:null, afterJson:null, ipAddress:null}]);
  assert.equal(await prisma.auditLog.count({where:{userId:user.id,action:'INDIVIDUAL_ACCOUNT_RECOVERY'}}),2);
  assert.equal(partnerMailbox(),null);
  const received:string[]=[];
  const mailbox={firmId:firm.id,deliver:async (to:string, code:string)=>{
    assert.equal(to,email);
    received.push(code);
  }};
  // A firm of the same name cannot qualify via a different ID.
  const otherFirm=await prisma.organization.create({data:{name:'ProBiz Consultants',type:'ACCOUNTANT_FIRM'}});
  await sendPartnerRecovery(prisma,email,{...mailbox,firmId:otherFirm.id});
  await sendPartnerRecovery(prisma,randomUUID()+'@example.invalid',mailbox);
  for (const role of ['FIRM_STAFF','FIRM_OWNER','ADMIN','FIRM_ACCOUNTANT','FIRM_MANAGER','VIEWER'] as const) {
    await prisma.organizationMember.update({where:{id:member.id},data:{role}});
    await sendPartnerRecovery(prisma,email,mailbox);
  }
  await prisma.organizationMember.update({where:{id:member.id},data:{role:'FIRM_PARTNER',status:'inactive'}});
  await sendPartnerRecovery(prisma,email,mailbox);
  assert.equal(received.length,0);
  await prisma.organizationMember.update({where:{id:member.id},data:{status:'active'}});
  const expire=()=>prisma.partnerRecovery.update({where:{userId:user.id},data:{
    issuedAt:new Date(Date.now()-920000),expiresAt:new Date(Date.now()-20000),
  }});
  await expire();
  await sendPartnerRecovery(prisma,email,{...mailbox,deliver:async()=>{throw Error('Simulated outage')}});
  assert((await prisma.partnerRecovery.findUniqueOrThrow({where:{userId:user.id}})).usedAt);
  await expire();
  await Promise.all([0,1,2].map(()=>sendPartnerRecovery(prisma,email.toUpperCase(),mailbox)));
  assert.equal(received.length,1);
  assert(await eligiblePartner(prisma,user.id,received[0],false,firm.id));
  assert(!await eligiblePartner(prisma,user.id,received[0],false,otherFirm.id));
  assert(!await eligiblePartner(prisma,user.id,received[0]));
  await prisma.organizationMember.update({where:{id:member.id},data:{role:'FIRM_STAFF'}});
  assert(!await eligiblePartner(prisma,user.id,received[0],false,firm.id));
  await prisma.organizationMember.update({where:{id:member.id},data:{role:'FIRM_PARTNER'}});
  for(let attempt=0;attempt<5;attempt++) {
    await expire();
    await sendPartnerRecovery(prisma,email,mailbox);
  }
  assert.equal(received.length,5);
  assert.equal(await prisma.auditLog.count({where:{userId:user.id,action:'PARTNER_MAIL_REQUEST'}}),6);
  console.log('Partner-only mail, firm pin, concurrency, delivery failure, limits and revocation passed.');
  console.log('Private operator code, revoked account, expiry, concurrency and replay passed.');
  console.log('Individual login, revoked membership and single-use recovery passed.');

  // Exercise the actual guard and service. A test or preview cannot send mail.
  const team=new TeamService(prisma,businesses);
  const roster=await team.list(user.id);
  assert.equal(roster.mailEnabled,false);
  assert.deepEqual(roster.roles.map(r=>r.id).sort(),[
    'CLIENT_ASSIGNED','CLIENT_MANAGER','CLIENT_OWNER','CLIENT_REVIEWER','CLIENT_STAFF',
    'FIRM_ACCOUNTANT','FIRM_MANAGER','FIRM_PARTNER','FIRM_STAFF',
  ]);
  const choices=(id:string)=>roster.roles.find(r=>r.id===id)!.extras;
  assert.deepEqual(choices('FIRM_PARTNER'),[]);
  for(const id of ['CLIENT_ASSIGNED','CLIENT_REVIEWER']){
    assert(!choices(id).some(key=>key==='FIRM_BILLING'||key==='TEMPLATES'||key.startsWith('LIMIT_FILE_')));
  }
  for(const grant of ['SALE','BUY','EXPENSE','JV','BPV','BRV','CPV','CRV','CV','MATCH_INVOICES']){
    assert(choices('CLIENT_ASSIGNED').includes(grant));
    assert(choices('CLIENT_STAFF').includes(grant));
    assert(!choices('CLIENT_REVIEWER').includes(grant));
  }
  const invitation={email:randomUUID()+'@example.invalid',password:password3,role:'FIRM_PARTNER',designation:'Partner',businessId:'',extraAccess:[]};
  await assert.rejects(team.invite(user.id,{...invitation,password:randomUUID()}),/Verify/);
  await assert.rejects(team.invite(user.id,{...invitation,role:'CLIENT_STAFF',businessId:'some-id',extraAccess:['TEMPLATES']}),/valid scope/);
  await assert.rejects(team.invite(user.id,invitation),/not connected/);
  assert.equal(await prisma.teamInvitation.count({where:{organizationId:firm.id}}),0);
  await assert.rejects(team.manage(user.id,{id:member.id,password:password3,action:'firm'}),/Cannot revoke/);
  const person=await auth.register({email:randomUUID()+'@example.invalid',password:randomUUID(),name:'Isolated colleague'});
  const colleague=await prisma.organizationMember.create({data:{organizationId:firm.id,userId:person.user.id,role:'FIRM_PARTNER'}});
  assert.equal((await team.list(person.user.id)).firm.length,2);
  for(const role of ['FIRM_MANAGER','FIRM_ACCOUNTANT','FIRM_STAFF','ADMIN','FIRM_OWNER','SUPER_ADMIN'] as const) {
    await prisma.organizationMember.update({where:{id:colleague.id},data:{role}});
    await assert.rejects(team.list(person.user.id),/administrator/);
  }
  const beforeVersion=await prisma.user.findUniqueOrThrow({where:{id:person.user.id}});
  await team.manage(user.id,{id:colleague.id,password:password3,action:'firm'});
  assert.equal((await team.list(user.id)).firm.length,1);
  assert.equal((await prisma.organizationMember.findUniqueOrThrow({where:{id:colleague.id}})).status,'revoked');
  assert((await prisma.user.findUniqueOrThrow({where:{id:person.user.id}})).updatedAt>beforeVersion.updatedAt);
  console.log('Partner management, sender disabled, self-protection, privilege checks and revocation passed.');
}
