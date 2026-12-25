import {assignedGrant} from '../../common/auth/action-access';
import { commercialContact, readCommercialContact } from '../../common/commercial-contact';
import { findOrCreatePostingParty, lockPartyMaster } from '../../common/party-master.util';
import {
  BadRequestException,
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { executePosting, newPostingReference } from '../../common/accounting-posting.util';
import { BusinessesService } from '../businesses/businesses.service';
import { PeriodsService } from '../periods/periods.service';
import { ReferenceNumbersService } from '../reference-numbers/reference-numbers.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { invoiceAmounts } from './invoice-amounts.util';
import { lockDimensions, validateJournalDimensions } from '../../common/accounting-dimensions.util';

const firmRoles = ['OWNER','ADMIN','ACCOUNTANT','FIRM_OWNER','FIRM_PARTNER','FIRM_MANAGER','FIRM_ACCOUNTANT','SUPER_ADMIN'];
function dateValue(raw: string) {
  const date = new Date(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== raw) throw new BadRequestException('Use a valid invoice date in YYYY-MM-DD format.');
  return date;
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
    private readonly periods: PeriodsService,
    private readonly references: ReferenceNumbersService,
  ) {}

  async list(
    userId: string,
    businessId: string,
  ) {
    await this.businesses.getAccessibleBusiness(
      userId,
      businessId,
    );

    const invoices =
      await this.prisma.invoice.findMany({
        where: {
          businessId,
        },
        include: {
          customer: true,
          items: true,
        },
        orderBy: {
          createdAt: 'desc',
        },
      });

    const referenceMap =
      await this.references.ensureMany(
        businessId,
        'invoice',
        invoices.map((invoice) => ({
          id: invoice.id,
          date: invoice.invoiceDate,
        })),
      );

    return invoices.map((invoice) => {
      const readableNumber =
        referenceMap[invoice.id] ||
        invoice.invoiceNumber;

      return {
        ...invoice,
        legacyInvoiceNumber:
          invoice.invoiceNumber,
        invoiceNumber:
          readableNumber,
        displayNumber:
          readableNumber,
      };
    });
  }

  async detail(userId: string, businessId: string, referenceNo: string) {
    const business = await this.businesses.getAccessibleBusiness(userId,businessId);
    const reference = await this.prisma.businessReference.findFirst({where:{businessId,entityType:'invoice',referenceNo}});
    if (!reference) throw new NotFoundException('Invoice not found in this company.');
    const invoice = await this.prisma.invoice.findFirst({where:{businessId,id:reference.entityId},include:{customer:true,items:true}});
    if (!invoice) throw new NotFoundException('Invoice not found in this company.');
    const posted = await this.prisma.auditLog.findFirst({
      where: {businessId, entityType:'Invoice', entityId:invoice.id, action:'SALES_INVOICE_POSTED'},
      orderBy: { createdAt:'asc' }, select: {afterJson:true},
    });
    const contact = readCommercialContact(posted?.afterJson, invoice.customerId);
    const entries = await this.prisma.journalEntry.findMany({where:{businessId,sourceType:'invoice',sourceId:invoice.id},select:{id:true,entryDate:true,status:true}});
    const refs = await this.references.ensureMany(businessId,'journal',entries.map(e=>({id:e.id,date:e.entryDate})));
    return {...invoice, invoiceNumber:reference.referenceNo, displayNumber:reference.referenceNo,
      contactSource: contact ? 'posting' : 'current',
      customer: contact ? contact.party : invoice.customer?.businessId === businessId ? invoice.customer : null,
      company:contact?.company ?? {name:business.legalName||business.name,currency:business.baseCurrency},
      journals:entries.map(e=>({referenceNo:refs[e.id],status:e.status}))};
  }

  async create(userId: string, businessId: string, dto: CreateInvoiceDto,
    onPosted?: (tx: Prisma.TransactionClient, id: string, reference: string, journal: string) => Promise<void>) {
    const access = await this.businesses.getUserAccessForBusiness(userId,businessId);
    const firm = Boolean(access.firmMembership && firmRoles.includes(access.firmMembership.role));
    const client = Boolean(access.clientMembership && ['CLIENT_OWNER','CLIENT_MANAGER'].includes(access.clientMembership.role));
    const salesOnly=assignedGrant(access.clientMembership,'SALE');
    if(salesOnly&&(!dto.customerId||dto.customerName))throw new ForbiddenException('Select an existing customer.');
    if (!firm && !client&&!salesOnly) throw new ForbiddenException('Authorized accounting access is required to post invoices.');
    if (dto.customerId && dto.customerName) throw new BadRequestException('Select a customer or enter a legacy customer name, not both.');
    if (dto.customerId && !dto.operationId) throw new BadRequestException('Posting operation ID is required.');
    // Keep legacy name-based callers working, but never implicitly create a party for the new UI.
    const invoiceDate = dto.invoiceDate ? dateValue(dto.invoiceDate) : new Date();
    const dueDate = dto.dueDate ? dateValue(dto.dueDate) : undefined;
    if (dueDate && dueDate.toISOString().slice(0,10) < invoiceDate.toISOString().slice(0,10)) throw new BadRequestException('Due date cannot precede invoice date.');
    if (dto.notes && dto.notes.length>2000) throw new BadRequestException('Invoice notes exceed 2000 characters.');
    const {rows,subtotal,discount,tax,total} = invoiceAmounts(dto.items);
    if (tax.gt(0) && !firm) throw new ForbiddenException('A firm accountant must review and post sales tax.');
    if (tax.gt(0) && !access.business.isSalesTaxRegistered) throw new BadRequestException('Sales tax posting requires a sales-tax-registered company.');
    return executePosting(this.prisma,businessId,userId,'invoice',dto,
      ()=>this.periods.ensurePostingAllowed(userId,businessId,invoiceDate),
      async(tx,period)=>{
        await lockDimensions(tx,businessId);
        await validateJournalDimensions(tx,businessId,dto.items);
        await lockPartyMaster(tx,businessId,'customer');
        const legacy = dto.customerName ? await findOrCreatePostingParty(tx,businessId,userId,'customer',dto.customerName) : null;
        const customerId = dto.customerId || legacy?.id;
        const customer = customerId ? await tx.customer.findFirst({where:{businessId,id:customerId,isActive:true}}) : null;
        if (customerId && !customer) throw new BadRequestException('Select an active customer in this company.');
        const accounts = await tx.account.findMany({where:{businessId}});
        const byId = new Map(accounts.map(a=>[a.id,a]));
        const byCode = (code:string)=>accounts.find(a=>a.code===code);
        const ar = dto.receivableAccountId ? byId.get(dto.receivableAccountId) : customer?.defaultAccountId ? byId.get(customer.defaultAccountId) : byCode('1100');
        // All ancestors must remain active and within the receivables hierarchy.
        let cursor = ar;
        const seen = new Set<string>();
        let receivable = false;
        while (cursor && cursor.isActive && cursor.type==='ASSET' && !seen.has(cursor.id)) {
          if (cursor.requiresReview && !firm) break;
          if (cursor.code==='1100') {receivable=true;break;}
          seen.add(cursor.id);
          cursor=cursor.parentAccountId?byId.get(cursor.parentAccountId):undefined;
        }
        if (!ar || !receivable) throw new BadRequestException('Choose an active receivable control account in this company.');
        const lines: Prisma.JournalLineUncheckedCreateWithoutJournalEntryInput[] = [{accountId:ar.id,debit:total,credit:0,partyType:customer?'customer':undefined,partyId:customer?.id}];
        const taxAccount = tax.gt(0)?byCode('2200'):undefined;
        if (tax.gt(0) && (!taxAccount?.isActive || taxAccount.type!=='LIABILITY')) throw new BadRequestException('An active Sales Tax Payable account (2200) is required.');
        for(const row of rows){
          const account = row.item.accountId ? byId.get(row.item.accountId) : byCode('4000');
          if (!account?.isActive || account.type!=='INCOME') throw new BadRequestException('Choose active income accounts in this company.');
          if (account.requiresReview&&!firm) throw new ForbiddenException('A firm accountant must post accounts flagged for review.');
          if(row.net.gt(0)) lines.push({accountId:account.id,debit:0,credit:row.net,costCentreId:row.item.costCentreId||null,description:row.item.description.trim()});
          if(row.tax.gt(0)&&taxAccount) lines.push({accountId:taxAccount.id,debit:0,credit:row.tax,costCentreId:row.item.costCentreId||null,description:'Sales tax — '+row.item.description.trim()});
        }
        const invoiceNumber=await this.references.nextReferenceNo(businessId,'invoice',invoiceDate,tx);
        const invoice=await tx.invoice.create({data:{businessId,customerId:customer?.id,invoiceNumber,invoiceDate,dueDate,subtotal,discountAmount:discount,taxAmount:tax,totalAmount:total,notes:dto.notes,
          items:{create:rows.map(r=>({description:r.item.description.trim(),quantity:r.quantity,unitPrice:r.rate,taxAmount:r.tax,lineTotal:r.net}))}},include:{customer:true,items:true}});
        await newPostingReference(tx,this.references,businessId,'invoice',invoice.id,invoiceDate,invoiceNumber);
        const entry=await tx.journalEntry.create({data:{businessId,accountingPeriodId:period.id,entryDate:invoiceDate,sourceType:'invoice',sourceId:invoice.id,narration:`Invoice ${invoiceNumber}`,createdById:userId,lines:{create:lines}}});
        const journalReference=await newPostingReference(tx,this.references,businessId,'journal',entry.id,invoiceDate);
        await tx.auditLog.create({data:{businessId,organizationId:access.business.organizationId,userId,action:'SALES_INVOICE_POSTED',entityType:'Invoice',entityId:invoice.id,afterJson:{contactAtPosting:commercialContact(access.business,customer),invoiceNumber,journalReference,total:total.toString(),tax:tax.toString(),discount:discount.toString()}}});
        if (onPosted) await onPosted(tx, invoice.id, invoiceNumber, journalReference);
        return {...invoice,displayNumber:invoice.invoiceNumber,journalReference,accountingPeriod:{id:period.id,label:period.label,status:period.status}};
      });
  }
}
