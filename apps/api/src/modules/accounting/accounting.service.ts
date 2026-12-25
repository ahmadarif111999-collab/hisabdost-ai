import {bookDate} from '../../common/book-date';
import {assertCompanyReportView} from '../../common/auth/report-access';
import {assignedGrant} from '../../common/auth/action-access';
import { treasuryKind } from '../../common/treasury-account.util';
import { lockDimensions, validateAccountParent, validateJournalDimensions } from '../../common/accounting-dimensions.util';
import { findOrCreatePostingParty, lockPartyMaster } from '../../common/party-master.util';
import { balanceJournalFilter } from '../../common/accounting-balance.util';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Account, AccountType, Prisma } from '@prisma/client';
import { executePosting, journalAmounts, newPostingReference, positiveAmount } from '../../common/accounting-posting.util';
import { ReferenceNumbersService } from '../reference-numbers/reference-numbers.service';
import { endOfMonth, formatISO, startOfMonth } from 'date-fns';
import { BusinessesService } from '../businesses/businesses.service';
import { PeriodsService } from '../periods/periods.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateAccountDto,
  CreateExpenseDto,
  CreateJournalEntryDto,
  CreatePaymentDto,
  TreasuryVoucherDto,
  CreatePurchaseDto,
  CreateSaleDto,
  ExportReportDto,
  RequestReportExportDto,
} from './dto/accounting.dto';

