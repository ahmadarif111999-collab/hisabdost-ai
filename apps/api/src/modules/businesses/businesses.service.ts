import { importCentres, parseSelection, templatesFor } from './cost-centre-templates.util';
import { cleanTaxIdentifier, taxIdentifierErrors } from '@pakbooks/shared/tax-identifiers.cjs';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountType, Prisma, PeriodStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import { ReferenceNumbersService } from '../reference-numbers/reference-numbers.service';
import { newPostingReference } from '../../common/accounting-posting.util';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateBusinessDto } from './dto/create-business.dto';

const PROBIZ_FIRM = {
  name: 'ProBiz Consultants',
  type: 'ACCOUNTANT_FIRM' as const,
  planName: 'Partner Beta',
  clientSlotLimit: 10,
  firmUserLimit: 5,
};

const PROBIZ_PARTNERS = [
  'ahmadarif111999@gmail.com',
  'yjavaid01@gmail.com',
  'maysumzaidi2001@gmail.com',
  'asfandsajjid@gmail.com',
  'ali.awan9167@gmail.com',
];

const AHMAD_EMAIL = 'ahmadarif111999@gmail.com';

function normalizeEmail(email: string) {
  return email.toLowerCase().trim();
}

function isProBizPartner(email: string) {
  return PROBIZ_PARTNERS.includes(normalizeEmail(email));
}

function canGrantClientAccess(email: string) {
  return normalizeEmail(email) === AHMAD_EMAIL;
}

