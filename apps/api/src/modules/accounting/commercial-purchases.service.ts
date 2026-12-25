import {assignedGrant} from '../../common/auth/action-access';
import { commercialContact, readCommercialContact } from '../../common/commercial-contact';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BusinessesService } from '../businesses/businesses.service';
import { PeriodsService } from '../periods/periods.service';
import { ReferenceNumbersService } from '../reference-numbers/reference-numbers.service';
import { executePosting, newPostingReference } from '../../common/accounting-posting.util';
import { lockDimensions, validateJournalDimensions } from '../../common/accounting-dimensions.util';
import { lockPartyMaster } from '../../common/party-master.util';
import { accountChain, purchaseOptions, commercialReferenceKey, purchaseCostAccount, purchasePaymentAccount } from '../../common/commercial-purchase.util';
import { invoiceAmounts } from '../invoices/invoice-amounts.util';
import { CommercialPurchaseDto } from './dto/commercial-purchase.dto';

function dateOnly(value: string) {
  const date = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) throw new BadRequestException('Use a valid date in YYYY-MM-DD format.');
  return date;
}
const firmRoles = ['OWNER','ADMIN','ACCOUNTANT','FIRM_OWNER','FIRM_PARTNER','FIRM_MANAGER','FIRM_ACCOUNTANT','SUPER_ADMIN'];
function permissions(access: Pick<Awaited<ReturnType<BusinessesService['getVoucherAccess']>>, 'firmMembership' | 'clientMembership'>,kind?:string) {
  const firm = !!access.firmMembership && firmRoles.includes(access.firmMembership.role);
  const codes=kind?[kind==='purchase'?'BUY':'EXPENSE']:['BUY','EXPENSE'];
  return { firm, canPost: firm || codes.some(k=>assignedGrant(access.clientMembership,k)) || !!access.clientMembership && ['CLIENT_OWNER','CLIENT_MANAGER'].includes(access.clientMembership.role) };
}

@Injectable()
export class CommercialPurchasesService {
  constructor(private readonly prisma: PrismaService, private readonly businesses: BusinessesService,
    private readonly periods: PeriodsService, private readonly references: ReferenceNumbersService) {}

  async postingPermission(userId: string, businessId: string) {
    const access = await this.businesses.getVoucherAccess(userId, businessId);
    return {businessId, canPost: permissions(access).canPost};
  }

  async options(userId: string, businessId: string) {
    const access = await this.businesses.getVoucherAccess(userId, businessId);
    const { firm, canPost } = permissions(access);
    const meta = {businessId, currency: access.business.baseCurrency, canPost, firm,
      taxRegistered: access.business.isSalesTaxRegistered};
    if (!canPost) return {...meta, accounts: [], vendors: [], costCentres: [], documents: []};
    const [accounts, vendors, costCentres, documents] = await Promise.all([
      this.prisma.account.findMany({where: {businessId}, orderBy: {code: 'asc'},
        select: {id:true, code:true, name:true, type:true, parentAccountId:true, isActive:true, requiresReview:true}}),
      this.prisma.vendor.findMany({where:{businessId,isActive:true}, orderBy:{name:'asc'},
        select:{id:true,name:true,code:true,defaultAccountId:true,paymentTermsDays:true}}),
      this.prisma.costCentre.findMany({where:{businessId,isActive:true},orderBy:{code:'asc'},
        select:{id:true,code:true,name:true}}),
      this.prisma.document.findMany({where:{businessId,linkedEntityId:null,
        OR:[{fileType:null},{fileType:{not:'application/x-hisabdost-manual-resolution'}}]},
        orderBy:{createdAt:'desc'},take:100,select:{id:true,originalFilename:true,createdAt:true}}),
    ]);
    return {...meta, vendors, costCentres, documents, accounts: purchaseOptions(accounts, firm)};
  }

