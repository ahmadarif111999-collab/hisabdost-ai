import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { validateTemplateRows } from './cost-centre-templates.util';
import type { ClientSetupDto } from './dto/create-business.dto';

export const extensions = [
  ['1210','Raw materials','ASSET'],['1220','Work in progress','ASSET'],['1230','Finished goods','ASSET'],
  ['1410','Prepaid expenses','ASSET'],['1690','Accumulated depreciation','ASSET'],
  ['2120','Accrued expenses','LIABILITY'],['2230','Provision for income tax','LIABILITY'],
  ['2240','Provincial sales tax payable','LIABILITY'],['2250','EOBI payable','LIABILITY'],
  ['2260','Social security payable','LIABILITY'],['5050','Inventory adjustment to cost of sales','EXPENSE'],
  ['6110','Depreciation expense','EXPENSE'],['6310','Finance cost','EXPENSE'],
] as const;
export function validateProfile(setup: ClientSetupDto) {
  const p=setup.profile;
  if(!p)return;
  if(p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email))throw new BadRequestException('Invalid company email.');
  if(p.phone && (!/^\+?[\d ()-]+$/.test(p.phone)||!/^\d{7,15}$/.test(p.phone.replace(/\D/g,''))))throw new BadRequestException('Invalid company phone.');
  if(p.tradeCurrency!=='PKR' && (!p.fxBasis.trim() || !p.fxDate || !Number.isFinite(Number(p.fxRate)) || Number(p.fxRate)<=0 || !/^\d{1,9}(\.\d{1,8})?$/.test(p.fxRate)))throw new BadRequestException('Enter a positive PKR rate, effective date and quotation policy.');
  if(p.fxDate && (!/^\d{4}-\d{2}-\d{2}$/.test(p.fxDate)||!Number.isFinite(Date.parse(p.fxDate))||new Date(p.fxDate).toISOString().slice(0,10)!==p.fxDate))throw new BadRequestException('Invalid quotation date.');
  if(setup.centres?.length && setup.costCentreSelection)throw new BadRequestException('Select a template or a custom hierarchy.');
}

export async function customCentres(tx:Prisma.TransactionClient,businessId:string,setup:ClientSetupDto){
  const ids=new Map<string,string>();
  for(const row of validateTemplateRows(setup.centres||[])){
    const centre=await tx.costCentre.create({data:{businessId,code:row.code,name:row.name,parentId:row.parentCode?ids.get(row.parentCode):null}});
    ids.set(row.code,centre.id);
  }
}
export async function attachOpenings(tx:Prisma.TransactionClient,businessId:string,userId:string,entryId:string,setup:ClientSetupDto){
  for(const code of ['1100','2000']){
    const parts=(setup.parties||[]).filter(x=>x.code===code);
    if(!parts.length)continue;
    const line=await tx.journalLine.findFirst({where:{journalEntryId:entryId,account:{businessId,code}}});
    const names=parts.map(p=>p.name.trim().replace(/\s+/g,' '));
    if(!line||names.some(n=>!n)||new Set(names.map(x=>x.toLowerCase())).size!==names.length||
      parts.reduce((s,p)=>s+Math.round(p.amount*100),0)!==Math.round((Number(line.debit)+Number(line.credit))*100))
      throw new BadRequestException('Check party names and split totals for '+code);
    for(const [i,p] of parts.entries()){
      const data={businessId,name:names[i],defaultAccountId:line.accountId,code:(code==='1100'?'C':'V')+'-OPEN-'+(i+1)};
      const party=code==='1100'?await tx.customer.create({data}):await tx.vendor.create({data});
      await tx.partyOpeningSplit.create({data:{businessId,partyId:party.id,lineId:line.id,partyKind:code==='1100'?'customer':'vendor',amount:p.amount,createdById:userId}});
    }
  }
}