export const DEFAULT_ACCOUNTS: Array<{
  code: string;
  name: string;
  type: AccountType;
  description?: string;
  requiresReview?: boolean;
}> = [
  { code: '1000', name: 'Cash in Hand', type: 'ASSET', description: 'Physical cash held by the business.' },
  { code: '1010', name: 'Bank Account', type: 'ASSET', description: 'Main bank account. Add named bank heads later if needed.' },
  { code: '1020', name: 'JazzCash / Easypaisa / Wallet', type: 'ASSET', description: 'Digital wallet collections and payments.' },
  { code: '1100', name: 'Accounts Receivable / Customers', type: 'ASSET', description: 'Amounts customers owe to the business.' },
  { code: '1200', name: 'Inventory / Stock', type: 'ASSET', description: 'Stock value placeholder; full inventory module is future phase.' },
  { code: '1300', name: 'Advance to Supplier', type: 'ASSET', description: 'Advance payments made to vendors.' },
  { code: '1400', name: 'Security Deposit', type: 'ASSET', description: 'Rent or utility deposits.' },
  { code: '1500', name: 'Office Equipment', type: 'ASSET' },
  { code: '1600', name: 'Furniture & Fixtures', type: 'ASSET' },
  { code: '1700', name: 'Input Sales Tax', type: 'ASSET', requiresReview: true },
  { code: '1710', name: 'Withholding Tax Deducted', type: 'ASSET', requiresReview: true },
  { code: '1720', name: 'Advance Income Tax', type: 'ASSET', requiresReview: true },

  { code: '2000', name: 'Accounts Payable / Suppliers', type: 'LIABILITY', description: 'Amounts owed to vendors/suppliers.' },
  { code: '2100', name: 'Customer Advances', type: 'LIABILITY', description: 'Advance money received from customers.' },
  { code: '2200', name: 'Sales Tax Payable', type: 'LIABILITY', requiresReview: true },
  { code: '2210', name: 'Withholding Tax Payable', type: 'LIABILITY', requiresReview: true },
  { code: '2220', name: 'Salary Payable', type: 'LIABILITY', requiresReview: true },
  { code: '2300', name: 'Loan Payable', type: 'LIABILITY' },

  { code: '3000', name: 'Owner Capital', type: 'EQUITY' },
  { code: '3100', name: 'Owner Drawings', type: 'EQUITY', description: 'Cash or bank withdrawals by owner.' },
  { code: '3200', name: 'Retained Earnings', type: 'EQUITY' },

  { code: '4000', name: 'Sales - Goods', type: 'INCOME' },
  { code: '4100', name: 'Sales - Services', type: 'INCOME' },
  { code: '4200', name: 'Commission Income', type: 'INCOME' },
  { code: '4300', name: 'Other Income', type: 'INCOME' },
  { code: '4900', name: 'Sales Returns / Discounts', type: 'INCOME' },

  { code: '5000', name: 'Purchases', type: 'EXPENSE', description: 'Goods/stock bought for resale.' },
  { code: '5010', name: 'Purchase Returns', type: 'EXPENSE' },
  { code: '5020', name: 'Cost of Goods Sold', type: 'EXPENSE', description: 'Future inventory/closing-stock adjustments.' },
  { code: '5030', name: 'Packaging Cost', type: 'EXPENSE' },
  { code: '5040', name: 'Delivery / Rider Cost', type: 'EXPENSE' },
  { code: '5100', name: 'Rent Expense', type: 'EXPENSE' },
  { code: '5200', name: 'Salary Expense', type: 'EXPENSE', requiresReview: true },
  { code: '5310', name: 'Electricity Expense', type: 'EXPENSE' },
  { code: '5320', name: 'Gas Expense', type: 'EXPENSE' },
  { code: '5330', name: 'Internet / Phone Expense', type: 'EXPENSE' },
  { code: '5400', name: 'Transport Expense', type: 'EXPENSE' },
  { code: '5410', name: 'Fuel Expense', type: 'EXPENSE' },
  { code: '5500', name: 'Repair & Maintenance', type: 'EXPENSE' },
  { code: '5600', name: 'Office Expense', type: 'EXPENSE' },
  { code: '5610', name: 'Printing & Stationery', type: 'EXPENSE' },
  { code: '5700', name: 'Marketing Expense', type: 'EXPENSE' },
  { code: '5800', name: 'Software Subscription', type: 'EXPENSE' },
  { code: '5900', name: 'Bank Charges', type: 'EXPENSE' },
  { code: '6000', name: 'Professional Fee', type: 'EXPENSE' },
  { code: '6010', name: 'Legal / Tax Consultant Fee', type: 'EXPENSE', requiresReview: true },
  { code: '6100', name: 'Entertainment / Tea / Refreshment', type: 'EXPENSE' },
  { code: '6200', name: 'Cleaning Expense', type: 'EXPENSE' },
  { code: '6300', name: 'Donation / Charity', type: 'EXPENSE', requiresReview: true },
  { code: '6400', name: 'Income Tax Paid', type: 'EXPENSE', requiresReview: true },
  { code: '6999', name: 'Miscellaneous Expense', type: 'EXPENSE' },
];