  async create(userId: string, businessId: string, dto: CommercialPurchaseDto,
    onPosted?: (tx: Prisma.TransactionClient, id: string, reference: string, journal: string) => Promise<void>) {
    const access = await this.businesses.getUserAccessForBusiness(userId,businessId);
    const { firm, canPost } = permissions(access,dto.kind);
    if (!canPost) throw new ForbiddenException('Authorized accounting access is required to post purchase and expense vouchers.');
    if (!dto.operationId || !['purchase','expense'].includes(dto.kind) || !['payable','paid'].includes(dto.paymentMode) || !['recoverable','nonrecoverable'].includes(dto.taxTreatment)) throw new BadRequestException('Invalid voucher kind, payment mode, tax treatment or posting operation.');
    const date = dateOnly(dto.date);
    const dueDate = dto.dueDate ? dateOnly(dto.dueDate) : undefined;
    if (dueDate && (dto.paymentMode!=='payable' || dueDate < date)) throw new BadRequestException('A due date is allowed on credit vouchers only and cannot precede the voucher date.');
    const reference = dto.supplierReference?.trim() || null;
    if ((dto.kind==='purchase' || dto.paymentMode==='payable' || reference) && !dto.vendorId) throw new BadRequestException('Select an active vendor.');
    if (dto.kind==='purchase' && !reference) throw new BadRequestException('Enter the supplier invoice number to prevent duplicate bills.');
    const key = reference ? commercialReferenceKey(reference) : null;
    if ((reference?.length || 0)>200 || (key?.length || 0)>400 || (dto.notes?.length || 0)>1000) throw new BadRequestException('Supplier reference or notes are too long.');
    const {rows,subtotal,discount,tax,total}=invoiceAmounts(dto.items);
    if (tax.gt(0) && !firm) throw new ForbiddenException('A firm accountant must review and post supplier tax.');
    if (tax.gt(0) && dto.taxTreatment==='recoverable' && !access.business.isSalesTaxRegistered) throw new BadRequestException('Recoverable tax requires a sales-tax-registered company.');
    const recoverable = tax.gt(0) && dto.taxTreatment==='recoverable';
    return executePosting(this.prisma,businessId,userId,'commercial_'+dto.kind,dto,
      ()=>this.periods.ensurePostingAllowed(userId,businessId,date),async(tx,period)=>{
        await lockDimensions(tx,businessId);
        await validateJournalDimensions(tx,businessId,dto.items);
        await lockPartyMaster(tx,businessId,'vendor');
        const vendor = dto.vendorId ? await tx.vendor.findFirst({where:{businessId,id:dto.vendorId,isActive:true}}) : null;
        if (dto.vendorId && !vendor) throw new BadRequestException('Select an active vendor in this company.');
        // The vendor advisory lock serializes duplicate checks across different users/operation IDs.
        if (key && vendor && await tx.expense.findFirst({where:{businessId,vendorId:vendor.id,supplierReferenceKey:key}})) throw new ConflictException('This supplier invoice number is already recorded for this vendor.');
        const accounts=await tx.account.findMany({where:{businessId}});
        const payment=purchasePaymentAccount(accounts,dto.paymentAccountId,dto.paymentMode,firm);
        const taxHead= recoverable ? accounts.find(a=>a.code==='1700') : undefined;
        if (recoverable && (!taxHead || taxHead.type!=='ASSET')) throw new BadRequestException('An active Input Sales Tax account (1700) is required.');
        if (taxHead) {
          const chain=accountChain(accounts,taxHead.id,firm);
          if (chain.some(a=>['1000','1010','1020','1100','1200','1300','1400','1500','1600'].includes(a.code))) throw new BadRequestException('Input Sales Tax must be a separate tax asset account.');
        }
        const centres=await tx.costCentre.findMany({where:{businessId,id:{in:[...new Set(dto.items.flatMap(i=>i.costCentreId?[i.costCentreId]:[]))]}}});
        const centresMap=new Map(centres.map(c=>[c.id,c]));
        const lines:Prisma.JournalLineUncheckedCreateWithoutJournalEntryInput[]=[];
        const snapshots=rows.map(row=>{
          const a=purchaseCostAccount(accounts,row.item.accountId||'',dto.kind,firm);
          const c=row.item.costCentreId?centresMap.get(row.item.costCentreId):undefined;
          const description=row.item.description.trim();
          const cost=recoverable?row.net:row.net.plus(row.tax);
          if (cost.gt(0)) lines.push({accountId:a.id,debit:cost,credit:0,description,costCentreId:c?.id});
          if (taxHead && row.tax.gt(0)) lines.push({accountId:taxHead.id,debit:row.tax,credit:0,description:'Input tax — '+description,costCentreId:c?.id});
          return {description,accountId:a.id,accountName:a.code+' — '+a.name,costCentreId:c?.id||null,costCentreName:c?c.code+' — '+c.name:null,quantity:row.quantity.toString(),unitPrice:row.rate.toFixed(2),gross:row.gross.toFixed(2),discount:row.discount.toFixed(2),net:row.net.toFixed(2),tax:row.tax.toFixed(2),total:row.net.plus(row.tax).toFixed(2)};
        });
        // Attach party only to the AP control line; immediate paid vouchers do not create a payable.
        lines.push({accountId:payment.id,debit:0,credit:total,partyType:dto.paymentMode==='payable'?'vendor':null,partyId:dto.paymentMode==='payable'?vendor!.id:null});
        if (dto.documentId) {
          const docs=await tx.$queryRaw<Array<{linkedEntityId:string|null;fileType:string|null}>>`SELECT "linkedEntityId", "fileType" FROM "Document" WHERE "id"=${dto.documentId} AND "businessId"=${businessId} FOR UPDATE`;
          if (docs.length!==1 || docs[0].fileType==='application/x-hisabdost-manual-resolution' || docs[0].linkedEntityId || await tx.expense.findFirst({where:{businessId,documentId:dto.documentId}})) throw new BadRequestException('Select an unused supporting document in this company.');
        }
        const details={version:1,contactAtPosting:commercialContact(access.business,vendor),subtotal:subtotal.toFixed(2),discount:discount.toFixed(2),tax:tax.toFixed(2),total:total.toFixed(2),taxTreatment:dto.taxTreatment,paymentMode:dto.paymentMode,paymentAccount:payment.code+' — '+payment.name,currency:access.business.baseCurrency,lines:snapshots,notes:dto.notes?.trim()||null};
        const expense=await tx.expense.create({data:{businessId,vendorId:vendor?.id,kind:dto.kind,expenseDate:date,dueDate,supplierReference:reference,supplierReferenceKey:key,
          categoryAccountId:snapshots.find(r=>Number(r.total)>0)!.accountId,paymentAccountId:payment.id,amount:total,taxAmount:tax,description:dto.notes?.trim()||snapshots[0].description,documentId:dto.documentId||null,commercialDetails:details}});
        const voucherReference=await newPostingReference(tx,this.references,businessId,dto.kind,expense.id,date);
        const entry=await tx.journalEntry.create({data:{businessId,accountingPeriodId:period.id,entryDate:date,sourceType:dto.kind,sourceId:expense.id,narration:voucherReference+(reference?' / '+reference:''),createdById:userId,lines:{create:lines}}});
        const journalReference=await newPostingReference(tx,this.references,businessId,'journal',entry.id,date);
        if (dto.documentId) await tx.document.update({where:{id:dto.documentId},data:{linkedEntityId:expense.id,linkedEntityType:dto.kind}});
        await tx.auditLog.create({data:{businessId,organizationId:access.business.organizationId,userId,action:'COMMERCIAL_'+dto.kind.toUpperCase()+'_POSTED',entityType:'Expense',entityId:expense.id,afterJson:{voucherReference,journalReference,details,supplierReference:reference,vendorId:vendor?.id||null}}});
        if (onPosted) await onPosted(tx, expense.id, voucherReference, journalReference);
        return {id:expense.id,referenceNo:voucherReference,journalReference,kind:dto.kind,total:total.toFixed(2)};
      });
  }