@Injectable()
export class AccountingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
    private readonly periods: PeriodsService,
    private readonly references: ReferenceNumbersService,
  ) {}

  async accounts(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    return this.prisma.account.findMany({
      where: {
        businessId,
        isActive: true,
      },
      orderBy: {
        code: 'asc',
      },
    });
  }

  async createAccount(userId: string, businessId: string, dto: CreateAccountDto) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const isFirmUser = await this.businesses.isFirmUserForBusiness(userId, businessId);
    return this.prisma.$transaction(async tx => {
      await lockDimensions(tx, businessId);
      await validateAccountParent(tx, businessId, dto.type, dto.parentAccountId);
      // Child names may legitimately contain their parent's name. Exact duplicate names still require review.
      const similar = dto.parentAccountId
        ? await tx.account.findFirst({ where: { businessId, isActive: true, name: { equals: dto.name.trim(), mode: 'insensitive' } } })
        : await this.findSimilarAccount(businessId, dto.name, tx);
      if (!isFirmUser) {
        const request = await tx.accountHeadRequest.create({ data: {
          businessId, requestedById: userId, requestedName: dto.name, suggestedName: dto.name,
          suggestedCode: dto.code, suggestedType: dto.type, suggestedParentAccountId: dto.parentAccountId || null,
          suggestedCategory: this.suggestCategory(dto.name), reason: dto.description || 'Client requested this account head from the app/AI assistant.',
          duplicateAccountId: similar?.id, status: 'pending',
        } });
        await this.log(userId, businessId, 'ACCOUNT_HEAD_REQUEST_CREATED', 'AccountHeadRequest', request.id, request, tx);
        return { message: similar ? `Similar account exists (${similar.name}). Request sent to firm for review.` : 'Account head request sent to firm for approval.', requiresFirmApproval: true, request, similarAccount: similar };
      }
      if (similar) throw new BadRequestException(`Similar account already exists: ${similar.name}`);
      const code = dto.code || await this.nextAccountCode(businessId, dto.type, tx);
      const account = await tx.account.create({ data: {
        businessId, code, name: dto.name, type: dto.type, description: dto.description,
        parentAccountId: dto.parentAccountId || null, requiresReview: dto.requiresReview || this.isTaxSensitive(dto.name), isSystem: false,
      } });
      await this.log(userId, businessId, 'ACCOUNT_HEAD_CREATED', 'Account', account.id, account, tx);
      return { message: 'Account head created', account };
    });
  }

  async createSale(userId: string, businessId: string, dto: CreateSaleDto) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const permission = this.journalAccess(access);
    if (!permission.canPost) throw new ForbiddenException('Accounting access is required to post.');

    const entryDate = dto.date ? new Date(dto.date) : bookDate();
    positiveAmount(dto.amount);
    return executePosting(this.prisma, businessId, userId, 'sale', dto,
      () => this.periods.ensurePostingAllowed(userId, businessId, entryDate),
      async (tx, period) => {

        const accounts = await this.getAccountsMap(businessId, tx);
        const paymentMethod = dto.paymentMethod || 'cash';

        const debitAccount =
          paymentMethod === 'credit' ? accounts['1100'] : this.paymentAccount(accounts, paymentMethod);

        const salesAccount = dto.accountCode ? accounts[dto.accountCode] : accounts['4000'];

        if (!debitAccount || !salesAccount || debitAccount.type !== 'ASSET') {
          throw new BadRequestException('Default accounts missing');
        }

        if (!permission.canPostReviewAccounts && (debitAccount.requiresReview || salesAccount.requiresReview)) {
          throw new ForbiddenException('Only firm accountants can post review accounts.');
        }
        if (salesAccount.type !== 'INCOME') {
          throw new BadRequestException('Sale account must be an income account');
        }

        const customer = dto.customerName
          ? await findOrCreatePostingParty(tx, businessId, userId, 'customer', dto.customerName)
          : null;

        const entry = await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate,
            sourceType: 'sale',
            narration: dto.description || `Sale recorded via ${paymentMethod}`,
            createdById: userId,
            lines: {
              create: [
                {
                  accountId: debitAccount.id,
                  debit: dto.amount,
                  credit: 0,
                  partyType: customer ? 'customer' : undefined,
                  partyId: customer?.id,
                  description: dto.description,
                },
                {
                  accountId: salesAccount.id,
                  debit: 0,
                  credit: dto.amount,
                  description: dto.description,
                },
              ],
            },
          },
          include: {
            accountingPeriod: true,
            lines: {
              include: {
                account: true,
              },
            },
          },
        });

        const entryNo = await newPostingReference(tx, this.references, businessId, 'journal', entry.id, entryDate);
        return {
          message: `Sale recorded in ${period.label}`,
          entry: { ...entry, entryNo, displayNumber: entryNo, referenceNo: entryNo },
        };
      },
    );
  }

  async createPurchase(userId: string, businessId: string, dto: CreatePurchaseDto) {
    const access = await this.businesses.getUserAccessForBusiness(userId,businessId);
    const permission = this.journalAccess(access);
    if (!permission.canPost) throw new ForbiddenException('Authorized accounting access is required to post purchase and expense vouchers.');

    const entryDate = dto.date ? new Date(dto.date) : bookDate();
    positiveAmount(dto.amount);
    return executePosting(this.prisma, businessId, userId, 'purchase', dto,
      () => this.periods.ensurePostingAllowed(userId, businessId, entryDate),
      async (tx, period) => {

        await lockDimensions(tx,businessId);
        const accounts = await this.getAccountsMap(businessId, tx);
        const paymentMethod = dto.paymentMethod || 'cash';

        const creditAccount =
          paymentMethod === 'payable' ? accounts['2000'] : this.paymentAccount(accounts, paymentMethod);

        const purchaseAccount = dto.accountCode ? accounts[dto.accountCode] : accounts['5000'];

        if (!creditAccount || !purchaseAccount || creditAccount.type !== (paymentMethod === 'payable' ? 'LIABILITY' : 'ASSET')) {
          throw new BadRequestException('Default accounts missing');
        }

        if (purchaseAccount.type !== 'EXPENSE' && purchaseAccount.type !== 'ASSET') {
          throw new BadRequestException('Purchase account must be expense or asset');
        }

        if (!permission.canPostReviewAccounts && (purchaseAccount.requiresReview || creditAccount.requiresReview)) throw new ForbiddenException('A firm accountant must post accounts flagged for review.');

        const vendor = dto.vendorName ? await findOrCreatePostingParty(tx, businessId, userId, 'vendor', dto.vendorName) : null;

        if (dto.documentId) {
          const documents = await tx.$queryRaw<Array<{ linkedEntityId: string | null }>>`
            SELECT "linkedEntityId" FROM "Document"
            WHERE "id" = ${dto.documentId} AND "businessId" = ${businessId} FOR UPDATE
          `;
          if (documents.length !== 1) throw new BadRequestException('Supporting document does not belong to this client.');
          const previous = await tx.expense.findFirst({ where: { businessId, documentId: dto.documentId } });
          if (documents[0].linkedEntityId || previous) throw new BadRequestException('Supporting document already belongs to a posted transaction.');
        }
        const purchase = await tx.expense.create({
          data: {
            businessId,
            vendorId: vendor?.id,
            kind: 'purchase',
            expenseDate: entryDate,
            categoryAccountId: purchaseAccount.id,
            paymentAccountId: creditAccount.id,
            amount: dto.amount,
            description: dto.description || 'Purchase',
            documentId: dto.documentId,
          },
        });

        const entry = await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate,
            sourceType: 'purchase',
            sourceId: purchase.id,
            narration: dto.description || `Purchase recorded via ${paymentMethod}`,
            createdById: userId,
            lines: {
              create: [
                {
                  accountId: purchaseAccount.id,
                  debit: dto.amount,
                  credit: 0,
                  partyType: vendor ? 'vendor' : undefined,
                  partyId: vendor?.id,
                  description: dto.description,
                },
                {
                  accountId: creditAccount.id,
                  debit: 0,
                  credit: dto.amount,
                  partyType: vendor ? 'vendor' : undefined,
                  partyId: vendor?.id,
                  description: dto.description,
                },
              ],
            },
          },
          include: {
            accountingPeriod: true,
            lines: {
              include: {
                account: true,
              },
            },
          },
        });

        const entryNo = await newPostingReference(tx, this.references, businessId, 'journal', entry.id, entryDate);
        const sourceNo = await newPostingReference(tx, this.references, businessId, 'purchase', purchase.id, entryDate);
        if (dto.documentId) {
          await tx.document.update({ where: { id: dto.documentId }, data: { linkedEntityType: 'purchase', linkedEntityId: purchase.id } });
        }
        return {
          message: `Purchase recorded in ${period.label}`,
          purchase: { ...purchase, purchaseNo: sourceNo, referenceNo: sourceNo, displayNumber: sourceNo },
          entry: { ...entry, entryNo, displayNumber: entryNo, referenceNo: entryNo },
        };
      },
    );
  }

  async createExpense(userId: string, businessId: string, dto: CreateExpenseDto) {
    const access = await this.businesses.getUserAccessForBusiness(userId,businessId);
    const permission = this.journalAccess(access);
    if (!permission.canPost) throw new ForbiddenException('Authorized accounting access is required to post purchase and expense vouchers.');

    const entryDate = dto.date ? new Date(dto.date) : bookDate();
    positiveAmount(dto.amount);
    return executePosting(this.prisma, businessId, userId, 'expense', dto,
      () => this.periods.ensurePostingAllowed(userId, businessId, entryDate),
      async (tx, period) => {

        await lockDimensions(tx,businessId);
        const accounts = await this.getAccountsMap(businessId, tx);
        const paymentMethod = dto.paymentMethod || 'cash';

        const creditAccount =
          paymentMethod === 'payable' ? accounts['2000'] : this.paymentAccount(accounts, paymentMethod);

        const expenseAccount = dto.accountCode
          ? accounts[dto.accountCode]
          : this.findExpenseAccount(accounts, dto.category || dto.description || 'office');

        if (!creditAccount || !expenseAccount || creditAccount.type !== (paymentMethod === 'payable' ? 'LIABILITY' : 'ASSET')) {
          throw new BadRequestException('Default accounts missing');
        }

        if (expenseAccount.type !== 'EXPENSE') {
          throw new BadRequestException('Expense account must be an expense account');
        }

        if (!permission.canPostReviewAccounts && (expenseAccount.requiresReview || creditAccount.requiresReview)) throw new ForbiddenException('A firm accountant must post accounts flagged for review.');

        const vendor = dto.vendorName ? await findOrCreatePostingParty(tx, businessId, userId, 'vendor', dto.vendorName) : null;

        if (dto.documentId) {
          const documents = await tx.$queryRaw<Array<{ linkedEntityId: string | null }>>`
            SELECT "linkedEntityId" FROM "Document"
            WHERE "id" = ${dto.documentId} AND "businessId" = ${businessId} FOR UPDATE
          `;
          if (documents.length !== 1) throw new BadRequestException('Supporting document does not belong to this client.');
          const previous = await tx.expense.findFirst({ where: { businessId, documentId: dto.documentId } });
          if (documents[0].linkedEntityId || previous) throw new BadRequestException('Supporting document already belongs to a posted transaction.');
        }
        const expense = await tx.expense.create({
          data: {
            businessId,
            vendorId: vendor?.id,
            kind: 'expense',
            expenseDate: entryDate,
            categoryAccountId: expenseAccount.id,
            paymentAccountId: creditAccount.id,
            amount: dto.amount,
            description: dto.description || dto.category,
            documentId: dto.documentId,
          },
        });

        const entry = await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate,
            sourceType: 'expense',
            sourceId: expense.id,
            narration: dto.description || `${expenseAccount.name} recorded via ${paymentMethod}`,
            createdById: userId,
            lines: {
              create: [
                {
                  accountId: expenseAccount.id,
                  debit: dto.amount,
                  credit: 0,
                  partyType: vendor ? 'vendor' : undefined,
                  partyId: vendor?.id,
                  description: dto.description,
                },
                {
                  accountId: creditAccount.id,
                  debit: 0,
                  credit: dto.amount,
                  partyType: vendor ? 'vendor' : undefined,
                  partyId: vendor?.id,
                  description: dto.description,
                },
              ],
            },
          },
          include: {
            accountingPeriod: true,
            lines: {
              include: {
                account: true,
              },
            },
          },
        });

        const entryNo = await newPostingReference(tx, this.references, businessId, 'journal', entry.id, entryDate);
        const sourceNo = await newPostingReference(tx, this.references, businessId, 'expense', expense.id, entryDate);
        if (dto.documentId) {
          await tx.document.update({ where: { id: dto.documentId }, data: { linkedEntityType: 'expense', linkedEntityId: expense.id } });
        }
        return {
          message: `Expense recorded in ${period.label}`,
          expense: { ...expense, expenseNo: sourceNo, referenceNo: sourceNo, displayNumber: sourceNo },
          entry: { ...entry, entryNo, displayNumber: entryNo, referenceNo: entryNo },
        };
      },
    );
  }

  async receivePayment(userId: string, businessId: string, dto: CreatePaymentDto) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const permission = this.journalAccess(access);
    if (!permission.canPost) throw new ForbiddenException('Accounting access is required to post.');

    const entryDate = dto.date ? new Date(dto.date) : bookDate();
    positiveAmount(dto.amount);
    return executePosting(this.prisma, businessId, userId, 'receipt', dto,
      () => this.periods.ensurePostingAllowed(userId, businessId, entryDate),
      async (tx, period) => {

        const accounts = await this.getAccountsMap(businessId, tx);
        const debitAccount = this.paymentAccount(accounts, dto.paymentMethod);
        const receivableAccount = accounts['1100'];

        if (!debitAccount || !receivableAccount || debitAccount.type !== 'ASSET' || receivableAccount.type !== 'ASSET') {
          throw new BadRequestException('Default accounts missing');
        }

        if (!permission.canPostReviewAccounts && (debitAccount.requiresReview || receivableAccount.requiresReview)) {
          throw new ForbiddenException('Only firm accountants can post review accounts.');
        }
        if (dto.partyId && !(await tx.customer.findFirst({ where: { id: dto.partyId, businessId } }))) {
          throw new BadRequestException('Selected customer does not belong to this client.');
        }
        const customer = dto.partyId
          ? null
          : dto.partyName
            ? await findOrCreatePostingParty(tx, businessId, userId, 'customer', dto.partyName, true)
            : null;

        const payment = await tx.payment.create({
          data: {
            businessId,
            direction: 'received',
            partyType: 'customer',
            partyId: dto.partyId || customer?.id,
            amount: dto.amount,
            paymentMethod: dto.paymentMethod,
            paymentAccountId: debitAccount.id,
            paymentDate: entryDate,
            notes: dto.notes,
          },
        });

        const entry = await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate,
            sourceType: 'customer_payment',
            sourceId: payment.id,
            narration: dto.notes || 'Customer payment received',
            createdById: userId,
            lines: {
              create: [
                {
                  accountId: debitAccount.id,
                  debit: dto.amount,
                  credit: 0,
                  partyType: 'customer',
                  partyId: dto.partyId || customer?.id,
                },
                {
                  accountId: receivableAccount.id,
                  debit: 0,
                  credit: dto.amount,
                  partyType: 'customer',
                  partyId: dto.partyId || customer?.id,
                },
              ],
            },
          },
          include: {
            accountingPeriod: true,
            lines: {
              include: {
                account: true,
              },
            },
          },
        });

        const entryNo = await newPostingReference(tx, this.references, businessId, 'journal', entry.id, entryDate);
        const sourceNo = await newPostingReference(tx, this.references, businessId, 'receipt', payment.id, entryDate);
        return {
          message: `Customer payment recorded in ${period.label}`,
          payment: { ...payment, paymentNo: sourceNo, referenceNo: sourceNo, displayNumber: sourceNo },
          entry: { ...entry, entryNo, displayNumber: entryNo, referenceNo: entryNo },
        };
      },
    );
  }

  async paySupplier(userId: string, businessId: string, dto: CreatePaymentDto) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const permission = this.journalAccess(access);
    if (!permission.canPost) throw new ForbiddenException('Accounting access is required to post.');

    const entryDate = dto.date ? new Date(dto.date) : bookDate();
    positiveAmount(dto.amount);
    return executePosting(this.prisma, businessId, userId, 'payment', dto,
      () => this.periods.ensurePostingAllowed(userId, businessId, entryDate),
      async (tx, period) => {

        const accounts = await this.getAccountsMap(businessId, tx);
        const creditAccount = this.paymentAccount(accounts, dto.paymentMethod);
        const payableAccount = accounts['2000'];

        if (!creditAccount || !payableAccount || creditAccount.type !== 'ASSET' || payableAccount.type !== 'LIABILITY') {
          throw new BadRequestException('Default accounts missing');
        }

        if (!permission.canPostReviewAccounts && (creditAccount.requiresReview || payableAccount.requiresReview)) {
          throw new ForbiddenException('Only firm accountants can post review accounts.');
        }
        if (dto.partyId && !(await tx.vendor.findFirst({ where: { id: dto.partyId, businessId } }))) {
          throw new BadRequestException('Selected vendor does not belong to this client.');
        }
        const vendor = dto.partyId
          ? null
          : dto.partyName
            ? await findOrCreatePostingParty(tx, businessId, userId, 'vendor', dto.partyName, true)
            : null;

        const payment = await tx.payment.create({
          data: {
            businessId,
            direction: 'paid',
            partyType: 'vendor',
            partyId: dto.partyId || vendor?.id,
            amount: dto.amount,
            paymentMethod: dto.paymentMethod,
            paymentAccountId: creditAccount.id,
            paymentDate: entryDate,
            notes: dto.notes,
          },
        });

        const entry = await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate,
            sourceType: 'supplier_payment',
            sourceId: payment.id,
            narration: dto.notes || 'Supplier payment made',
            createdById: userId,
            lines: {
              create: [
                {
                  accountId: payableAccount.id,
                  debit: dto.amount,
                  credit: 0,
                  partyType: 'vendor',
                  partyId: dto.partyId || vendor?.id,
                },
                {
                  accountId: creditAccount.id,
                  debit: 0,
                  credit: dto.amount,
                  partyType: 'vendor',
                  partyId: dto.partyId || vendor?.id,
                },
              ],
            },
          },
          include: {
            accountingPeriod: true,
            lines: {
              include: {
                account: true,
              },
            },
          },
        });

        const entryNo = await newPostingReference(tx, this.references, businessId, 'journal', entry.id, entryDate);
        const sourceNo = await newPostingReference(tx, this.references, businessId, 'payment', payment.id, entryDate);
        return {
          message: `Supplier payment recorded in ${period.label}`,
          payment: { ...payment, paymentNo: sourceNo, referenceNo: sourceNo, displayNumber: sourceNo },
          entry: { ...entry, entryNo, displayNumber: entryNo, referenceNo: entryNo },
        };
      },
    );
  }

  private journalAccess(access: Pick<Awaited<ReturnType<BusinessesService['getVoucherAccess']>>, 'firmMembership' | 'clientMembership'>,kind='') {
    const firm = Boolean(access.firmMembership && ['OWNER','ADMIN','ACCOUNTANT','FIRM_OWNER','FIRM_PARTNER','FIRM_MANAGER','FIRM_ACCOUNTANT','SUPER_ADMIN'].includes(access.firmMembership.role));
    const client = Boolean(access.clientMembership && ['CLIENT_OWNER','CLIENT_MANAGER'].includes(access.clientMembership.role));
    return { canPost: firm || client || assignedGrant(access.clientMembership,kind), canPostReviewAccounts: firm };
  }

  // Same control-account hierarchy convention as the existing party subledger.
  journalControlKind(accounts: Array<{id:string;code:string;type:string;parentAccountId:string|null}>, id: string,
    byId = new Map(accounts.map(a => [a.id, a]))) {
    const initial = byId.get(id);
    const seen = new Set<string>();
    let current = initial;
    while (current && current.type === initial?.type && !seen.has(current.id)) {
      if (current.code === '1100' && current.type === 'ASSET') return 'customer';
      if (current.code === '2000' && current.type === 'LIABILITY') return 'vendor';
      seen.add(current.id);
      current = current.parentAccountId ? byId.get(current.parentAccountId) : undefined;
    }
    return null;
  }

  async journalPermission(userId: string, businessId: string) {
    const access = await this.businesses.getVoucherAccess(userId, businessId);
    return {businessId, canPost: this.journalAccess(access,'JV').canPost};
  }

  async journalOptions(userId: string, businessId: string, invoice = false) {
    const access = await this.businesses.getVoucherAccess(userId, businessId);
    const permission = this.journalAccess(access,invoice?'SALE':'JV');
    if(!invoice&&['BPV','BRV','CPV','CRV','CV'].some(k=>assignedGrant(access.clientMembership,k)))permission.canPost=true;
    const meta = {businessId, currency: access.business.baseCurrency, ...permission};
    if (invoice && !permission.canPost) {
      return {...meta, invoiceOptions: true, customers: [], vendors: [], costCentres: [], accounts: []};
    }
    const [accounts, customers, vendors, costCentres] = await Promise.all([
      this.prisma.account.findMany({ where: { businessId }, orderBy: { code: 'asc' },
        select: {id:true,code:true,name:true,type:true,parentAccountId:true,isActive:true,requiresReview:true} }),
      this.prisma.customer.findMany({where:{businessId,isActive:true},orderBy:{name:'asc'},
        select:{id:true,name:true,code:true,...(invoice ? {defaultAccountId:true,paymentTermsDays:true} : {})}}),
      invoice ? [] : this.prisma.vendor.findMany({where:{businessId,isActive:true},orderBy:{name:'asc'},select:{id:true,name:true,code:true}}),
      this.prisma.costCentre.findMany({where:{businessId,isActive:true},orderBy:{code:'asc'},select:{id:true,name:true,code:true}}),
    ]);
    const byId = new Map(accounts.map(a => [a.id, a]));
    const choices = accounts.filter(a => a.isActive).map(a => ({
      ...a, partyKind: this.journalControlKind(accounts, a.id, byId),
      treasuryKind: invoice ? null : treasuryKind(accounts, a.id, byId),
    }));
    return {...meta, ...(invoice ? {invoiceOptions: true} : {}), customers, vendors, costCentres,
      accounts: invoice ? choices.filter(a => a.type === 'INCOME' || a.partyKind === 'customer') : choices};
  }

  async stockCount(userId:string,businessId:string,dto:import('./dto/accounting.dto').StockCountDto) {
    const access=await this.businesses.getUserAccessForBusiness(userId,businessId);
    if(!access.firmMembership||!this.journalAccess(access).canPostReviewAccounts)throw new ForbiddenException('A firm accountant is required.');
    const date=new Date(dto.date);
    if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==dto.date||dto.value<0||dto.value>99999999999.99||new Prisma.Decimal(dto.value).decimalPlaces()>2)throw new BadRequestException('Enter a valid date and nonnegative counted value with up to two decimals.');
    const compute=async(tx:Prisma.TransactionClient)=>{
      const heads=await tx.account.findMany({where:{businessId,isActive:true,code:{in:['1200','5020','5050']}}});
      const stock=heads.find(h=>h.code==='1200'&&h.type==='ASSET');
      const cost=['5050','5020'].map(code=>heads.find(h=>h.code===code&&h.type==='EXPENSE')).find(Boolean);
      if(!stock||!cost)throw new BadRequestException('Active inventory 1200 and cost 5050 or 5020 are required.');
      const sum=await tx.journalLine.aggregate({where:{accountId:stock.id,journalEntry:{...balanceJournalFilter,businessId,entryDate:{lt:new Date(+date+86400000)}}},_sum:{debit:true,credit:true}});
      const book=new Prisma.Decimal(sum._sum.debit||0).minus(sum._sum.credit||0);
      return {stock,cost,book:book.toNumber(),delta:new Prisma.Decimal(dto.value).minus(book).toNumber()};
    };
    if(!dto.operationId)return this.prisma.$transaction(async tx=>{
      const {stock,cost,book,delta}=await compute(tx);
      return {stock:stock.code,cost:cost.code,book,delta};
    });
    const note=dto.note?.trim();
    if(!note||note.length<5||note.length>300)throw new BadRequestException('Record the stock count basis in 5–300 characters.');
    return executePosting(this.prisma,businessId,userId,'stock_count',dto,()=>this.periods.ensurePostingAllowed(userId,businessId,date),async(tx,period)=>{
      await lockDimensions(tx,businessId);
      const {stock,cost,book,delta}=await compute(tx);
      if(dto.expected!==book||!delta)throw new BadRequestException('No adjustment needed or ledger changed. Preview again.');
      const lines=[{accountId:stock.id,debit:Math.max(delta,0),credit:Math.max(-delta,0)},{accountId:cost.id,debit:Math.max(-delta,0),credit:Math.max(delta,0)}];
      journalAmounts(lines);
      const entry=await tx.journalEntry.create({data:{businessId,accountingPeriodId:period.id,createdById:userId,entryDate:date,sourceType:'stock_count',narration:'Stock count · '+note,lines:{create:lines}}});
      const entryNo=await newPostingReference(tx,this.references,businessId,'journal',entry.id,date);
      await this.log(userId,businessId,'STOCK_COUNT_POSTED','JournalEntry',entry.id,{book,value:dto.value,delta,note,entryNo},tx);
      return {entryNo,book,delta};
    });
  }

  async createTreasuryVoucher(userId: string, businessId: string, dto: TreasuryVoucherDto, batch?:Prisma.TransactionClient) {
    const access = await this.businesses.getUserAccessForBusiness(userId,businessId);
    const permission = this.journalAccess(access,dto.voucherType);
    if (!permission.canPost) throw new ForbiddenException('Authorized accounting access is required to post treasury vouchers.');
    if (!['BPV','BRV','CPV','CRV','CV'].includes(dto.voucherType)) throw new BadRequestException('Invalid treasury voucher type.');
    if (!dto.operationId) throw new BadRequestException('Posting operation ID is required.');
    positiveAmount(dto.amount);
    if (dto.amount > 99999999999.99 || new Prisma.Decimal(dto.amount).decimalPlaces() > 2) throw new BadRequestException('Use an amount with at most two decimal places.');
    if (!dto.date || !/^\d{4}-\d{2}-\d{2}$/.test(dto.date) || !Number.isFinite(new Date(dto.date).getTime()) || new Date(dto.date).toISOString().slice(0,10)!==dto.date) throw new BadRequestException('Use a valid accounting date in YYYY-MM-DD format.');
    if (!dto.narration?.trim() || dto.narration.length > 1000 || (dto.externalReference?.length || 0)>200) throw new BadRequestException('Enter narration (up to 1000 characters) and an optional reference (up to 200 characters).');
    if (!dto.treasuryAccountId || !dto.counterAccountId || dto.treasuryAccountId===dto.counterAccountId) throw new BadRequestException('Choose two different accounts.');
    const entryDate = new Date(dto.date);
    const transfer = dto.voucherType==='CV';
    const receipt = dto.voucherType==='BRV'||dto.voucherType==='CRV';
    return executePosting(this.prisma,businessId,userId,'treasury_voucher',dto,
      ()=>batch?this.batchPeriod(batch,businessId,entryDate):this.periods.ensurePostingAllowed(userId,businessId,entryDate),async(tx,period)=>{
        await lockDimensions(tx,businessId);
        const accounts=await tx.account.findMany({where:{businessId},select:{id:true,code:true,type:true,parentAccountId:true,isActive:true,requiresReview:true}});
        const treasury=accounts.find(a=>a.id===dto.treasuryAccountId),counter=accounts.find(a=>a.id===dto.counterAccountId);
        if (!treasury?.isActive || !counter?.isActive) throw new BadRequestException('Choose active accounts in this company.');
        if (!permission.canPostReviewAccounts&&(treasury.requiresReview||counter.requiresReview)) throw new ForbiddenException('A firm accountant must post accounts flagged for review.');
        const kind=treasuryKind(accounts,treasury.id),otherKind=treasuryKind(accounts,counter.id);
        // Retain legacy name-classified cash accounts as ineligible counterparties;
        // users must put them under an explicit treasury root before using the new voucher path.
        const counterName=await tx.account.findUniqueOrThrow({where:{id:counter.id},select:{name:true}});
        if (!kind || (!transfer && kind !== (dto.voucherType.startsWith('B')?'bank':'cash'))) throw new BadRequestException('Select a treasury account matching the voucher type.');
        if (transfer ? !otherKind : !!otherKind || counter.type==='ASSET' && /cash|bank|wallet|easypaisa|jazzcash/i.test(counterName.name)) throw new BadRequestException(transfer?'Select a second treasury account.':'Use a contra voucher for transfers between treasury accounts.');
        const partyKind=transfer?null:this.journalControlKind(accounts,counter.id);
        if (partyKind && !dto.partyId || !partyKind && dto.partyId) throw new BadRequestException('Select a party for a receivable or payable control account only.');
        if (partyKind && ((receipt&&partyKind!=='customer')||(!receipt&&partyKind!=='vendor'))) throw new BadRequestException('Use a journal voucher for customer refunds or supplier refunds.');
        if (partyKind) {
          await lockPartyMaster(tx,businessId,partyKind);
          const where={id:dto.partyId,businessId,isActive:true};
          const found=partyKind==='customer'?await tx.customer.findFirst({where}):await tx.vendor.findFirst({where});
          if (!found) throw new BadRequestException('Select an active party in this company.');
        }
        const rate=dto.withholdingRate,section=dto.withholdingSection?.trim();
        const withheld=new Prisma.Decimal(dto.amount).mul(rate||0).div(100).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
        const net=new Prisma.Decimal(dto.amount).minus(withheld).toNumber();
        const tax=accounts.find(a=>a.isActive&&a.code===(receipt?'1710':'2210')&&a.type===(receipt?'ASSET':'LIABILITY'));
        if(rate!=null||section){
          if(!permission.canPostReviewAccounts||!access.firmMembership)throw new ForbiddenException('Firm accountant access is required for withholding.');
          if(transfer||!rate||rate<=0||rate>=100||new Prisma.Decimal(rate).decimalPlaces()>4||!section||section.length>100||!tax||tax.id===counter.id||net<=0||!withheld.isPositive()||withheld.isZero())throw new BadRequestException('Check the withholding rate, basis, tax control account and net payment.');
        }
        const memo=dto.narration.trim()+(rate?' · WHT '+section+' @ '+rate+'% · gross '+dto.amount+' · net '+net:'');
        const lines=[
          {accountId:treasury.id,debit:receipt?net:0,credit:receipt?0:net,costCentreId:dto.treasuryCostCentreId||null},
          {accountId:counter.id,debit:receipt?0:dto.amount,credit:receipt?dto.amount:0,costCentreId:dto.counterCostCentreId||null,partyType:partyKind,partyId:dto.partyId||null},
        ];
        if(rate&&tax)lines.push({accountId:tax.id,costCentreId:null,debit:receipt?withheld.toNumber():0,credit:receipt?0:withheld.toNumber()});
        await validateJournalDimensions(tx,businessId,lines);
        journalAmounts(lines);
        const payment=transfer?null:await tx.payment.create({data:{businessId,direction:receipt?'received':'paid',partyType:partyKind,partyId:dto.partyId||null,amount:dto.amount,paymentMethod:kind,paymentAccountId:treasury.id,paymentDate:entryDate,referenceNo:dto.externalReference?.trim()||null,notes:memo}});
        const sourceType=transfer?'contra_transfer':partyKind==='customer'?'customer_payment':partyKind==='vendor'?'supplier_payment':'payment';
        const entry=await tx.journalEntry.create({data:{businessId,accountingPeriodId:period.id,entryDate,sourceType,sourceId:payment?.id,narration:memo,createdById:userId,lines:{create:lines.map(line=>({...line,description:transfer&&dto.externalReference?.trim()?`External reference: ${dto.externalReference.trim()}`:undefined}))}},include:{lines:{include:{account:true}},accountingPeriod:true}});
        const entryNo=await newPostingReference(tx,this.references,businessId,'journal',entry.id,entryDate);
        const paymentNo=payment?await newPostingReference(tx,this.references,businessId,receipt?'receipt':'payment',payment.id,entryDate):null;
        await this.log(userId,businessId,'TREASURY_VOUCHER_POSTED','JournalEntry',entry.id,{withholdingSection:section,withholdingRate:rate,net,voucherType:dto.voucherType,entryNo,paymentNo,externalReference:dto.externalReference||null,lines},tx);
        return {message:`${dto.voucherType} posted in ${period.label}`,entry:{...entry,entryNo,referenceNo:entryNo,displayNumber:entryNo},payment:payment?{...payment,paymentNo,referenceNo:paymentNo,displayNumber:paymentNo}:null};
      },batch);
  }

  private async batchPeriod(tx:Prisma.TransactionClient,businessId:string,date:Date){
    const period=await tx.accountingPeriod.findFirst({where:{businessId,startDate:{lte:date},endDate:{gte:date},status:{in:['OPEN','REOPENED']}}});
    if(!period)throw new BadRequestException('Select an open period before reviewing or importing vouchers.');
    return period;
  }

  async createJournalEntry(userId: string, businessId: string, dto: CreateJournalEntryDto, batch?:Prisma.TransactionClient) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const permission = this.journalAccess(access,'JV');
    if (!permission.canPost) throw new ForbiddenException('Authorized accounting access is required to post journal vouchers.');
    if (typeof dto.narration !== 'string' || !dto.narration.trim() || dto.narration.length > 1000) throw new BadRequestException('Enter a journal narration of 1 to 1000 characters.');
    if (!Array.isArray(dto.lines) || dto.lines.length > 200) throw new BadRequestException('A journal voucher may contain up to 200 lines.');
    journalAmounts(dto.lines);
    if (dto.date && (!/^\d{4}-\d{2}-\d{2}$/.test(dto.date) || !Number.isFinite(new Date(dto.date).getTime()) || new Date(dto.date).toISOString().slice(0,10) !== dto.date)) throw new BadRequestException('Use a valid accounting date in YYYY-MM-DD format.');

    const entryDate = dto.date ? new Date(dto.date) : bookDate();
    return executePosting(this.prisma, businessId, userId, 'journal', dto,
      () => batch?this.batchPeriod(batch,businessId,entryDate):this.periods.ensurePostingAllowed(userId, businessId, entryDate),
      async (tx, period) => {

        const { debitTotal, creditTotal } = journalAmounts(dto.lines);
        const accountIds = [...new Set(dto.lines.map((line) => line.accountId))];
        await lockDimensions(tx, businessId);
        const accounts = await tx.account.findMany({where:{businessId},select:{id:true,code:true,type:true,parentAccountId:true,isActive:true,requiresReview:true}});
        const byId = new Map(accounts.map(a=>[a.id,a]));
        if (accountIds.some(id=>!byId.get(id)?.isActive)) throw new BadRequestException('Journal contains an inactive or foreign account.');
        if (!permission.canPostReviewAccounts && accountIds.some(id=>byId.get(id)?.requiresReview)) throw new ForbiddenException('A firm accountant must post vouchers involving accounts flagged for review.');
        await validateJournalDimensions(tx, businessId, dto.lines);
        // Lock party master writers in a fixed order before validating existing party IDs.
        for (const kind of ['customer','vendor'] as const) {
          if (dto.lines.some(l=>l.partyType===kind)) await lockPartyMaster(tx,businessId,kind);
        }
        const customerIds = new Set<string>(), vendorIds = new Set<string>();
        for (const line of dto.lines) {
          const kind = this.journalControlKind(accounts,line.accountId);
          const hasType = line.partyType != null, hasId = line.partyId != null;
          if (hasType !== hasId || (hasType && (line.partyType !== 'customer' && line.partyType !== 'vendor' || typeof line.partyId !== 'string' || !line.partyId.trim()))) throw new BadRequestException('Select a valid party type and party together.');
          if (kind && line.partyType && kind !== line.partyType) throw new BadRequestException('Party type does not match the control account.');
          if (line.partyType === 'customer') customerIds.add(line.partyId!);
          if (line.partyType === 'vendor') vendorIds.add(line.partyId!);
        }
        if (customerIds.size && await tx.customer.count({where:{businessId,isActive:true,id:{in:[...customerIds]}}}) !== customerIds.size) throw new BadRequestException('Journal contains an inactive or foreign customer.');
        if (vendorIds.size && await tx.vendor.count({where:{businessId,isActive:true,id:{in:[...vendorIds]}}}) !== vendorIds.size) throw new BadRequestException('Journal contains an inactive or foreign vendor.');

        const entry = await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate,
            sourceType: 'manual_journal',
            narration: dto.narration,
            createdById: userId,
            lines: {
              create: dto.lines.map((line) => ({
                accountId: line.accountId,
                costCentreId: line.costCentreId || null,
                partyType: line.partyType || null,
                partyId: line.partyId || null,
                debit: line.debit || 0,
                credit: line.credit || 0,
                description: line.description,
              })),
            },
          },
          include: {
            accountingPeriod: true,
            lines: {
              include: {
                account: true,
              },
            },
          },
        });

        await this.log(userId, businessId, 'MANUAL_JOURNAL_CREATED', 'JournalEntry', entry.id, {
          narration: dto.narration,
          debitTotal,
          creditTotal,
          period: period.label,
          dimensions: dto.lines.map(line => ({ accountId: line.accountId, costCentreId: line.costCentreId || null, partyType: line.partyType || null, partyId: line.partyId || null })),
        }, tx);

        const entryNo = await newPostingReference(tx, this.references, businessId, 'journal', entry.id, entryDate);
        return {
          message: `Manual journal posted in ${period.label}`,
          entry: { ...entry, entryNo, displayNumber: entryNo, referenceNo: entryNo },
        };
      },batch,
    );
  }

  async workspaceDashboard(userId: string, businessId: string) {
    const access = await this.businesses.getVoucherAccess(userId, businessId);
    const business = await this.prisma.business.findFirstOrThrow({
      where: { id: businessId, status: 'active', organizationId: access.business.organizationId },
      select: {
        name: true, baseCurrency: true, fiscalYearStartMonth: true, fiscalYearStartDay: true,
        dashboardPreferences: true,
        accounts: {
          where: { isActive: true }, orderBy: { code: 'asc' },
          select: { id: true, code: true, name: true, type: true, parentAccountId: true },
        },
      },
    });
    // The period engine uses UTC accounting dates. Use the same calendar convention,
    // but do not create, close or repair periods as a side effect of viewing a dashboard.
    const today = bookDate();
    const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1));
    const fiscalStart = (year: number) => {
      const month = business.fiscalYearStartMonth || 7;
      const day = Math.min(business.fiscalYearStartDay || 1, new Date(Date.UTC(year, month, 0)).getUTCDate());
      return new Date(Date.UTC(year, month - 1, day));
    };
    let start = fiscalStart(today.getUTCFullYear());
    if (today < start) start = fiscalStart(today.getUTCFullYear() - 1);
    const activeMetrics = ['sales','purchases','expenses','profit','cashBank','receivables','payables','missingDocuments','approvals','reportRequests'];
    const codes = new Set(business.accounts.map(a => a.code));
    const saved = business.dashboardPreferences as { version?: number; metrics?: unknown; accountCodes?: unknown } | null;
    const preferences = {
      version: 1,
      metrics: saved?.version === 1 && Array.isArray(saved.metrics) ? [...new Set(saved.metrics.filter((m): m is string => typeof m === 'string' && activeMetrics.includes(m)))] : activeMetrics,
      accountCodes: saved?.version === 1 && Array.isArray(saved.accountCodes) ? [...new Set(saved.accountCodes.filter((c): c is string => typeof c === 'string' && codes.has(c)))] : ['1000','1010','1100','2000'].filter(c => codes.has(c)),
    };
    const [balances, performance, purchases, missingDocs, periods, pendingInvoices, pendingAiActions, pendingReportRequests] = await Promise.all([
      this.prisma.journalLine.groupBy({ by: ['accountId'], where: { account: { businessId, isActive: true }, journalEntry: { ...balanceJournalFilter, businessId, entryDate: { lt: end } } }, _sum: { debit: true, credit: true } }),
      // Match balanceJournalFilter, excluding closing transfers. Aggregate
      // before crossing the database boundary, including inactive GL heads.
      this.prisma.$queryRaw<Array<{month:string; income:Prisma.Decimal; expenses:Prisma.Decimal}>>`
        SELECT to_char(j."entryDate", 'YYYY-MM') AS month,
          SUM(CASE WHEN a.type='INCOME' THEN l.credit-l.debit ELSE 0 END) AS income,
          SUM(CASE WHEN a.type='EXPENSE' THEN l.debit-l.credit ELSE 0 END) AS expenses
        FROM "JournalLine" l
        JOIN "JournalEntry" j ON j.id=l."journalEntryId"
        JOIN "Account" a ON a.id=l."accountId"
        WHERE j."businessId"=${businessId} AND a."businessId"=${businessId}
          AND j.status='POSTED' AND a.type IN ('INCOME','EXPENSE')
          AND j."sourceType"<>'year_end_close'
          AND NOT (j."sourceType"='opening_balance' AND j."isSystemGenerated")
          AND j."entryDate">=${start}::timestamptz AT TIME ZONE 'UTC'
          AND j."entryDate"<${end}::timestamptz AT TIME ZONE 'UTC'
        GROUP BY 1`,
      this.prisma.expense.aggregate({ where: { businessId, kind: 'purchase', status: 'posted', expenseDate: { gte: start, lt: end } }, _sum: { amount: true } }),
      this.prisma.expense.count({ where: { businessId, documentId: null } }),
      this.prisma.accountingPeriod.findMany({ where: { businessId, startDate: { lt: end }, endDate: { gte: start } }, orderBy: { startDate: 'asc' }, select: { startDate: true, endDate: true } }),
      this.prisma.invoice.count({ where: { businessId, status: { in: ['DRAFT','SENT','OVERDUE'] } } }),
      this.prisma.aiActionQueue.count({ where: { businessId, status: 'pending' } }),
      // Same visibility restriction as ReportApprovalService.listRequests.
      this.prisma.reportExportRequest.count({ where: { businessId, status: 'pending', ...(access.firmMembership ? {} : { requestedById: userId }) } }),
    ]);
    const chart = new Map(business.accounts.map(a => [a.id, a]));
    const totals = new Map(balances.map(row => [row.accountId, row._sum]));
    const accounts = business.accounts.map(a => {
      const sum = totals.get(a.id);
      return { id: a.id, code: a.code, name: a.name, type: a.type, balance: this.naturalBalance(a.type, Number(sum?.debit ?? 0), Number(sum?.credit ?? 0)) };
    });
    const balance = (code: string) => accounts.find(a => a.code === code)?.balance ?? 0;
    const series: Array<{ month: string; income: number; expenses: number; profit: number }> = [];
    for (let month = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)); month < end; month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1))) {
      series.push({ month: month.toISOString().slice(0, 7), income: 0, expenses: 0, profit: 0 });
    }
    const buckets = new Map(series.map(row => [row.month, row]));
    for (const row of performance) {
      const bucket = buckets.get(row.month);
      if (!bucket) continue;
      bucket.income = Number(row.income);
      bucket.expenses = Number(row.expenses);
    }
    for (const row of series) row.profit = row.income - row.expenses;
    const income = series.reduce((sum, row) => sum + row.income, 0);
    const expenses = series.reduce((sum, row) => sum + row.expenses, 0);
    const overlap = periods.some((p, i) => periods.slice(0, i).some(previous => previous.endDate >= p.startDate));
    return {
      businessId, companyName: business.name, currency: business.baseCurrency, canCustomize: Boolean(access.firmMembership), preferences, accounts, series,
      workflow: { invoices: pendingInvoices, approvals: pendingAiActions, reportRequests: pendingReportRequests },
      period: { from: start.toISOString().slice(0, 10), to: new Date(end.getTime() - 1).toISOString().slice(0, 10), calendarWarning: overlap },
      metrics: { sales: income, purchases: Number(purchases._sum.amount ?? 0), expenses, profit: income - expenses, cashBank: accounts.filter(a=>treasuryKind(business.accounts,a.id,chart)).reduce((sum,a)=>sum+a.balance,0), receivables: balance('1100'), payables: balance('2000'), missingDocuments: missingDocs },
    };
  }

  async dashboard(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const now = new Date(Date.now()+18_000_000);
    const from = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
    const to = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)-1);

    const profitLoss = await this.profitLoss(userId, businessId, from.toISOString(), to.toISOString());
    const purchaseReport = await this.purchaseSummary(
      userId,
      businessId,
      from.toISOString(),
      to.toISOString(),
    );

    const receivables = await this.balanceByAccountCode(businessId, '1100');
    const payables = await this.balanceByAccountCode(businessId, '2000');
    const cash = await this.balanceByAccountCode(businessId, '1000');
    const bank = await this.balanceByAccountCode(businessId, '1010');
    const wallet = await this.balanceByAccountCode(businessId, '1020');

    const missingDocs = await this.prisma.expense.count({
      where: {
        businessId,
        documentId: null,
      },
    });

    return {
      period: {
        from: formatISO(from),
        to: formatISO(to),
      },
      sales: profitLoss.totalIncome,
      purchases: purchaseReport.totalPurchases,
      expenses: profitLoss.totalExpenses,
      profit: profitLoss.netProfit,
      cash,
      bank,
      wallet,
      receivables,
      payables,
      missingDocs,
    };
  }

  async profitLoss(userId: string, businessId: string, from?: string, to?: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const lines = await this.financialLines(businessId, ['INCOME', 'EXPENSE'], from, to);

    const byAccount: Record<
      string,
      {
        code: string;
        account: string;
        type: AccountType;
        amount: number;
      }
    > = {};

    for (const line of lines) {
      const debit = Number(line.debit);
      const credit = Number(line.credit);
      const key = line.account.code;
      const signedAmount = line.account.type === 'INCOME' ? credit - debit : debit - credit;

      byAccount[key] ||= {
        code: line.account.code,
        account: line.account.name,
        type: line.account.type,
        amount: 0,
      };

      byAccount[key].amount += signedAmount;
    }

    const rows = Object.values(byAccount)
      .filter((row) => Math.abs(row.amount) > 0.0001)
      .sort((a, b) => a.code.localeCompare(b.code));

    const totalIncome = rows
      .filter((row) => row.type === 'INCOME')
      .reduce((sum, row) => sum + row.amount, 0);

    const totalExpenses = rows
      .filter((row) => row.type === 'EXPENSE')
      .reduce((sum, row) => sum + row.amount, 0);

    return {
      rows,
      totalIncome,
      totalExpenses,
      netProfit: totalIncome - totalExpenses,
    };
  }

  async balanceSheet(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const trial = await this.trialBalance(userId, businessId);
    const rows = trial.rows.filter((row) => ['ASSET', 'LIABILITY', 'EQUITY'].includes(row.type));

    return {
      assets: rows.filter((row) => row.type === 'ASSET'),
      liabilities: rows.filter((row) => row.type === 'LIABILITY'),
      equity: rows.filter((row) => row.type === 'EQUITY'),
      totalAssets: rows
        .filter((row) => row.type === 'ASSET')
        .reduce((sum, row) => sum + row.balance, 0),
      totalLiabilities: rows
        .filter((row) => row.type === 'LIABILITY')
        .reduce((sum, row) => sum + row.balance, 0),
      totalEquity: rows
        .filter((row) => row.type === 'EQUITY')
        .reduce((sum, row) => sum + row.balance, 0),
    };
  }

  async trialBalance(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const accounts = await this.prisma.account.findMany({
      where: {
        businessId,
        isActive: true,
      },
      orderBy: {
        code: 'asc',
      },
    });

    const rows: Array<{
      id: string;
      code: string;
      account: string;
      type: AccountType;
      debit: number;
      credit: number;
      balance: number;
    }> = [];

    for (const account of accounts) {
      const lines = await this.prisma.journalLine.findMany({
        where: {
          accountId: account.id,
          journalEntry: {
            ...balanceJournalFilter,
          },
        },
      });

      const debit = lines.reduce((sum, line) => sum + Number(line.debit), 0);
      const credit = lines.reduce((sum, line) => sum + Number(line.credit), 0);
      const balance = this.naturalBalance(account.type, debit, credit);

      if (Math.abs(debit) > 0.001 || Math.abs(credit) > 0.001) {
        rows.push({
          id: account.id,
          code: account.code,
          account: account.name,
          type: account.type,
          debit,
          credit,
          balance,
        });
      }
    }

    return {
      rows,
      totalDebit: rows.reduce((sum, row) => sum + row.debit, 0),
      totalCredit: rows.reduce((sum, row) => sum + row.credit, 0),
    };
  }

  async ledger(userId: string, businessId: string, accountIdOrCode: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const account = await this.prisma.account.findFirst({
      where: {
        businessId,
        OR: [{ id: accountIdOrCode }, { code: accountIdOrCode }],
      },
    });

    if (!account) {
      throw new BadRequestException('Account not found');
    }

    const lines = await this.prisma.journalLine.findMany({
      where: {
        accountId: account.id,
        journalEntry: {
          ...balanceJournalFilter,
        },
      },
      include: {
        journalEntry: true,
      },
      orderBy: [{ journalEntry: { entryDate: 'asc' } }, { id: 'asc' }],
    });

    let running = 0;

    const rows = lines.map((line) => {
      const debit = Number(line.debit);
      const credit = Number(line.credit);

      running += account.type === 'ASSET' || account.type === 'EXPENSE' ? debit - credit : credit - debit;

      return {
        date: line.journalEntry.entryDate,
        narration: line.journalEntry.narration,
        description: line.description,
        debit,
        credit,
        balance: running,
        sourceType: line.journalEntry.sourceType,
      };
    });

    return {
      account,
      rows,
      closingBalance: running,
    };
  }

  async salesReport(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    return this.prisma.journalEntry.findMany({
      where: {
        businessId,
        sourceType: {
          in: ['sale', 'invoice'],
        },
      },
      include: {
        accountingPeriod: true,
        lines: {
          include: {
            account: true,
          },
        },
      },
      orderBy: {
        entryDate: 'desc',
      },
      take: 100,
    });
  }

  async purchaseSummary(userId: string, businessId: string, from?: string, to?: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const purchases = await this.prisma.expense.findMany({
      where: {
        businessId,
        kind: 'purchase',
        ...(from || to
          ? {
              expenseDate: {
                ...(from ? { gte: new Date(from) } : {}),
                ...(to ? { lte: new Date(to) } : {}),
              },
            }
          : {}),
      },
      orderBy: {
        expenseDate: 'desc',
      },
      take: 100,
    });

    return {
      purchases,
      totalPurchases: purchases.reduce((sum, purchase) => sum + Number(purchase.amount), 0),
    };
  }

  async expensesReport(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    return this.prisma.expense.findMany({
      where: {
        businessId,
        kind: 'expense',
      },
      orderBy: {
        expenseDate: 'desc',
      },
      take: 100,
    });
  }

  async receivables(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const ledger = await this.ledger(userId, businessId, '1100');

    return {
      total: ledger.closingBalance,
      rows: ledger.rows.slice(-100).reverse(),
    };
  }

  async payables(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const ledger = await this.ledger(userId, businessId, '2000');

    return {
      total: ledger.closingBalance,
      rows: ledger.rows.slice(-100).reverse(),
    };
  }

  async missingDocuments(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const items = await this.prisma.expense.findMany({
      where: {
        businessId,
        documentId: null,
      },
      orderBy: {
        expenseDate: 'desc',
      },
      select:{id:true,businessId:true,amount:true,expenseDate:true,kind:true,description:true,documentId:true},
    });

    return {
      count: items.length,
      items,
    };
  }

  async cashBankReport(userId: string, businessId: string, from?: string, to?: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const allAccounts = await this.prisma.account.findMany({where:{businessId},orderBy:{code:'asc'}});
    const cashBankAccounts = allAccounts.filter(a=>a.isActive&&a.type==='ASSET'&&(treasuryKind(allAccounts,a.id)||/cash|bank|wallet|easypaisa|jazzcash/i.test(a.name)));

    const rows: Array<{
      accountId: string;
      code: string;
      account: string;
      type: AccountType;
      debit: number;
      credit: number;
      balance: number;
    }> = [];

    for (const account of cashBankAccounts) {
      const lines = await this.prisma.journalLine.findMany({
        where: {
          accountId: account.id,
          journalEntry: {
            ...balanceJournalFilter,
            ...(from || to
              ? {
                  entryDate: {
                    ...(from ? { gte: new Date(from) } : {}),
                    ...(to ? { lte: new Date(to) } : {}),
                  },
                }
              : {}),
          },
        },
      });

      const debit = lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
      const credit = lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);
      const openingLines = from ? await this.prisma.journalLine.findMany({
        where: { accountId: account.id, journalEntry: { ...balanceJournalFilter, entryDate: { lt: new Date(from) } } },
      }) : [];
      const opening = openingLines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0);
      const balance = this.naturalBalance(account.type, debit, credit) + opening;

      rows.push({
        accountId: account.id,
        code: account.code,
        account: account.name,
        type: account.type,
        debit,
        credit,
        balance,
      });
    }

    return {
      from: from || null,
      to: to || null,
      rows,
      totalDebit: rows.reduce((sum, row) => sum + row.debit, 0),
      totalCredit: rows.reduce((sum, row) => sum + row.credit, 0),
      closingBalance: rows.reduce((sum, row) => sum + row.balance, 0),
    };
  }

  async taxSummary(userId: string, businessId: string, from?: string, to?: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const taxAccounts = await this.prisma.account.findMany({
      where: {
        businessId,
        isActive: true,
        OR: [
          { name: { contains: 'tax', mode: 'insensitive' } },
          { name: { contains: 'withholding', mode: 'insensitive' } },
          { name: { contains: 'advance income', mode: 'insensitive' } },
          { name: { contains: 'sales tax', mode: 'insensitive' } },
          { name: { contains: 'income tax', mode: 'insensitive' } },
        ],
      },
      orderBy: {
        code: 'asc',
      },
    });

    const rows: Array<{
      accountId: string;
      code: string;
      account: string;
      type: AccountType;
      debit: number;
      credit: number;
      balance: number;
    }> = [];

    for (const account of taxAccounts) {
      const lines = await this.prisma.journalLine.findMany({
        where: {
          accountId: account.id,
          journalEntry: {
            ...balanceJournalFilter,
            ...(from || to
              ? {
                  entryDate: {
                    ...(from ? { gte: new Date(from) } : {}),
                    ...(to ? { lte: new Date(to) } : {}),
                  },
                }
              : {}),
          },
        },
      });

      const debit = lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
      const credit = lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);
      const balance = this.naturalBalance(account.type, debit, credit);

      rows.push({
        accountId: account.id,
        code: account.code,
        account: account.name,
        type: account.type,
        debit,
        credit,
        balance,
      });
    }

    return {
      from: from || null,
      to: to || null,
      rows,
      totalDebit: rows.reduce((sum, row) => sum + row.debit, 0),
      totalCredit: rows.reduce((sum, row) => sum + row.credit, 0),
      netTaxBalance: rows.reduce((sum, row) => sum + row.balance, 0),
    };
  }

  async accountUsageReport(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const accounts = await this.prisma.account.findMany({
      where: {
        businessId,
        isActive: true,
      },
      orderBy: {
        code: 'asc',
      },
    });

    const rows: Array<{
      accountId: string;
      code: string;
      account: string;
      type: AccountType;
      isSystem: boolean;
      requiresReview: boolean;
      entriesCount: number;
      debit: number;
      credit: number;
      balance: number;
      used: boolean;
    }> = [];

    for (const account of accounts) {
      const lines = await this.prisma.journalLine.findMany({
        where: {
          accountId: account.id,
          journalEntry: {
            ...balanceJournalFilter,
          },
        },
      });

      const debit = lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
      const credit = lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);
      const balance = this.naturalBalance(account.type, debit, credit);

      rows.push({
        accountId: account.id,
        code: account.code,
        account: account.name,
        type: account.type,
        isSystem: account.isSystem,
        requiresReview: account.requiresReview,
        entriesCount: lines.length,
        debit,
        credit,
        balance,
        used: lines.length > 0,
      });
    }

    return {
      totalAccounts: rows.length,
      usedAccounts: rows.filter((row) => row.used).length,
      unusedAccounts: rows.filter((row) => !row.used).length,
      reviewAccounts: rows.filter((row) => row.requiresReview).length,
      rows,
    };
  }

  async monthlyClosingReport(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);

    const now = new Date(Date.now()+18_000_000);
    const from = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
    const to = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)-1);

    const profitLoss = await this.profitLoss(
      userId,
      businessId,
      from.toISOString(),
      to.toISOString(),
    );

    const trialBalance = await this.trialBalance(userId, businessId);

    const cashBank = await this.cashBankReport(
      userId,
      businessId,
      from.toISOString(),
      to.toISOString(),
    );

    const missingDocs = await this.missingDocuments(userId, businessId);

    const totalDebit = trialBalance.totalDebit;
    const totalCredit = trialBalance.totalCredit;
    const trialBalanceDifference = Math.round((totalDebit - totalCredit) * 100) / 100;

    return {
      period: {
        from: from.toISOString(),
        to: to.toISOString(),
      },
      checks: {
        trialBalanceBalanced: Math.abs(trialBalanceDifference) < 0.01,
        trialBalanceDifference,
        missingDocumentsCount: missingDocs.count,
      },
      summary: {
        totalIncome: profitLoss.totalIncome,
        totalExpenses: profitLoss.totalExpenses,
        netProfit: profitLoss.netProfit,
        cashBankClosingBalance: cashBank.closingBalance,
      },
      trialBalance,
      cashBank,
      missingDocuments: missingDocs,
    };
  }

  async previewReport(userId: string, businessId: string, dto: ExportReportDto) {
    await this.ensureCanViewReports(userId, businessId);

    const report = await this.buildReport(userId, businessId, dto);

    return {
      ...report,
      filters: this.cleanReportFilters(dto),
      note: 'Preview only. Export requires permission or firm approval.',
    };
  }

  async exportReport(userId: string, businessId: string, dto: ExportReportDto) {
    await this.ensureCanExportReports(userId, businessId);

    const report = await this.buildReport(userId, businessId, dto);
    const business = await this.businesses.getAccessibleBusiness(userId, businessId);

    await this.prisma.reportExportLog.create({
      data: {
        organizationId: business.organizationId,
        businessId,
        userId,
        reportType: dto.reportType,
        format: dto.format,
        dateFrom: dto.from ? new Date(dto.from) : null,
        dateTo: dto.to ? new Date(dto.to) : null,
        selectedHeadsJson: dto.accountCodes || dto.accountIds || [],
        filtersJson: this.cleanReportFilters(dto) as any,
        filename: `${dto.reportType}-${Date.now()}.${dto.format}`,
      },
    });

    return {
      message: 'Report export generated',
      report,
    };
  }

  async requestReportExport(userId: string, businessId: string, dto: RequestReportExportDto) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);

    const request = await this.prisma.reportExportRequest.create({
      data: {
        organizationId: access.business.organizationId,
        businessId,
        requestedById: userId,
        reportType: dto.reportType,
        format: dto.format,
        dateFrom: dto.from ? new Date(dto.from) : null,
        dateTo: dto.to ? new Date(dto.to) : null,
        selectedHeadsJson: dto.accountCodes || dto.accountIds || [],
        filtersJson: this.cleanReportFilters(dto) as any,
        reason: dto.reason,
        status: 'pending',
      },
    });

    return {
      message: 'Report export request sent to firm for approval.',
      request,
    };
  }

  private async buildReport(userId: string, businessId: string, dto: ExportReportDto) {
    switch (dto.reportType) {
      case 'profit-loss':
        return this.profitLoss(userId, businessId, dto.from, dto.to);

      case 'balance-sheet':
        return this.balanceSheet(userId, businessId);

      case 'trial-balance':
        return this.trialBalance(userId, businessId);

      case 'sales':
        return this.salesReport(userId, businessId);

      case 'purchases':
        return this.purchaseSummary(userId, businessId, dto.from, dto.to);

      case 'expenses':
        return this.expensesReport(userId, businessId);

      case 'receivables':
        return this.receivables(userId, businessId);

      case 'payables':
        return this.payables(userId, businessId);

      case 'missing-documents':
        return this.missingDocuments(userId, businessId);

      default:
        throw new BadRequestException(`Unsupported report type: ${dto.reportType}`);
    }
  }

  private cleanReportFilters(dto: ExportReportDto | RequestReportExportDto) {
    return {
      reportType: dto.reportType,
      format: dto.format,
      from: dto.from,
      to: dto.to,
      accountCodes: dto.accountCodes,
      accountIds: dto.accountIds,
      customerId: dto.customerId,
      vendorId: dto.vendorId,
      paymentStatus: dto.paymentStatus,
      documentStatus: dto.documentStatus,
      approvalStatus: dto.approvalStatus,
      minAmount: dto.minAmount,
      maxAmount: dto.maxAmount,
    };
  }

  private async ensureCanViewReports(userId: string, businessId: string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);

    if (access.firmMembership) {
      return access;
    }

    const role = access.clientMembership?.role || '';

    const permission = await this.prisma.reportPermission.findUnique({
      where: {
        businessId,
      },
    });

    assertCompanyReportView(role, permission);
    return access;
  }

  private async ensureCanExportReports(userId: string, businessId: string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);

    if (access.firmMembership) {
      return access;
    }

    const role = access.clientMembership?.role || '';

    const permission = await this.prisma.reportPermission.findUnique({
      where: {
        businessId,
      },
    });

    if (!permission) {
      throw new BadRequestException('Report export requires firm approval.');
    }

    const allowed =
      (role === 'CLIENT_OWNER' && permission.allowClientOwnerExportReports) ||
      (role === 'CLIENT_MANAGER' && permission.allowClientManagerExportReports) ||
      (role === 'CLIENT_STAFF' && permission.allowClientStaffExportReports);

    if (!allowed) {
      throw new BadRequestException('Report export requires firm approval.');
    }

    return access;
  }

  private async financialLines(
    businessId: string,
    types: AccountType[],
    from?: string,
    to?: string,
  ) {
    return this.prisma.journalLine.findMany({
      where: {
        account: {
          businessId,
          type: {
            in: types,
          },
        },
        journalEntry: {
          ...balanceJournalFilter,
          sourceType: { not: 'year_end_close' },
          ...(from || to
            ? {
                entryDate: {
                  ...(from ? { gte: new Date(from) } : {}),
                  ...(to ? { lte: new Date(to) } : {}),
                },
              }
            : {}),
        },
      },
      include: {
        account: true,
        journalEntry: true,
      },
    });
  }

  private async balanceByAccountCode(businessId: string, code: string) {
    const account = await this.prisma.account.findUnique({
      where: {
        businessId_code: {
          businessId,
          code,
        },
      },
    });

    if (!account) {
      return 0;
    }

    const lines = await this.prisma.journalLine.findMany({
      where: {
        accountId: account.id,
        journalEntry: {
          ...balanceJournalFilter,
        },
      },
    });

    const debit = lines.reduce((sum, line) => sum + Number(line.debit), 0);
    const credit = lines.reduce((sum, line) => sum + Number(line.credit), 0);

    return this.naturalBalance(account.type, debit, credit);
  }

  private naturalBalance(type: AccountType, debit: number, credit: number) {
    if (type === 'ASSET' || type === 'EXPENSE') {
      return debit - credit;
    }

    return credit - debit;
  }

  private async getAccountsMap(businessId: string, tx: Prisma.TransactionClient = this.prisma) {
    const accounts = await tx.account.findMany({
      where: {
        businessId,
        isActive: true,
      },
    });

    return accounts.reduce<Record<string, Account>>((map, account) => {
      map[account.code] = account;
      return map;
    }, {});
  }

  private paymentAccount(accounts: Record<string, Account>, paymentMethod: string) {
    if (paymentMethod === 'bank') return accounts['1010'];
    if (paymentMethod === 'wallet') return accounts['1020'];
    return accounts['1000'];
  }

  private findExpenseAccount(accounts: Record<string, Account>, text: string) {
    const normalized = text.toLowerCase();

    const match = Object.values(accounts).find((account) => {
      return account.type === 'EXPENSE' && normalized.includes(account.name.toLowerCase().split(' ')[0]);
    });

    return match || accounts['5600'] || accounts['6999'];
  }

  private async findSimilarAccount(businessId: string, name: string, tx: Prisma.TransactionClient = this.prisma) {
    const normalized = name.toLowerCase().trim();

    const accounts = await tx.account.findMany({
      where: {
        businessId,
        isActive: true,
      },
    });

    return (
      accounts.find((account) => account.name.toLowerCase().trim() === normalized) ||
      accounts.find(
        (account) =>
          account.name.toLowerCase().includes(normalized) ||
          normalized.includes(account.name.toLowerCase()),
      ) ||
      null
    );
  }

  private async nextAccountCode(businessId: string, type: AccountType, tx: Prisma.TransactionClient = this.prisma) {
    const bases: Record<AccountType, number> = {
      ASSET: 1000,
      LIABILITY: 2000,
      EQUITY: 3000,
      INCOME: 4000,
      EXPENSE: 5000,
    };

    const accounts = await tx.account.findMany({
      where: {
        businessId,
        type,
      },
      select: {
        code: true,
      },
    });

    const used = new Set(accounts.map((account) => Number(account.code)).filter(Boolean));

    let code = bases[type] + 900;

    while (used.has(code)) {
      code += 10;
    }

    return String(code);
  }

  private suggestCategory(name: string) {
    const text = name.toLowerCase();

    if (text.includes('tax') || text.includes('withholding')) return 'Tax';
    if (text.includes('salary') || text.includes('wage')) return 'Payroll';
    if (text.includes('rent')) return 'Rent';
    if (text.includes('bank')) return 'Bank';
    if (text.includes('sale')) return 'Sales';
    if (text.includes('purchase')) return 'Purchases';

    return 'General';
  }

  private isTaxSensitive(name: string) {
    const text = name.toLowerCase();

    return ['tax', 'withholding', 'salary', 'loan', 'advance income', 'sales tax'].some((word) =>
      text.includes(word),
    );
  }

  private async log(
    userId: string,
    businessId: string,
    action: string,
    entityType: string,
    entityId: string,
    afterJson: any,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const business = await tx.business.findUnique({
      where: {
        id: businessId,
      },
      select: {
        organizationId: true,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: business?.organizationId,
        businessId,
        userId,
        action,
        entityType,
        entityId,
        afterJson: JSON.parse(JSON.stringify(afterJson)) as any,
      },
    });
  }
}
