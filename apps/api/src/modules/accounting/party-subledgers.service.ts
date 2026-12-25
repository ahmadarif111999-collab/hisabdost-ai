import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { assignedGrant } from '../../common/auth/action-access';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BusinessesService } from '../businesses/businesses.service';
import { balanceJournalFilter } from '../../common/accounting-balance.util';
import { executePosting } from '../../common/accounting-posting.util';
import { PartyKind, partyKind, partyRows } from '../../common/party-master.util';

const D = Prisma.Decimal.clone({ precision: 90 });
const zero = () => new D(0);
const dayMs = 86400000;
export function pakistanToday() { return new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10); }
function dateOnly(raw: unknown) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new BadRequestException('Use a date in YYYY-MM-DD format.');
  const date = new Date(`${raw}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== raw) throw new BadRequestException('Invalid date.');
  return date;
}
function nextDay(date: Date) { return new Date(date.getTime() + dayMs); }
function amount(raw: unknown) {
  if (typeof raw !== 'string' || !/^\d{1,18}(?:\.\d{1,2})?$/.test(raw)) throw new BadRequestException('Enter a positive amount with at most two decimal places.');
  const value = new D(raw);
  if (!value.gt(0)) throw new BadRequestException('Amount must be positive.');
  return value;
}
function textId(raw: unknown) {
  if (typeof raw !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(raw)) throw new BadRequestException('Invalid selection. Refresh and retry.');
  return raw;
}
const clientRoles = ['CLIENT_OWNER','CLIENT_MANAGER'];
const firmRoles = ['OWNER','ADMIN','ACCOUNTANT','FIRM_OWNER','FIRM_PARTNER','FIRM_MANAGER','FIRM_ACCOUNTANT','SUPER_ADMIN'] as const;
function canManageOpening(access: Awaited<ReturnType<BusinessesService['getUserAccessForBusiness']>>) {
  return Boolean(access.firmMembership && firmRoles.some(r => r === access.firmMembership!.role));
}
type ClientAccess = { role: string; extraAccess: string[] } | null;
function mayMatch(member: ClientAccess) {
  return assignedGrant(member, 'MATCH_INVOICES') &&
    !member?.extraAccess.some(k => k === 'LIMIT_ALLOCATE' || k === 'LIMIT_SUBLEDGER');
}
function matchSide(kind: PartyKind, sourceType: string) {
  if (kind === 'customer') {
    return sourceType === 'invoice' ? 'invoice' : sourceType === 'customer_payment' ? 'payment' : null;
  }
  return sourceType === 'purchase' || sourceType === 'expense' ? 'invoice'
    : sourceType === 'supplier_payment' ? 'payment' : null;
}
function canManage(access: Awaited<ReturnType<BusinessesService['getUserAccessForBusiness']>>) {
  return canManageOpening(access) || Boolean(access.clientMembership && clientRoles.includes(access.clientMembership.role));
}
// Read-only selection: a settlement must never trigger period repair or new GL journals.
export async function openPeriod(tx: Prisma.TransactionClient, businessId: string, date: Date) {
  const periods = await tx.accountingPeriod.findMany({where:{businessId},orderBy:{startDate:'asc'}});
  for(let i=1;i<periods.length;i++)if(periods[i].startDate<=periods[i-1].endDate)throw new ConflictException('Review overlapping accounting periods before changing the subledger.');
  const period=periods.find(p=>p.startDate<=date&&p.endDate>=date);
  if(!period||!['OPEN','REOPENED'].includes(period.status))throw new BadRequestException('The accounting date must belong to an existing open or reopened period.');
  return period;
}
// Include inactive/previously approved descendants for historical balances.
export function controlAccountIds(accounts: { id: string; code: string; type: string; parentAccountId: string | null }[], kind: PartyKind) {
  const type = kind === 'customer' ? 'ASSET' : 'LIABILITY';
  const root = accounts.find(a => a.code === (kind === 'customer' ? '1100' : '2000') && a.type === type);
  if (!root) throw new BadRequestException('The required receivable/payable control account is missing or misclassified.');
  const ids = new Set([root.id]);
  let changed = true;
  while (changed) { changed = false; for (const a of accounts) if (a.type === type && a.parentAccountId && ids.has(a.parentAccountId) && !ids.has(a.id)) { ids.add(a.id); changed = true; } }
  return [...ids];
}
function natural(kind: PartyKind, debit: Prisma.Decimal, credit: Prisma.Decimal) { return kind === 'customer' ? new D(debit.toFixed()).minus(credit.toFixed()) : new D(credit.toFixed()).minus(debit.toFixed()); }
function total(values: Prisma.Decimal[]) { return values.reduce((a,b) => a.plus(b), zero()); }
export function ageBucket(due: string | null, asOf: Date) {
  if (!due) return 'unknown';
  const days = Math.floor((asOf.getTime() - dateOnly(due).getTime()) / dayMs);
  return days <= 0 ? 'current' : days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
}
const buckets = ['current','1-30','31-60','61-90','90+','unknown'];
type Item = { lineId: string; partyId: string; date: string; journalReference: string | null; reference: string | null; narration: string; accountCode: string; accountName: string; sourceType: string; value: Prisma.Decimal; remaining: Prisma.Decimal; dueDate: string | null; dueBasis: string; openingSplit: boolean; canRemoveOpening: boolean };
function partyTotals(items: Item[], asOf: Date) {
  const ageing = Object.fromEntries(buckets.map(b => [b,zero()])) as Record<string, Prisma.Decimal>;
  let outstanding = zero(), advances = zero();
  for (const item of items) {
    if (item.value.gt(0)) { outstanding = outstanding.plus(item.remaining); const b = ageBucket(item.dueDate,asOf); ageing[b] = ageing[b].plus(item.remaining); }
    else advances = advances.plus(item.remaining);
  }
  return { balance: total(items.map(i=>i.value)).toFixed(), outstanding: outstanding.toFixed(), unallocated: advances.toFixed(), overdue: total(['1-30','31-60','61-90','90+'].map(b=>ageing[b])).toFixed(), ageing: Object.fromEntries(Object.entries(ageing).map(([k,v])=>[k,v.toFixed()])) };
}
@Injectable()
export class PartySubledgersService {
  constructor(private readonly prisma: PrismaService, private readonly businesses: BusinessesService) {}

  async snapshot(tx: Prisma.TransactionClient, businessId: string, kind: PartyKind, asOf: Date) {
    const end = nextDay(asOf);
    const [parties, accounts] = await Promise.all([partyRows(tx,businessId,kind),tx.account.findMany({where:{businessId},select:{id:true,code:true,name:true,type:true,parentAccountId:true}})]);
    const ids = controlAccountIds(accounts,kind);
    const [lines,splits,settlements,invoices,expenses,refs,glAggregate,foreignLinks] = await Promise.all([
      tx.journalLine.findMany({where:{accountId:{in:ids},journalEntry:{...balanceJournalFilter,businessId,entryDate:{lt:end}}},include:{account:{select:{code:true,name:true}},journalEntry:{include:{accountingPeriod:{select:{status:true}}}}},orderBy:[{journalEntry:{entryDate:'asc'}},{id:'asc'}]}),
      tx.partyOpeningSplit.findMany({where:{businessId,partyKind:kind}}),
      tx.partySettlement.findMany({where:{businessId,partyKind:kind,effectiveDate:{lt:end}},orderBy:[{effectiveDate:'asc'},{id:'asc'}]}),
      kind==='customer'?tx.invoice.findMany({where:{businessId},select:{id:true,customerId:true,dueDate:true,status:true}}):Promise.resolve([]),
      kind==='vendor'?tx.expense.findMany({where:{businessId,kind:{in:['purchase','expense']},dueDate:{not:null}},select:{id:true,vendorId:true,dueDate:true,kind:true}}):Promise.resolve([]),
      tx.businessReference.findMany({where:{businessId,entityType:{in:['journal','invoice','receipt','payment','purchase','expense','credit_note','debit_note']}},select:{entityType:true,entityId:true,referenceNo:true}}),
      tx.journalLine.aggregate({where:{accountId:{in:ids},journalEntry:{...balanceJournalFilter,businessId,entryDate:{lt:end}}},_sum:{debit:true,credit:true}}),
      tx.journalLine.count({where:{accountId:{in:ids},journalEntry:{...balanceJournalFilter,businessId:{not:businessId},entryDate:{lt:end}}}}),
    ]);
    const partiesMap = new Map(parties.map(p=>[p.id,p]));
    const invoiceMap = new Map(invoices.map(i=>[i.id,i]));
    const expenseMap = new Map(expenses.map(i=>[i.id,i]));
    const refMap = new Map(refs.map(r=>[`${r.entityType}:${r.entityId}`,r.referenceNo]));
    const lineMap = new Map(lines.map(l=>[l.id,l]));
    const splitsByLine = new Map<string,typeof splits>();
    for (const s of splits) { const list=splitsByLine.get(s.lineId)||[]; list.push(s); splitsByLine.set(s.lineId,list); }
    const byParty = new Map<string,Item[]>();
    const itemMap = new Map<string,Item>();
    const key=(partyId:string,lineId:string)=>`${partyId}:${lineId}`;
    const unassigned: {lineId:string;date:string;reference:string|null;accountCode:string;accountName:string;sourceType:string;narration:string;value:string;canAssign:boolean}[]=[];
    let lineTotal=zero(), unassignedNet=zero(), unassignedDebit=zero(), unassignedCredit=zero();
    const issues: string[]=[];
    if(foreignLinks)issues.push('A local control account is linked to a foreign-company journal. Foreign journal data is excluded; review the integrity exception.');
    for (const line of lines) {
      const j=line.journalEntry, value=natural(kind,line.debit,line.credit), date=j.entryDate.toISOString().slice(0,10);
      lineTotal=lineTotal.plus(value);
      const je=refMap.get(`journal:${j.id}`)||null;
      const entity= j.sourceType==='customer_payment'?'receipt':j.sourceType==='supplier_payment'?'payment':j.sourceType==='invoice'?'invoice':j.sourceType==='purchase'?'purchase':j.sourceType==='expense'?'expense':null;
      const reference=(['credit_note','debit_note'].includes(j.sourceType)?refMap.get(j.sourceType+':'+j.id):null)||(entity&&j.sourceId?refMap.get(`${entity}:${j.sourceId}`):null)||je;
      const opening=j.sourceType==='opening_balance'&&!j.isSystemGenerated;
      const editable=opening&&!j.lockedAt&&!!j.accountingPeriodId&&['OPEN','REOPENED'].includes(j.accountingPeriod?.status||'');
      const add=(partyId:string,v:Prisma.Decimal,split?:typeof splits[number])=>{
        const party=partiesMap.get(partyId)!;
        let dueDate:string|null=null,dueBasis='Not recorded';
        if(v.gt(0)) {
          const invoice=j.sourceType==='invoice'&&j.sourceId?invoiceMap.get(j.sourceId):undefined;
          const supplierBill=j.sourceId&&['purchase','expense'].includes(j.sourceType)?expenseMap.get(j.sourceId):undefined;
          if(split?.dueDate) { dueDate=split.dueDate.toISOString().slice(0,10); dueBasis='Opening balance due date'; }
          else if(invoice?.dueDate&&invoice.customerId===partyId) {dueDate=invoice.dueDate.toISOString().slice(0,10);dueBasis='Invoice due date';}
          else if(supplierBill?.dueDate&&supplierBill.kind===j.sourceType&&supplierBill.vendorId===partyId) {dueDate=supplierBill.dueDate.toISOString().slice(0,10);dueBasis='Supplier bill due date';}
          else if(!opening&&party.paymentTermsDays!==null) {dueDate=new Date(dateOnly(date).getTime()+party.paymentTermsDays*dayMs).toISOString().slice(0,10);dueBasis='Estimated from current party terms';}
        }
        const item:Item={lineId:line.id,partyId,date,journalReference:je,reference,narration:j.narration,accountCode:line.account.code,accountName:line.account.name,sourceType:j.sourceType,value:v,remaining:v.abs(),dueDate,dueBasis,openingSplit:!!split,canRemoveOpening:!!split&&editable};
        const list=byParty.get(partyId)||[];list.push(item);byParty.set(partyId,list);itemMap.set(key(partyId,line.id),item);
      };
      let residual=value;
      if(line.partyType===kind&&line.partyId&&partiesMap.has(line.partyId)) { if(!value.isZero())add(line.partyId,value);residual=zero(); }
      const lineSplits=splitsByLine.get(line.id)||[];
      if(lineSplits.length) {
        const sum=total(lineSplits.map(s=>s.amount));
        if(!opening||line.partyId||line.partyType||sum.gt(value.abs())||lineSplits.some(s=>!partiesMap.has(s.partyId)||!s.amount.gt(0))) {issues.push(`Invalid opening breakdown on ${je||'an opening journal'}.`);}
        else for(const s of lineSplits){const signed=new D(s.amount.toFixed()).times(value.gt(0)?1:-1);add(s.partyId,signed,s);residual=residual.minus(signed);}
      }
      if(!residual.isZero()) {
        unassignedNet=unassignedNet.plus(residual);
        const debit=kind==='customer'?residual:residual.negated();
        if(debit.gt(0))unassignedDebit=unassignedDebit.plus(debit);else unassignedCredit=unassignedCredit.plus(debit.abs());
        unassigned.push({lineId:line.id,date,reference,accountCode:line.account.code,accountName:line.account.name,sourceType:j.sourceType,narration:j.narration,value:residual.toFixed(),canAssign:editable&&!line.partyId&&!line.partyType});
      }
    }
    // A split/settlement in another business cannot be attached to local lines through this API.
    // Missing or non-posted source records are explicit integrity exceptions, not invented balances.
    const history=[] as {id:string;partyId:string;openLineId:string;creditLineId:string;openReference:string|null;creditReference:string|null;amount:string;effectiveDate:string;reversedDate:string|null;reversalReason:string|null;active:boolean}[];
    for (const s of settlements) {
      const open=itemMap.get(key(s.partyId,s.openLineId)), credit=itemMap.get(key(s.partyId,s.creditLineId));
      const active=!s.reversedDate||s.reversedDate>=end;
      if(open)open.canRemoveOpening=false;if(credit)credit.canRemoveOpening=false;
      history.push({id:s.id,partyId:s.partyId,openLineId:s.openLineId,creditLineId:s.creditLineId,openReference:open?.reference||null,creditReference:credit?.reference||null,amount:s.amount.toFixed(),effectiveDate:s.effectiveDate.toISOString().slice(0,10),reversedDate:s.reversedDate&&s.reversedDate<end?s.reversedDate.toISOString().slice(0,10):null,reversalReason:s.reversedDate&&s.reversedDate<end?s.reversalReason:null,active});
      if(!active)continue;
      if(!open||!credit||!open.value.gt(0)||!credit.value.lt(0)||!s.amount.gt(0)||open.remaining.lt(s.amount)||credit.remaining.lt(s.amount)||open.date>s.effectiveDate.toISOString().slice(0,10)||credit.date>s.effectiveDate.toISOString().slice(0,10)) {issues.push('A settlement has invalid or overallocated source items. Review before changing allocations.');continue;}
      open.remaining=open.remaining.minus(s.amount);credit.remaining=credit.remaining.minus(s.amount);
    }
    const rows=parties.map(p=>({id:p.id,name:p.name,code:p.code,isActive:p.isActive,legacyOpeningBalance:p.openingBalance.toFixed(),...partyTotals(byParty.get(p.id)||[],asOf)}));
    const partyNet=total(rows.map(r=>new D(r.balance)));
    const gl=natural(kind,glAggregate._sum.debit||zero(),glAggregate._sum.credit||zero());
    if(!gl.eq(lineTotal)||!gl.eq(partyNet.plus(unassignedNet)))issues.push('Posted control-account totals do not reconcile with the classified lines.');
    const totals={outstanding:total(rows.map(r=>new D(r.outstanding))).toFixed(),unallocated:total(rows.map(r=>new D(r.unallocated))).toFixed(),overdue:total(rows.map(r=>new D(r.overdue))).toFixed(),ageing:Object.fromEntries(buckets.map(b=>[b,total(rows.map(r=>new D(r.ageing[b]))).toFixed()]))};
    const reconciliation={glBalance:gl.toFixed(),partyBalance:partyNet.toFixed(),unassignedBalance:unassignedNet.toFixed(),unassignedDebit:unassignedDebit.toFixed(),unassignedCredit:unassignedCredit.toFixed(),difference:gl.minus(partyNet).toFixed(),unexplainedDifference:gl.minus(partyNet).minus(unassignedNet).toFixed(),unassignedCount:unassigned.length,controlAccounts:accounts.filter(a=>ids.includes(a.id)).map(a=>({code:a.code,name:a.name})),issues:[...new Set(issues)]};
    return {rows,partiesMap,byParty,itemMap,key,unassigned,reconciliation,totals,history,lineMap};
  }

  async read(userId:string,businessId:string,rawKind:string,partyId?:string,rawAsOf?:string) {
    const kind=partyKind(rawKind), access=await this.businesses.getUserAccessForBusiness(userId,businessId);
    const asOf=dateOnly(rawAsOf||pakistanToday());
    if(asOf>dateOnly(pakistanToday()))throw new BadRequestException('The statement date cannot be in the future.');
    return this.prisma.$transaction(async tx=>{
      const s=await this.snapshot(tx,businessId,kind,asOf);
      const manage = canManage(access);
      const limits = (access.firmMembership || access.clientMembership)?.extraAccess || [];
      const canAllocate = (manage || mayMatch(access.clientMembership)) && !limits.includes('LIMIT_ALLOCATE');
      const canReverse = manage && !limits.includes('LIMIT_REVERSE');
      const base={businessId,kind,asOf:asOf.toISOString().slice(0,10),canManage:manage,canAllocate,canReverse,canManageOpening:canManageOpening(access),currency:access.business.baseCurrency,reconciliation:s.reconciliation,totals:s.totals};
      if(!partyId) return {...base,parties:s.rows,unassigned:s.unassigned};
      const party=s.rows.find(p=>p.id===partyId);if(!party)throw new NotFoundException('Party not found in this company.');
      let running=zero();
      const items=(s.byParty.get(partyId)||[]).map(i=>{running=running.plus(i.value);const debit=kind==='customer'?i.value:i.value.negated();return {...i,matchSide:matchSide(kind,i.sourceType),value:i.value.toFixed(),remaining:i.remaining.toFixed(),debit:debit.gt(0)?debit.toFixed():'0',credit:debit.lt(0)?debit.abs().toFixed():'0',runningBalance:running.toFixed()};});
      return {...base,party,items,allocations:s.history.filter(h=>h.partyId===partyId),openingCandidates:s.unassigned.filter(r=>r.canAssign)};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,maxWait:5000,timeout:20000});
  }

  async change(userId:string,businessId:string,rawKind:string,partyId:string,body:unknown) {
    const kind=partyKind(rawKind),access=await this.businesses.getUserAccessForBusiness(userId,businessId);
    if(!body||typeof body!=='object'||Array.isArray(body))throw new BadRequestException('Invalid subledger request.');
    const b=body as Record<string,unknown>, action=b.action;
    if(action!=='allocate'&&action!=='reverse'&&action!=='assignOpening'&&action!=='removeOpening')throw new BadRequestException('Invalid subledger action.');
    if (!canManage(access) && !(action === 'allocate' && mayMatch(access.clientMembership))) {
      throw new ForbiddenException('Authorized accounting access is required.');
    }
    const allowedKeys=action==='allocate'?['openLineId','creditLineId','amount']:action==='reverse'?['allocationId','reason']:action==='assignOpening'?['lineId','amount','dueDate']:['lineId','reason'];
    if(Object.keys(b).some(k=>!['action','operationId',...allowedKeys].includes(k)))throw new BadRequestException('Unsupported subledger field.');
    const operationId=textId(b.operationId); if(operationId.length<16)throw new BadRequestException('Invalid operation ID.');
    const dto={...b,operationId,partyId,kind};
    const today=dateOnly(pakistanToday()), opening=action==='assignOpening'||action==='removeOpening';
    const lineId=opening?textId(b.lineId):null;
    if(opening&&!canManageOpening(access))throw new ForbiddenException('Only authorized firm users can assign or remove opening balance breakdowns.');
    return executePosting(this.prisma,businessId,userId,'party_subledger',dto,async()=>{
      if(!opening)return openPeriod(this.prisma,businessId,today);
      const line=await this.prisma.journalLine.findFirst({where:{id:lineId!,account:{businessId},journalEntry:{businessId,sourceType:'opening_balance',isSystemGenerated:false,status:'POSTED',lockedAt:null,entryDate:{lt:nextDay(today)}}},include:{journalEntry:{include:{accountingPeriod:true}}}});
      if(!line||!line.journalEntry.accountingPeriod||!['OPEN','REOPENED'].includes(line.journalEntry.accountingPeriod.status))throw new BadRequestException('Select an opening journal belonging to an open or reopened period.');
      const period=await openPeriod(this.prisma,businessId,line.journalEntry.entryDate);
      if(period.id!==line.journalEntry.accountingPeriodId)throw new ConflictException('Opening journal period changed. Review the accounting calendar.');
      return period;
    },async(tx,period)=>{
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${businessId}), hashtext('party-subledger'))`;
      const business=await tx.business.findFirst({where:{id:businessId,status:'active'},select:{organizationId:true}});
      if(!business)throw new ForbiddenException('Business is not accessible.');
      const firm=access.firmMembership&&await tx.organizationMember.findFirst({where:{userId,organizationId:business.organizationId,status:'active',role:{in:[...firmRoles]}}});
      const client = await tx.businessMember.findFirst({
        where: { userId, businessId, status: 'active' },
        select: { role: true, extraAccess: true },
      });
      const limited = !firm && !(client && clientRoles.includes(client.role));
      const limits = (firm || client)?.extraAccess || [];
      if ((opening && !firm) || (limited && !(action === 'allocate' && mayMatch(client))) ||
          limits.includes('LIMIT_SUBLEDGER') ||
          limits.includes(action === 'allocate' ? 'LIMIT_ALLOCATE' : action === 'reverse' ? 'LIMIT_REVERSE' : 'LIMIT_OPEN')) {
        throw new ForbiddenException('Accounting access is required.');
      }
      const current=await openPeriod(tx,businessId,opening?period.startDate:today);
      if(current.id!==period.id)throw new ConflictException('Accounting period changed. Refresh and review.');
      const s=await this.snapshot(tx,businessId,kind,today);
      if(!s.partiesMap.has(partyId))throw new NotFoundException('Party not found in this company.');
      if(s.reconciliation.issues.length)throw new ConflictException('Subledger integrity exceptions must be reviewed first.');
      let entityId:string, audit:Prisma.InputJsonObject;
      const partyWhere={businessId,partyKind:kind,partyId};
      if(action==='allocate') {
        const openLineId=textId(b.openLineId),creditLineId=textId(b.creditLineId),v=amount(b.amount);
        const open=s.itemMap.get(s.key(partyId,openLineId)),credit=s.itemMap.get(s.key(partyId,creditLineId));
        if(!open||!credit||openLineId===creditLineId||!open.value.gt(0)||!credit.value.lt(0))throw new BadRequestException('Select an outstanding item and offsetting credit for the same party.');
        if (limited && (matchSide(kind,open.sourceType) !== 'invoice' || matchSide(kind,credit.sourceType) !== 'payment')) {
          throw new ForbiddenException('Choose an invoice and a payment or receipt for this party.');
        }
        // Do not allocate against future-dated or historical over-allocated items.
        if(open.remaining.lt(v)||credit.remaining.lt(v))throw new ConflictException('Amount exceeds the outstanding item or available credit. Refresh balances.');
        const row=await tx.partySettlement.create({data:{...partyWhere,openLineId,creditLineId,amount:v,effectiveDate:today,createdById:userId}});
        entityId=row.id;audit={openLineId,creditLineId,amount:v.toFixed(),effectiveDate:pakistanToday()};
      } else if(action==='reverse') {
        const id=textId(b.allocationId),reason=typeof b.reason==='string'?b.reason.trim():'';
        if(!reason||reason.length>500)throw new BadRequestException('Enter a reversal reason (maximum 500 characters).');
        const prior=await tx.partySettlement.findFirst({where:{...partyWhere,id}});
        if(!prior||prior.reversedDate||prior.effectiveDate>today)throw new ConflictException('This allocation cannot be reversed. Refresh the statement.');
        await tx.partySettlement.update({where:{id},data:{reversedDate:today,reversedById:userId,reversalReason:reason}});
        entityId=id;audit={reason,amount:prior.amount.toFixed(),effectiveDate:pakistanToday()};
      } else {
        const source=s.lineMap.get(lineId!);
        if(!source||source.journalEntry.accountingPeriodId!==period.id||source.journalEntry.entryDate<period.startDate||source.journalEntry.entryDate>period.endDate||source.journalEntry.lockedAt||source.journalEntry.sourceType!=='opening_balance'||source.journalEntry.isSystemGenerated||source.partyId||source.partyType)throw new ConflictException('Opening journal changed. Refresh and review.');
        const prior=await tx.partyOpeningSplit.findFirst({where:{...partyWhere,lineId:lineId!}});
        if(action==='assignOpening') {
          const v=amount(b.amount),candidate=s.unassigned.find(r=>r.lineId===lineId&&r.canAssign);
          if(prior||!candidate||new D(candidate.value).abs().lt(v))throw new ConflictException('Opening assignment already exists or exceeds the remaining opening balance.');
          const dueDate=b.dueDate==null||b.dueDate===''?null:dateOnly(b.dueDate);
          if(dueDate&&new D(candidate.value).lt(0))throw new BadRequestException('An advance does not have a due date.');
          const row=await tx.partyOpeningSplit.create({data:{...partyWhere,lineId:lineId!,amount:v,dueDate,createdById:userId}});
          entityId=row.id;audit={lineId:lineId!,amount:v.toFixed(),dueDate:dueDate?.toISOString()||null};
        } else {
          const reason=typeof b.reason==='string'?b.reason.trim():'';
          if(!prior||!reason||reason.length>500)throw new BadRequestException('Select a valid opening assignment and enter a reason.');
          if(await tx.partySettlement.count({where:{...partyWhere,OR:[{openLineId:lineId!},{creditLineId:lineId!}]}}))throw new ConflictException('Opening assignment has settlement history; retain it for audit.');
          await tx.partyOpeningSplit.delete({where:{id:prior.id}});
          entityId=prior.id;audit={lineId:lineId!,amount:prior.amount.toFixed(),reason};
        }
      }
      await tx.auditLog.create({data:{businessId,organizationId:business.organizationId,userId,action:`PARTY_SUBLEDGER_${action.toUpperCase()}`,entityType:opening?'PartyOpeningSplit':'PartySettlement',entityId,afterJson:{...audit,partyKind:kind,partyId}}});
      return {businessId,kind,partyId,action,success:true};
    });
  }
}