  async recent(userId:string,businessId:string,kind:string) {
    await this.businesses.getAccessibleBusiness(userId,businessId);
    if (!['purchase','expense'].includes(kind)) throw new NotFoundException('Voucher register not found.');
    const rows=await this.prisma.expense.findMany({where:{businessId,kind},orderBy:[{expenseDate:'desc'},{createdAt:'desc'},{id:'desc'}],take:20,select:{id:true,expenseDate:true,vendorId:true,amount:true}});
    const vendors=await this.prisma.vendor.findMany({where:{businessId,id:{in:rows.flatMap(r=>r.vendorId?[r.vendorId]:[])}},select:{id:true,name:true}});
    const vendorNames=new Map(vendors.map(v=>[v.id,v.name]));
    const refs=await this.references.ensureMany(businessId,kind,rows.map(r=>({id:r.id,date:r.expenseDate})));
    return rows.map(r=>({referenceNo:refs[r.id],date:r.expenseDate.toISOString().slice(0,10),vendor:vendorNames.get(r.vendorId||'')||'Not specified',amount:r.amount.toFixed(2)}));
  }

  async detail(userId:string,businessId:string,kind:string,referenceNo:string) {
    const business=await this.businesses.getAccessibleBusiness(userId,businessId);
    if (!['purchase','expense'].includes(kind)) throw new NotFoundException('Voucher not found.');
    const ref=await this.prisma.businessReference.findFirst({where:{businessId,entityType:kind,referenceNo}});
    const row=ref?await this.prisma.expense.findFirst({where:{businessId,kind,id:ref.entityId}}):null;
    if (!row) throw new NotFoundException('Voucher not found in this company.');
    const contact=readCommercialContact(row.commercialDetails,row.vendorId);
    const vendor=contact ? contact.party : row.vendorId?await this.prisma.vendor.findFirst({where:{businessId,id:row.vendorId},select:{name:true,address:true,code:true}}):null;
    const entries=await this.prisma.journalEntry.findMany({where:{businessId,sourceType:kind,sourceId:row.id},select:{id:true,entryDate:true,status:true}});
    const refs=await this.references.ensureMany(businessId,'journal',entries.map(e=>({id:e.id,date:e.entryDate})));
    const account=await this.prisma.account.findFirst({where:{businessId,id:row.categoryAccountId},select:{name:true,code:true}});
    const payment=await this.prisma.account.findFirst({where:{businessId,id:row.paymentAccountId||''},select:{name:true,code:true}});
    const document=row.documentId?await this.prisma.document.findFirst({where:{businessId,id:row.documentId},select:{id:true,createdAt:true,originalFilename:true}}):null;
    const documentReference=document?(await this.references.ensureMany(businessId,'document',[{id:document.id,date:document.createdAt}]))[document.id]:null;
    return {referenceNo,kind,expenseDate:row.expenseDate,dueDate:row.dueDate,supplierReference:row.supplierReference,amount:row.amount,taxAmount:row.taxAmount,description:row.description,status:row.status,details:row.commercialDetails,vendor,
      contactSource:contact?'posting':'current',company:contact?.company ?? {name:business.legalName||business.name,currency:business.baseCurrency},legacyAccount:account,legacyPayment:payment,
      document:document?{referenceNo:documentReference,filename:document.originalFilename}:null,journals:entries.map(e=>({referenceNo:refs[e.id],status:e.status}))};
  }
}