@Injectable()
export class BusinessesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const firmMembership = await this.getFirmMembership(userId);

    return this.prisma.business.findMany({
      where: {
        status: 'active',
        OR: [
          ...(firmMembership ? [{ organizationId: firmMembership.organizationId }] : []),
          {
            members: {
              some: {
                userId,
                status: 'active',
              },
            },
          },
        ],
      },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            type: true,
            planName: true,
            clientSlotLimit: true,
            firmUserLimit: true,
          },
        },
        members: {
          where: {
            status: 'active',
          },
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  async create(userId: string, dto: CreateBusinessDto) {
    return this.createClientBusiness(userId, dto);
  }

  // Mandatory posting/control heads used by the existing accounting and invoice services.
  private readonly onboardingCore = ['1000','1010','1020','1100','2000','3000','3200','4000','5000','5600','6999'];
  private readonly onboardingMetrics = ['sales','purchases','expenses','profit','cashBank','receivables','payables','missingDocuments','approvals','reportRequests'];

  private async onboardingAccounts(organizationId: string, tx: Prisma.TransactionClient = this.prisma) {
    const templates = await tx.accountTemplate.findMany({ where: { organizationId, isActive: true }, orderBy: { code: 'asc' } });
    const defaults = DEFAULT_ACCOUNTS.map(a => ({ ...a, isSystem: true, isActive: true, requiresReview: a.requiresReview ?? false }));
    const defaultCodes = new Set(defaults.map(a => a.code.toLowerCase()));
    return [...defaults, ...templates.filter(a => !defaultCodes.has(a.code.toLowerCase())).map(a => ({ code: a.code, name: a.name, type: a.type, description: a.description ?? undefined, isSystem: false, isActive: true, requiresReview: a.isTaxSensitive }))];
  }

  async updateDashboardPreferences(userId: string, businessId: string, body: unknown) {
    const membership = await this.getFirmMembershipForBusiness(userId, businessId);
    if (!membership) throw new ForbiddenException('Firm access to this client is required.');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid dashboard preferences.');
    const input = body as { metrics?: unknown; accountCodes?: unknown };
    const { metrics, accountCodes } = input;
    if (!Array.isArray(metrics) || metrics.length > this.onboardingMetrics.length || !metrics.every(m => typeof m === 'string' && this.onboardingMetrics.includes(m)) ||
        !Array.isArray(accountCodes) || accountCodes.length > 500 || !accountCodes.every(c => typeof c === 'string' && c.length > 0 && c.length <= 200)) {
      throw new BadRequestException('Invalid dashboard metrics or account codes.');
    }
    const preferences = { version: 1, metrics: [...new Set<string>(metrics)], accountCodes: [...new Set<string>(accountCodes)] };
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Business" WHERE "id" = ${businessId} FOR UPDATE`;
      const activeMember = await tx.organizationMember.findFirst({ where: { organizationId: membership.organizationId, userId, status: 'active' } });
      const business = await tx.business.findFirst({ where: { id: businessId, organizationId: membership.organizationId, status: 'active' }, select: { id: true, dashboardPreferences: true } });
      if (!activeMember || !business) throw new ForbiddenException('Firm access to this client is required.');
      const accounts = await tx.account.findMany({ where: { businessId, isActive: true, code: { in: preferences.accountCodes } }, select: { code: true } });
      if (accounts.length !== preferences.accountCodes.length) throw new BadRequestException('Select active accounts belonging to this client.');
      await tx.business.update({ where: { id: businessId }, data: { dashboardPreferences: preferences } });
      await tx.auditLog.create({ data: { organizationId: membership.organizationId, businessId, userId, action: 'DASHBOARD_PREFERENCES_UPDATED', entityType: 'Business', entityId: businessId, ...(business.dashboardPreferences === null ? {} : { beforeJson: business.dashboardPreferences }), afterJson: preferences } });
      return preferences;
    });
  }

  async onboardingOptions(userId: string) {
    const membership = await this.ensureFirmUser(userId);
    const actor = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    return { costCentreTemplates: await templatesFor(this.prisma, membership.organizationId), accounts: await this.onboardingAccounts(membership.organizationId), mandatoryCodes: this.onboardingCore, dashboardMetrics: this.onboardingMetrics, canAssignOwner: !!actor && canGrantClientAccess(actor.email) };
  }

  async createClientBusiness(userId: string, dto: CreateBusinessDto, clientOwnerEmail?: string) {
    const membership = await this.ensureFirmUser(userId);
    const setup = dto.setup;
    const name = dto.name.trim();
    if (setup && !/^[a-zA-Z0-9_-]{16,100}$/.test(setup.operationId)) throw new BadRequestException('Invalid onboarding operation ID.');
    if (!name) throw new BadRequestException('Company name is required.');
    const ownerEmail = clientOwnerEmail?.trim().toLowerCase();
    // Stable exact-request receipt, scoped to the organization and submitting user.
    const fingerprint = setup ? createHash('sha256').update(JSON.stringify({ dto, ownerEmail })).digest('hex') : null;
    const references = new ReferenceNumbersService(this.prisma);
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${membership.organizationId} FOR UPDATE`;
      const organization = await tx.organization.findUniqueOrThrow({ where: { id: membership.organizationId } });
      const activeMembership = await tx.organizationMember.findFirst({ where: { organizationId: organization.id, userId, status: 'active' } });
      if (!activeMembership) throw new ForbiddenException('Firm membership is no longer active.');
      if (setup) {
        const previous = await tx.auditLog.findFirst({ where: { organizationId: organization.id, userId, action: 'CLIENT_ONBOARDING_COMPLETED', entityType: 'ClientOnboarding', entityId: setup.operationId } });
        if (previous) {
          const receipt = previous.afterJson as { fingerprint?: string } | null;
          if (receipt?.fingerprint !== fingerprint || !previous.businessId) throw new ConflictException('This onboarding attempt was already used with different details. Review the firm client list.');
          const existing = await tx.business.findFirst({ where: { id: previous.businessId, organizationId: organization.id, status: 'active' }, include: { accounts: true, complianceEvents: true, organization: true } });
          if (!existing) throw new ConflictException('The previously created client is no longer active.');
          return existing;
        }
      }
      const taxErrors = taxIdentifierErrors({ ...dto, entityType: dto.entityType || 'SOLE_PROPRIETOR', isSalesTaxRegistered: dto.isSalesTaxRegistered ?? false });
      const taxError = Object.values(taxErrors)[0];
      if (taxError) throw new BadRequestException(taxError);
      const clientCount = await tx.business.count({ where: { organizationId: organization.id, status: 'active' } });
      if (clientCount >= organization.clientSlotLimit) throw new BadRequestException(`Client slot limit reached (${clientCount}/${organization.clientSlotLimit}).`);
      let ownerId: string | undefined;
      if (ownerEmail) {
        if (setup) {
          const actor = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
          if (!actor || !canGrantClientAccess(actor.email)) throw new ForbiddenException('Only the authorized firm administrator can grant client-user access.');
        }
        const owner = await tx.user.findUnique({ where: { email: ownerEmail } });
        if (setup && !owner) throw new BadRequestException('Client owner must register first, or leave the email blank.');
        ownerId = owner?.id;
      }
      const available = setup ? await this.onboardingAccounts(organization.id, tx) : DEFAULT_ACCOUNTS.map(a => ({ ...a, isSystem: true, isActive: true, requiresReview: a.requiresReview ?? false }));
      let accounts = available;
      let earliest = 0, current = 0, month = 7, day = 1;
      let opening: Array<{ code: string; debit: number; credit: number }> = [];
      if (setup) {
        month = setup.fiscalYearStartMonth; day = setup.fiscalYearStartDay;
        if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > 31 || new Date(Date.UTC(2025, month - 1, day)).getUTCMonth() !== month - 1) throw new BadRequestException('Choose a fiscal start date valid in every year.');
        const now = new Date(); current = now.getUTCFullYear();
        if (now < new Date(Date.UTC(current, month - 1, day))) current--;
        earliest = setup.earliestFiscalYear;
        if (!Number.isInteger(earliest) || earliest > current || earliest < current - 20) throw new BadRequestException('Select the current fiscal year or up to 20 preceding years.');
        const byCode = new Map(available.map(a => [a.code, a]));
        if (new Set(setup.accountCodes).size !== setup.accountCodes.length || setup.accountCodes.some(c => !byCode.has(c))) throw new BadRequestException('Invalid or duplicate account selection.');
        const selected = new Set([...setup.accountCodes, ...this.onboardingCore]);
        accounts = available.filter(a => selected.has(a.code));
        const usedCodes = new Set(available.map(a => a.code.toLowerCase()));
        const usedNames = new Set(accounts.map(a => a.name.trim().toLowerCase()));
        for (const a of setup.additionalAccounts) {
          if (!/^[A-Za-z0-9._-]{1,20}$/.test(a.code) || !a.name.trim() || usedCodes.has(a.code.toLowerCase()) || usedNames.has(a.name.trim().toLowerCase())) throw new BadRequestException('Additional account codes and names must be distinct from the library and selected heads.');
          usedCodes.add(a.code.toLowerCase()); usedNames.add(a.name.trim().toLowerCase());
          accounts.push({ code: a.code, name: a.name.trim(), type: a.type, isSystem: false, isActive: true, requiresReview: /tax|withholding|salary/i.test(a.name) });
        }
        const map = new Map(accounts.map(a => [a.code, a]));
        if (setup.dashboardMetrics.some(m => !this.onboardingMetrics.includes(m)) || setup.dashboardAccountCodes.some(c => !map.has(c))) throw new BadRequestException('Invalid dashboard configuration.');
        const seen = new Set<string>(); let dr = 0, cr = 0;
        for (const row of setup.openingBalances) {
          const a = map.get(row.code);
          if (!a || !['ASSET','LIABILITY','EQUITY'].includes(a.type) || seen.has(row.code) || !Number.isFinite(row.debit) || !Number.isFinite(row.credit) || row.debit < 0 || row.credit < 0 || row.debit > 1e12 || row.credit > 1e12 || Math.abs(row.debit * 100 - Math.round(row.debit * 100)) > 0.001 || Math.abs(row.credit * 100 - Math.round(row.credit * 100)) > 0.001 || (row.debit > 0 && row.credit > 0)) throw new BadRequestException('Invalid opening balance account or amount. Use one side of a balance-sheet account.');
          seen.add(row.code);
          dr += Math.round(row.debit * 100); cr += Math.round(row.credit * 100);
          if (row.debit || row.credit) opening.push(row);
        }
        if (!Number.isSafeInteger(dr) || !Number.isSafeInteger(cr) || dr !== cr) throw new BadRequestException('Opening balances must balance to the paisa.');
      }
      const business = await tx.business.create({ data: {
        organizationId: organization.id, name, legalName: dto.legalName || name, businessType: dto.businessType,
        entityType: dto.entityType || 'SOLE_PROPRIETOR', city: dto.city, ntn: cleanTaxIdentifier(dto.ntn), strn: cleanTaxIdentifier(dto.strn),
        isSalesTaxRegistered: dto.isSalesTaxRegistered ?? false, isWithholdingAgent: dto.isWithholdingAgent ?? false,
        isSecpRegistered: dto.isSecpRegistered ?? false, status: 'active',
        ...(setup ? { fiscalYearStartMonth: month, fiscalYearStartDay: day, dashboardPreferences: { version: 1, metrics: [...new Set(setup.dashboardMetrics)], accountCodes: [...new Set(setup.dashboardAccountCodes)] } } : {}),
        accounts: { create: accounts },
        complianceEvents: { create: [{ title: 'Monthly bookkeeping close', authority: 'Internal', dueDate: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 5), notes: 'Review sales, purchases, expenses, receipts, receivables, payables, and send to accountant.' }] },
        ...(ownerId ? { members: { create: { userId: ownerId, role: 'CLIENT_OWNER', status: 'active' } } } : {}),
      }, include: { accounts: true, complianceEvents: true, organization: true } });
      if (setup) {
        if (setup.costCentreSelection) await importCentres(tx, organization.id, business.id, userId, parseSelection(setup.costCentreSelection));
        const accountMap = new Map(business.accounts.map(a => [a.code, a.id]));
        for (let year = earliest; year <= current; year++) {
          const startDate = new Date(Date.UTC(year, month - 1, day));
          const endDate = new Date(Date.UTC(year + 1, month - 1, day) - 1);
          const past = year < current;
          const period = await tx.accountingPeriod.create({ data: { businessId: business.id, label: `FY ${year}-${year + 1}`, startDate, endDate, status: past ? PeriodStatus.AUTO_CLOSED : PeriodStatus.OPEN, autoClosedAt: past ? new Date() : null, closedAt: past ? new Date() : null } });
          await tx.periodCloseLog.create({ data: { businessId: business.id, accountingPeriodId: period.id, performedById: userId, action: past ? 'HISTORICAL_PERIOD_CREATED' : 'PERIOD_CREATED_FOR_ENTRY_DATE', reason: 'Initial client onboarding', afterJson: { label: period.label, startDate: startDate.toISOString(), endDate: endDate.toISOString() } } });
          if (year === earliest && opening.length) {
            // Initial import only: no existing journals or opening balances can be overwritten.
            const rows = opening.map(r => ({ accountId: accountMap.get(r.code)!, debit: r.debit, credit: r.credit }));
            const narration = `Manual opening balances entered during client onboarding for ${period.label}.`;
            await tx.openingBalance.createMany({ data: rows.map(r => ({ ...r, businessId: business.id, accountingPeriodId: period.id, narration, createdById: userId })) });
            const entry = await tx.journalEntry.create({ data: { businessId: business.id, accountingPeriodId: period.id, entryDate: startDate, sourceType: 'opening_balance', sourceId: `period:${period.id}`, narration, status: 'POSTED', isSystemGenerated: false, createdById: userId, lines: { create: rows.map(r => ({ ...r, description: 'Manual opening balance' })) } } });
            await newPostingReference(tx, references, business.id, 'journal', entry.id, startDate);
            await tx.periodCloseLog.create({ data: { businessId: business.id, accountingPeriodId: period.id, performedById: userId, action: 'OPENING_BALANCES_MANUAL_POSTED', reason: 'Initial client onboarding', afterJson: { journalId: entry.id, rows } } });
            await tx.auditLog.create({ data: { organizationId: organization.id, businessId: business.id, userId, action: 'OPENING_BALANCES_MANUAL_POSTED', entityType: 'AccountingPeriod', entityId: period.id, afterJson: { journalId: entry.id, rows } } });
          }
        }
        await tx.auditLog.create({ data: { organizationId: organization.id, businessId: business.id, userId, action: 'CLIENT_ONBOARDING_COMPLETED', entityType: 'ClientOnboarding', entityId: setup.operationId, afterJson: { fingerprint, earliestFiscalYear: earliest, currentFiscalYear: current, accounts: accounts.map(a => a.code), openingRows: opening.length, dashboardMetrics: setup.dashboardMetrics, dashboardAccountCodes: setup.dashboardAccountCodes } } });
      }
      await tx.auditLog.create({ data: { organizationId: organization.id, businessId: business.id, userId, action: 'CLIENT_BUSINESS_CREATED', entityType: 'Business', entityId: business.id, afterJson: { name: business.name, slot: clientCount + 1, limit: organization.clientSlotLimit, firm: organization.name } } });
      return business;
    }, { maxWait: 5000, timeout: 20000 });
  }

  async archiveClientBusiness(userId: string, businessId: string) {
    const membership = await this.ensureFirmUser(userId);

    const business = await this.prisma.business.findFirst({
      where: {
        id: businessId,
        organizationId: membership.organizationId,
      },
      select: {
        id: true,
        name: true,
        status: true,
        organizationId: true,
      },
    });

    if (!business) {
      throw new NotFoundException('Client company not found in ProBiz Consultants.');
    }

    if (business.status !== 'active') {
      throw new BadRequestException('Client company is already archived.');
    }

    const updated = await this.prisma.business.update({
      where: {
        id: businessId,
      },
      data: {
        status: 'inactive',
      },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            type: true,
            clientSlotLimit: true,
            firmUserLimit: true,
          },
        },
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId: membership.organizationId,
        businessId,
        userId,
        action: 'CLIENT_BUSINESS_ARCHIVED',
        entityType: 'Business',
        entityId: businessId,
        beforeJson: {
          name: business.name,
          status: business.status,
        },
        afterJson: {
          name: updated.name,
          status: updated.status,
        },
      },
    });

    return {
      message: `${updated.name} has been archived.`,
      business: updated,
    };
  }

  async inviteClientUser(userId: string, businessId: string, email: string, role = 'CLIENT_OWNER') {
    await this.assertCanGrantClientUserAccess(userId, businessId);

    const normalizedEmail = normalizeEmail(email);

    const user = await this.prisma.user.findUnique({
      where: {
        email: normalizedEmail,
      },
    });

    if (!user) {
      throw new NotFoundException('Client user must register first before Ahmad can grant access.');
    }

    const membership = await this.prisma.businessMember.upsert({
      where: {
        businessId_userId: {
          businessId,
          userId: user.id,
        },
      },
      update: {
        role,
        status: 'active',
      },
      create: {
        businessId,
        userId: user.id,
        role,
        status: 'active',
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
      },
    });

    const access = await this.getUserAccessForBusiness(userId, businessId);

    await this.prisma.auditLog.create({
      data: {
        organizationId: access.business.organizationId,
        businessId,
        userId,
        action: 'CLIENT_USER_ACCESS_GRANTED',
        entityType: 'BusinessMember',
        entityId: membership.id,
        afterJson: {
          clientUserEmail: normalizedEmail,
          role,
          grantedBy: AHMAD_EMAIL,
        },
      },
    });

    return membership;
  }

  async getAccessibleBusiness(userId: string, businessId: string) {
    const access = await this.getUserAccessForBusiness(userId, businessId);
    return access.business;
  }

  // Picker and permission reads need no chart, contacts or list of other members.
  async getVoucherAccess(userId: string, businessId: string) {
    const [business, membership] = await Promise.all([
      this.prisma.business.findFirst({
        where: { id: businessId, status: 'active' },
        select: {
          organizationId: true, baseCurrency: true, isSalesTaxRegistered: true,
          members: { where: { userId, status: 'active' }, select: { role: true } },
        },
      }),
      this.prisma.organizationMember.findFirst({
        where: { userId, status: 'active', organization: { name: PROBIZ_FIRM.name, type: PROBIZ_FIRM.type } },
        orderBy: { createdAt: 'asc' }, select: { organizationId: true, role: true },
      }),
    ]);
    const firmMembership = membership?.organizationId === business?.organizationId ? membership : null;
    const clientMembership = business?.members[0] ?? null;
    if (!business || (!firmMembership && !clientMembership)) throw new ForbiddenException('Business not accessible');
    return { business, firmMembership, clientMembership };
  }

  async getUserAccessForBusiness(userId: string, businessId: string) {
    const business = await this.prisma.business.findFirst({
      where: {
        id: businessId,
        status: 'active',
      },
      include: {
        organization: true,
        accounts: {
          where: {
            isActive: true,
          },
          orderBy: {
            code: 'asc',
          },
        },
        members: {
          where: {
            status: 'active',
          },
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
              },
            },
          },
        },
      },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    const firmMembership = await this.getFirmMembershipForBusiness(userId, businessId);

    const clientMembership = await this.prisma.businessMember.findFirst({
      where: {
        businessId,
        userId,
        status: 'active',
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
      },
    });

    if (!firmMembership && !clientMembership) {
      throw new ForbiddenException('Business not accessible');
    }

    return {
      business,
      firmMembership,
      clientMembership,
    };
  }

  async ensureFirmUser(userId: string) {
    const membership = await this.getFirmMembership(userId);

    if (!membership) {
      throw new ForbiddenException('ProBiz Consultants firm access required');
    }

    return membership;
  }

  async getFirmMembership(userId: string) {
    let membership = await this.findProBizFirmMembership(userId);

    if (membership) {
      return membership;
    }

    await this.repairPartnerFirmAccess(userId);

    membership = await this.findProBizFirmMembership(userId);

    return membership;
  }

  async getFirmMembershipForBusiness(userId: string, businessId: string) {
    const firmMembership = await this.getFirmMembership(userId);

    if (!firmMembership) {
      return null;
    }

    const business = await this.prisma.business.findFirst({
      where: {
        id: businessId,
        organizationId: firmMembership.organizationId,
        status: 'active',
      },
      select: {
        id: true,
      },
    });

    if (!business) {
      return null;
    }

    return firmMembership;
  }

  async isFirmUserForBusiness(userId: string, businessId: string) {
    const membership = await this.getFirmMembershipForBusiness(userId, businessId);
    return Boolean(membership);
  }

  async ensureFirmAccountLibrary(userId: string) {
    await this.ensureFirmUser(userId);
    return this.getFirmAccountLibrary(userId);
  }

  async getFirmAccountLibrary(userId: string) {
    const membership = await this.ensureFirmUser(userId);

    return DEFAULT_ACCOUNTS.map((account) => ({
      ...account,
      organizationId: membership.organizationId,
      isSystem: true,
      isActive: true,
      requiresReview: account.requiresReview ?? false,
    }));
  }

  async copyFirmAccountsToClient(userId: string, businessId: string) {
    const access = await this.getUserAccessForBusiness(userId, businessId);

    if (!access.firmMembership) {
      throw new ForbiddenException('Only firm users can copy the firm account library to a client.');
    }

    const accounts = [];

    for (const account of DEFAULT_ACCOUNTS) {
      const saved = await this.prisma.account.upsert({
        where: {
          businessId_code: {
            businessId,
            code: account.code,
          },
        },
        update: {
          name: account.name,
          type: account.type,
          description: account.description,
          isSystem: true,
          isActive: true,
          requiresReview: account.requiresReview ?? false,
        },
        create: {
          businessId,
          code: account.code,
          name: account.name,
          type: account.type,
          description: account.description,
          isSystem: true,
          isActive: true,
          requiresReview: account.requiresReview ?? false,
        },
      });

      accounts.push(saved);
    }

    await this.prisma.auditLog.create({
      data: {
        organizationId: access.business.organizationId,
        businessId,
        userId,
        action: 'FIRM_ACCOUNT_LIBRARY_COPIED_TO_CLIENT',
        entityType: 'Business',
        entityId: businessId,
        afterJson: {
          accountsCopied: accounts.length,
        },
      },
    });

    return accounts;
  }

  private async findProBizFirmMembership(userId: string) {
    return this.prisma.organizationMember.findFirst({
      where: {
        userId,
        status: 'active',
        organization: {
          name: PROBIZ_FIRM.name,
          type: PROBIZ_FIRM.type,
        },
      },
      include: {
        organization: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  private async getOrCreateProBizFirm() {
    const existingFirm = await this.prisma.organization.findFirst({
      where: {
        name: PROBIZ_FIRM.name,
        type: PROBIZ_FIRM.type,
      },
      orderBy: {
        createdAt: 'asc',
      },
    });

    if (existingFirm) {
      return this.prisma.organization.update({
        where: {
          id: existingFirm.id,
        },
        data: {
          name: PROBIZ_FIRM.name,
          type: PROBIZ_FIRM.type,
          planName: PROBIZ_FIRM.planName,
          clientSlotLimit: PROBIZ_FIRM.clientSlotLimit,
          firmUserLimit: PROBIZ_FIRM.firmUserLimit,
        },
      });
    }

    return this.prisma.organization.create({
      data: {
        name: PROBIZ_FIRM.name,
        type: PROBIZ_FIRM.type,
        planName: PROBIZ_FIRM.planName,
        clientSlotLimit: PROBIZ_FIRM.clientSlotLimit,
        firmUserLimit: PROBIZ_FIRM.firmUserLimit,
      },
    });
  }

  private async repairPartnerFirmAccess(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        email: true,
      },
    });

    if (!user || !isProBizPartner(user.email)) {
      return null;
    }

    const firm = await this.getOrCreateProBizFirm();

    await this.prisma.organizationMember.upsert({
      where: {
        organizationId_userId: {
          organizationId: firm.id,
          userId: user.id,
        },
      },
      update: {
        role: 'FIRM_PARTNER',
        status: 'active',
      },
      create: {
        organizationId: firm.id,
        userId: user.id,
        role: 'FIRM_PARTNER',
        status: 'active',
      },
    });

    await this.prisma.organizationMember.updateMany({
      where: {
        userId: user.id,
        organizationId: {
          not: firm.id,
        },
        status: 'active',
        organization: {
          type: PROBIZ_FIRM.type,
        },
      },
      data: {
        status: 'inactive',
      },
    });

    return firm;
  }

  private async assertCanGrantClientUserAccess(userId: string, businessId: string) {
    const firmMembership = await this.getFirmMembershipForBusiness(userId, businessId);

    if (!firmMembership) {
      throw new ForbiddenException('ProBiz Consultants firm access required.');
    }

    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        email: true,
      },
    });

    if (!user || !canGrantClientAccess(user.email)) {
      throw new ForbiddenException('Only Ahmad can grant client-user access in this partner beta.');
    }
  }
}
