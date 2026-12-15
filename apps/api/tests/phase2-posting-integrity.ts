import { PartySubledgersService, pakistanToday } from '../src/modules/accounting/party-subledgers.service';
import { verifyPartySubledgers } from './phase2-party-subledgers';
import { validateTemplateRows } from '../src/modules/businesses/cost-centre-templates.util';
import { CostCentresService } from '../src/modules/businesses/cost-centres.service';
import { FirmService } from '../src/modules/firm/firm.service';
import { PartyMastersService } from '../src/modules/businesses/party-masters.service';
import { FinancialStatementsService } from '../src/modules/accounting/financial-statements.service';
import { AccountingReportingService } from '../src/modules/accounting/accounting-reporting.service';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { executePosting, journalAmounts } from '../src/common/accounting-posting.util';
import { AccountingService } from '../src/modules/accounting/accounting.service';
import { InvoicesService } from '../src/modules/invoices/invoices.service';
import { ReferenceNumbersService } from '../src/modules/reference-numbers/reference-numbers.service';
import { BusinessesService } from '../src/modules/businesses/businesses.service';
import { PeriodsService } from '../src/modules/periods/periods.service';

async function main() {
  const url = new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
  if (process.env.CI !== 'true' || url.hostname !== 'localhost' || url.port !== '5432' || url.pathname !== '/pakbooks' || url.username !== 'pakbooks') {
    throw new Error('This test runs only against the isolated CI PostgreSQL service.');
  }
  const prisma = new PrismaService();
  await prisma.$connect();
  try {
    const org = await prisma.organization.create({ data: { name: `Posting CI ${randomUUID()}` } });
    const b = await prisma.business.create({ data: { name: 'Test client A', organizationId: org.id } });
    const other = await prisma.business.create({ data: { name: 'Test client B', organizationId: org.id } });
    const user = await prisma.user.create({ data: { name: 'CI Accountant', email: `${randomUUID()}@example.invalid`, passwordHash: 'not-a-login' } });
    const now = new Date();
    const period = await prisma.accountingPeriod.create({ data: {
      businessId: b.id, label: 'Test period', startDate: new Date(now.getTime() - 86400000), endDate: new Date(now.getTime() + 86400000),
    } });
    const businesses = { getAccessibleBusiness: async (_user: string, businessId: string) => {
      assert.equal(businessId, b.id);
      return b;
    }, getUserAccessForBusiness: async (_user: string, businessId: string) => {
      assert.equal(businessId,b.id);
      return {business:b,firmMembership:{role:'FIRM_ACCOUNTANT'},clientMembership:null};
    } } as unknown as BusinessesService;
    const periods = { ensurePostingAllowed: async () => period } as unknown as PeriodsService;
    const refs = new ReferenceNumbersService(prisma);
    const accounting = new AccountingService(prisma, businesses, periods, refs);
    const invoices = new InvoicesService(prisma, businesses, periods, refs);
    const account = async (code: string, name: string, type: 'ASSET' | 'LIABILITY' | 'INCOME' | 'EXPENSE', businessId = b.id) =>
      prisma.account.create({ data: { code, name, type, businessId } });
    const cash = await account('1000', 'Cash', 'ASSET');
    const ar = await account('1100', 'Receivables', 'ASSET');
    await account('2000', 'Payables', 'LIABILITY');
    const sales = await account('4000', 'Sales', 'INCOME');
    await account('5000', 'Purchases', 'EXPENSE');
    const rent = await account('5600', 'Rent', 'EXPENSE');
    const foreign = await account('1000', 'Foreign cash', 'ASSET', other.id);
    const foreignCustomer = await prisma.customer.create({ data: { businessId: other.id, name: 'Foreign customer' } });
    const foreignVendor = await prisma.vendor.create({ data: { businessId: other.id, name: 'Foreign vendor' } });
    const foreignDoc = await prisma.document.create({ data: { businessId: other.id, fileUrl: 'ci-only', originalFilename: 'ci.pdf' } });
    const count = () => prisma.journalEntry.count({ where: { businessId: b.id } });
    const dto = { amount: 100, category: 'Rent', accountCode: rent.code, paymentMethod: 'cash' as const, operationId: randomUUID() };
    const [one, two] = await Promise.all([
      accounting.createExpense(user.id, b.id, dto),
      accounting.createExpense(user.id, b.id, dto),
    ]);
    assert.equal(one.expense.id, two.expense.id);
    assert.equal(one.entry.id, two.entry.id);
    assert.equal(one.expense.expenseNo, two.expense.expenseNo);
    assert.equal(await count(), 1);
    assert.equal(await prisma.expense.count({ where: { businessId: b.id } }), 1);
    await assert.rejects(accounting.createExpense(user.id, b.id, { ...dto, amount: 101 }));
    await accounting.createExpense(user.id, b.id, { ...dto, operationId: randomUUID() });
    assert.equal(await count(), 2);
    const invDto = { customerName: 'Test customer', items: [{ description: 'Service', quantity: 1, unitPrice: 150 }], operationId: randomUUID() };
    const [i1, i2] = await Promise.all([invoices.create(user.id, b.id, invDto), invoices.create(user.id, b.id, invDto)]);
    assert.equal(i1.id, i2.id);
    assert.equal(await prisma.invoice.count({ where: { businessId: b.id } }), 1);
    assert.equal(await count(), 3);
    const receipt = await accounting.receivePayment(user.id, b.id, { amount: 25, paymentMethod: 'cash', operationId: randomUUID() });
    const payment = await accounting.paySupplier(user.id, b.id, { amount: 25, paymentMethod: 'cash', operationId: randomUUID() });
    assert.match(receipt.payment.paymentNo, /^REC-/);
    assert.match(payment.payment.paymentNo, /^PAY-/);
    await accounting.createPurchase(user.id, b.id, { amount: 25, paymentMethod: 'cash', operationId: randomUUID() });
    await accounting.createSale(user.id, b.id, { amount: 25, paymentMethod: 'cash', operationId: randomUUID() });
    await accounting.createJournalEntry(user.id, b.id, { narration: 'CI journal', operationId: randomUUID(), lines: [
      { accountId: cash.id, debit: 10, credit: 0 }, { accountId: sales.id, debit: 0, credit: 10 },
    ] });
    const before = await count();
    await assert.rejects(accounting.receivePayment(user.id, b.id, { amount: 10, paymentMethod: 'cash', partyId: foreignCustomer.id }));
    await assert.rejects(accounting.paySupplier(user.id, b.id, { amount: 10, paymentMethod: 'cash', partyId: foreignVendor.id }));
    await assert.rejects(accounting.createExpense(user.id, b.id, { ...dto, operationId: randomUUID(), documentId: foreignDoc.id }));
    await assert.rejects(accounting.createJournalEntry(user.id, b.id, { narration: 'Foreign', lines: [
      { accountId: foreign.id, debit: 10, credit: 0 }, { accountId: sales.id, debit: 0, credit: 10 },
    ] }));
    assert.throws(() => journalAmounts([{ debit: 0, credit: 0 }, { debit: 0, credit: 0 }]));
    assert.throws(() => journalAmounts([{ debit: -10, credit: 0 }, { debit: 0, credit: -10 }]));
    assert.throws(() => journalAmounts([{ debit: 10, credit: 0 }, { debit: 0, credit: 9 }]));
    assert.throws(() => journalAmounts([{ debit: 10, credit: 10 }, { debit: 0, credit: 0 }]));
    await prisma.account.update({ where: { id: ar.id }, data: { isActive: false } });
    await assert.rejects(invoices.create(user.id, b.id, { ...invDto, operationId: randomUUID() }));
    assert.equal(await prisma.invoice.count({ where: { businessId: b.id } }), 1);
    const failKey = randomUUID();
    await assert.rejects(executePosting(prisma, b.id, user.id, 'rollback-test', { operationId: failKey }, async () => period, async tx => {
      await tx.journalEntry.create({ data: { businessId: b.id, accountingPeriodId: period.id, entryDate: now, sourceType: 'test', narration: 'must roll back' } });
      throw new Error('forced failure');
    }));
    assert.equal(await prisma.postingOperation.count({ where: { businessId: b.id, operationId: failKey } }), 0);
    assert.equal(await count(), before);
    await prisma.accountingPeriod.update({ where: { id: period.id }, data: { status: 'FINAL_CLOSED' } });
    await assert.rejects(accounting.createExpense(user.id, b.id, { ...dto, operationId: randomUUID() }));
    // A completed same-key request replays even after the period closes.
    assert.equal((await accounting.createExpense(user.id, b.id, dto)).entry.id, one.entry.id);
    assert.equal(await count(), before);
    // Period correction must retain the current period ID and every linked journal.
    const fiscalBusiness = await prisma.business.create({ data: { name: 'Fiscal correction CI', organizationId: org.id,
      fiscalYearStartMonth: now.getUTCMonth() + 1, fiscalYearStartDay: 1 } });
    const fiscalAccess = {
      getUserAccessForBusiness: async (_user: string, id: string) => {
        assert.equal(id, fiscalBusiness.id);
        return { business: await prisma.business.findUniqueOrThrow({ where: { id } }), firmMembership: { id: 'ci-firm' } };
      },
      getAccessibleBusiness: async (_user: string, id: string) => prisma.business.findUniqueOrThrow({ where: { id } }),
    } as unknown as BusinessesService;
    const fiscal = new PeriodsService(prisma, fiscalAccess);
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), 1) - 1);
    const original = await prisma.accountingPeriod.create({ data: { businessId: fiscalBusiness.id, label: 'Original FY', startDate: start, endDate: end } });
    const linked = await prisma.journalEntry.create({ data: { businessId: fiscalBusiness.id, accountingPeriodId: original.id,
      entryDate: now, sourceType: 'test', narration: 'Preserve this journal' } });
    const previousMonth = now.getUTCMonth() === 0 ? 12 : now.getUTCMonth();
    const corrected = await fiscal.updateFiscalCalendar(user.id, fiscalBusiness.id, { fiscalYearStartMonth: previousMonth, fiscalYearStartDay: 1 });
    assert.equal(corrected.currentPeriod.id, original.id);
    assert.equal(await prisma.accountingPeriod.count({ where: { businessId: fiscalBusiness.id } }), 1);
    assert.equal((await prisma.journalEntry.findUniqueOrThrow({ where: { id: linked.id } })).accountingPeriodId, original.id);
    const historical = await fiscal.createHistoricalPeriod(user.id, fiscalBusiness.id, now.getUTCFullYear() - 3);
    const repeated = await fiscal.createHistoricalPeriod(user.id, fiscalBusiness.id, now.getUTCFullYear() - 3);
    assert.equal(historical.period.id, repeated.period.id);
    assert.equal(historical.period.status, 'AUTO_CLOSED');
    // A manual opening journal must not be silently replaced by automated repair.
    const opening = await prisma.journalEntry.create({ data: { businessId: fiscalBusiness.id, accountingPeriodId: original.id,
      entryDate: corrected.currentPeriod.startDate, sourceType: 'opening_balance', sourceId: `period:${original.id}`,
      narration: 'Manual opening', isSystemGenerated: false } });
    await fiscal.repairOpeningBalances(user.id, fiscalBusiness.id, original.id, true);
    assert.equal((await prisma.journalEntry.findUniqueOrThrow({ where: { id: opening.id } })).isSystemGenerated, false);
    await assert.rejects(fiscal.updateFiscalCalendar(user.id, fiscalBusiness.id, { fiscalYearStartMonth: now.getUTCMonth() + 1, fiscalYearStartDay: 1 }));
    const conflictBusiness = await prisma.business.create({ data: { name: 'Overlap CI', organizationId: org.id } });
    const conflictAccess = { getUserAccessForBusiness: async (_user: string, id: string) => {
      assert.equal(id, conflictBusiness.id); return { business: conflictBusiness, firmMembership: { id: 'ci-firm' } };
    } } as unknown as BusinessesService;
    const conflictService = new PeriodsService(prisma, conflictAccess);
    const oldPeriod = await prisma.accountingPeriod.create({ data: { businessId: conflictBusiness.id, label: 'Old', startDate: new Date('2024-01-01T00:00:00Z'), endDate: new Date('2024-12-31T23:59:59.999Z') } });
    const later = await prisma.accountingPeriod.create({ data: { businessId: conflictBusiness.id, label: 'Later', startDate: new Date('2024-07-01T00:00:00Z'), endDate: new Date('2025-06-30T23:59:59.999Z') } });
    const keep = await prisma.journalEntry.create({ data: { businessId: conflictBusiness.id, accountingPeriodId: oldPeriod.id, entryDate: new Date('2024-02-01T00:00:00Z'), sourceType: 'test', narration: 'Keep journal' } });
    const conflict = await conflictService.calendarConflicts(user.id, conflictBusiness.id);
    assert.equal(conflict.conflicts.length, 1);
    assert.equal(conflict.periods.find(p => p.id === oldPeriod.id)?.journalCount, 1);
    await assert.rejects(conflictService.ensureCurrentPeriod(user.id, conflictBusiness.id), /overlapping periods/);
    const trim = { expectedEnd: oldPeriod.endDate.toISOString(), proposedEnd: '2024-06-30T23:59:59.999Z', reason: 'CI transition test' };
    const blocked = await prisma.journalEntry.create({ data: { businessId: conflictBusiness.id, accountingPeriodId: oldPeriod.id, entryDate: new Date('2024-08-01T00:00:00Z'), sourceType: 'test', narration: 'Must not move' } });
    await assert.rejects(conflictService.trimConflictingPeriod(user.id, conflictBusiness.id, oldPeriod.id, trim));
    assert.equal((await prisma.accountingPeriod.findUniqueOrThrow({ where: { id: oldPeriod.id } })).endDate.toISOString(), oldPeriod.endDate.toISOString());
    // Remove only the intentionally generated fixture in isolated CI, never production data.
    await prisma.journalEntry.delete({ where: { id: blocked.id } });
    await conflictService.trimConflictingPeriod(user.id, conflictBusiness.id, oldPeriod.id, trim);
    assert.equal((await conflictService.calendarConflicts(user.id, conflictBusiness.id)).conflicts.length, 0);
    assert.equal((await prisma.journalEntry.findUniqueOrThrow({ where: { id: keep.id } })).accountingPeriodId, oldPeriod.id);
    assert.equal((await prisma.accountingPeriod.findUniqueOrThrow({ where: { id: later.id } })).startDate.toISOString(), later.startDate.toISOString());
    assert.equal(await prisma.periodCloseLog.count({ where: { accountingPeriodId: oldPeriod.id, action: 'PERIOD_OVERLAP_END_TRIMMED' } }), 1);
    // ABC-style fiscal carry-forward: automatic opening journals are snapshots, not new money.
    const roll = await prisma.business.create({ data: { name: 'Carry forward CI', organizationId: org.id, fiscalYearStartMonth: 7 } });
    const rollAccess = { getAccessibleBusiness: async () => roll } as unknown as BusinessesService;
    const rollPeriods = new PeriodsService(prisma, rollAccess);
    const rollAccounting = new AccountingService(prisma, rollAccess, rollPeriods, refs);
    const rollReports = new AccountingReportingService(prisma, rollAccess);
    const rollFs = new FinancialStatementsService(prisma, rollAccess);
    const old = await prisma.accountingPeriod.create({ data: { businessId: roll.id, label: '2024-25', startDate: new Date('2024-07-01'), endDate: new Date('2025-06-30T23:59:59.999Z') } });
    const next = await prisma.accountingPeriod.create({ data: { businessId: roll.id, label: '2025-26', startDate: new Date('2025-07-01'), endDate: new Date('2026-06-30T23:59:59.999Z') } });
    const c = await account('1000', 'Cash', 'ASSET', roll.id);
    const r = await account('1100', 'Receivables', 'ASSET', roll.id);
    const rev = await account('4000', 'Sales', 'INCOME', roll.id);
    const exp = await account('5100', 'Rent', 'EXPENSE', roll.id);
    const eq = await prisma.account.create({ data: { businessId: roll.id, code: '3000', name: 'Owner Capital', type: 'EQUITY' } });
    await prisma.journalEntry.create({ data: { businessId: roll.id, accountingPeriodId: old.id, entryDate: new Date('2025-05-07'), sourceType: 'sale', narration: 'Sales', lines: { create: [{ accountId: c.id, debit: 45000 }, { accountId: r.id, debit: 65000 }, { accountId: rev.id, credit: 110000 }] } } });
    await prisma.journalEntry.create({ data: { businessId: roll.id, accountingPeriodId: old.id, entryDate: new Date('2025-05-08'), sourceType: 'expense', narration: 'Rent', lines: { create: [{ accountId: exp.id, debit: 8000 }, { accountId: c.id, credit: 8000 }] } } });
    const snapshotLines = [{ accountId: c.id, debit: 37000 }, { accountId: r.id, debit: 65000 }, { accountId: eq.id, credit: 102000 }];
    await prisma.openingBalance.createMany({ data: snapshotLines.map(line => ({ ...line, businessId: roll.id, accountingPeriodId: next.id })) });
    const snapshot = await prisma.journalEntry.create({ data: { businessId: roll.id, accountingPeriodId: next.id, entryDate: next.startDate, sourceType: 'opening_balance', sourceId: `period:${next.id}`, narration: 'Opening snapshot', isSystemGenerated: true, lines: { create: snapshotLines } }, include: { lines: true } });
    await rollPeriods.repairOpeningBalances(user.id, roll.id, next.id, true);
    const unchanged = await prisma.journalEntry.findUniqueOrThrow({ where: { id: snapshot.id }, include: { lines: true } });
    assert.deepEqual(unchanged.lines.map(line => line.id).sort(), snapshot.lines.map(line => line.id).sort());
    assert.equal((await rollAccounting.ledger(user.id, roll.id, c.id)).closingBalance, 37000);
    assert.equal((await rollAccounting.ledger(user.id, roll.id, r.id)).closingBalance, 65000);
    let fs = await rollFs.preview(user.id, roll.id, { startDate: '2025-07-01', endDate: '2025-07-01' });
    assert.equal(fs.statements.find(x => x.key === 'financial-position')!.sections[2].totals!.balanceCheck, 0);
    assert.equal(fs.statements.find(x => x.key === 'financial-position')!.sections[2].totals!.totalEquity, 102000);
    const cashSummary = fs.statements.find(x => x.key === 'cash-flows')!.sections.at(-1)!.rows;
    assert.equal(cashSummary.find(x => x.description === 'Closing cash and bank balance')!.amount, 37000);
    assert.equal(cashSummary.find(x => x.description === 'Net increase / decrease in cash')!.amount, 0);
    // Real closing journal must count in balance sheet and trial balance, but not in P&L.
    await prisma.journalEntry.create({ data: { businessId: roll.id, accountingPeriodId: old.id, entryDate: old.endDate, sourceType: 'year_end_close', narration: 'Close', isSystemGenerated: true, lines: { create: [{ accountId: rev.id, debit: 110000 }, { accountId: exp.id, credit: 8000 }, { accountId: eq.id, credit: 102000 }] } } });
    assert.equal((await rollAccounting.profitLoss(user.id, roll.id, '2024-07-01', '2025-06-30T23:59:59.999Z')).netProfit, 102000);
    const pl = await rollReports.preview(user.id, roll.id, { reportType: 'profit-loss', startDate: '2024-07-01', endDate: '2025-06-30' });
    assert.equal(pl.sections[0].totals!.netProfit, 102000);
    const tb = await rollAccounting.trialBalance(user.id, roll.id);
    assert.equal(tb.totalDebit, tb.totalCredit);
    assert.equal(tb.rows.find(row => row.id === eq.id)!.balance, 102000);
    await prisma.journalEntry.create({ data: { businessId: roll.id, accountingPeriodId: next.id, entryDate: new Date('2025-07-02'), sourceType: 'opening_balance', narration: 'Explicit manual imported opening adjustment', isSystemGenerated: false, lines: { create: [{ accountId: c.id, debit: 1000 }, { accountId: eq.id, credit: 1000 }] } } });
    assert.equal((await rollAccounting.ledger(user.id, roll.id, c.id)).closingBalance, 38000);
    assert.equal(await prisma.journalEntry.count({ where: { businessId: roll.id, id: snapshot.id } }), 1);
    // 05B: atomic onboarding and durable same-attempt retry using the existing firm boundary.
    const onboardingOrg = await prisma.organization.create({ data: { name: `Onboarding CI ${randomUUID()}`, type: 'ACCOUNTANT_FIRM' } });
    const member = await prisma.organizationMember.create({ data: { organizationId: onboardingOrg.id, userId: user.id, role: 'FIRM_PARTNER' }, include: { organization: true, user: { select: { id: true, name: true, email: true, phone: true } } } });
    const onboarding = new BusinessesService(prisma);
    onboarding.ensureFirmUser = async () => member;
    await prisma.accountTemplate.create({ data: { organizationId: onboardingOrg.id, code: '8877', name: 'Approved custom template', type: 'ASSET' } });
    const setupOpts = await onboarding.onboardingOptions(user.id);
    assert(setupOpts.accounts.some(a => a.code === '8877'));
    const fiscalStart = new Date().getUTCFullYear() - (new Date().getUTCMonth() < 6 ? 1 : 0);
    const onboardingDto = { name: 'Onboarding CI company', setup: {
      operationId: randomUUID(), fiscalYearStartMonth: 7, fiscalYearStartDay: 1, earliestFiscalYear: fiscalStart - 1,
      accountCodes: ['1000','3000','8877'], additionalAccounts: [{ code: '8878', name: 'Custom CI account', type: 'ASSET' as const }],
      openingBalances: [{ code: '1000', debit: 37000, credit: 0 }, { code: '3000', debit: 0, credit: 37000 }],
      dashboardMetrics: ['cashBank','profit'], dashboardAccountCodes: ['1000','8878'],
    } };
    await assert.rejects(onboarding.createClientBusiness(user.id, { ...onboardingDto, ntn: '123456' }), /7-digit NTN/);
    await assert.rejects(onboarding.createClientBusiness(user.id, { ...onboardingDto, entityType: 'PVT_LTD', ntn: '1234512345671' }), /7-digit NTN/);
    await assert.rejects(onboarding.createClientBusiness(user.id, { ...onboardingDto, isSalesTaxRegistered: true }), /STRN is required/);
    assert.equal(await prisma.business.count({ where: { organizationId: onboardingOrg.id } }), 0);
    const template=setupOpts.costCentreTemplates.find(t=>t.id==='manufacturing')!;
    const centreSelection={templateId:template.id,revision:template.revision,codes:['CC-001-01']};
    const validTaxDto = { ...onboardingDto, setup:{...onboardingDto.setup,costCentreSelection:centreSelection}, ntn: '0012345', strn: '0000123456789', isSalesTaxRegistered: true };
    const [created, replayed] = await Promise.all([onboarding.createClientBusiness(user.id, validTaxDto), onboarding.createClientBusiness(user.id, validTaxDto)]);
    assert.equal(created.ntn, '0012345');
    assert.equal(created.strn, '0000123456789');
    assert.equal(created.id, replayed.id);
    assert.equal(await prisma.business.count({ where: { organizationId: onboardingOrg.id } }), 1);
    const initialCentres=await prisma.costCentre.findMany({where:{businessId:created.id}});
    assert.equal(initialCentres.length,2);
    assert.equal(initialCentres.find(c=>c.code==='CC-001-01')!.parentId,initialCentres.find(c=>c.code==='CC-001')!.id);

    assert.equal(created.fiscalYearStartMonth, 7);
    assert.deepEqual(created.dashboardPreferences, { version: 1, metrics: ['cashBank','profit'], accountCodes: ['1000','8878'] });
    assert(created.accounts.some(a => a.code === '1100'));
    assert(created.accounts.some(a => a.code === '8877'));
    assert(created.accounts.some(a => a.code === '8878'));
    assert(!created.accounts.some(a => a.code === '5100'));
    const createdPeriods = await prisma.accountingPeriod.findMany({ where: { businessId: created.id }, orderBy: { startDate: 'asc' } });
    assert.equal(createdPeriods.length, 2);
    assert.equal(createdPeriods[0].status, 'AUTO_CLOSED');
    assert.equal(createdPeriods[1].status, 'OPEN');
    assert.equal(createdPeriods[0].endDate.getTime() + 1, createdPeriods[1].startDate.getTime());
    const manualOpening = await prisma.journalEntry.findFirstOrThrow({ where: { businessId: created.id, sourceType: 'opening_balance' } });
    assert.equal(manualOpening.accountingPeriodId, createdPeriods[0].id);
    assert.equal(manualOpening.isSystemGenerated, false);
    assert.equal(await prisma.openingBalance.count({ where: { businessId: created.id } }), 2);
    assert.match((await prisma.businessReference.findFirstOrThrow({ where: { businessId: created.id, entityType: 'journal', entityId: manualOpening.id } })).referenceNo, /^JE-/);
    await assert.rejects(onboarding.createClientBusiness(user.id, { ...onboardingDto, name: 'Changed retry' }));
    await assert.rejects(onboarding.createClientBusiness(user.id, { ...onboardingDto, setup: { ...onboardingDto.setup, operationId: randomUUID(), openingBalances: [{ code: '1000', debit: 1, credit: 0 }] } }));
    await assert.rejects(onboarding.createClientBusiness(user.id, { ...onboardingDto, setup: { ...onboardingDto.setup, operationId: randomUUID(), dashboardAccountCodes: ['foreign-id'] } }));
    assert.equal(await prisma.business.count({ where: { organizationId: onboardingOrg.id } }), 1);
    await assert.rejects(onboarding.createClientBusiness(user.id,{...onboardingDto,name:'Invalid template setup',setup:{...onboardingDto.setup,operationId:randomUUID(),costCentreSelection:{...centreSelection,codes:['NOT-A-CENTRE']}}}),/Unknown selected/);
    assert.equal(await prisma.business.count({where:{organizationId:onboardingOrg.id}}),1);
    const skipped = await onboarding.createClientBusiness(user.id, { ...onboardingDto, name: 'No opening balances', setup: { ...onboardingDto.setup, operationId: randomUUID(), earliestFiscalYear: fiscalStart, openingBalances: [] } });
    assert.equal(await prisma.journalEntry.count({ where: { businessId: skipped.id } }), 0);
    assert.equal(await prisma.accountingPeriod.count({ where: { businessId: skipped.id } }), 1);
    // 06: dashboard is read-only, scoped to the client, and consumes persisted preferences.
    onboarding.getFirmMembershipForBusiness = async (actorId, companyId) => actorId === user.id && companyId === created.id ? member : null;
    const dashboardAccounting = new AccountingService(prisma, onboarding, periods, refs);
    const dashboardCash = created.accounts.find(a => a.code === '1000')!;
    const dashboardIncome = created.accounts.find(a => a.code === '4000')!;
    const dashboardPurchase = created.accounts.find(a => a.code === '5000')!;
    // Isolated source-record fixtures test aggregate totals beyond the old 100-row register cap.
    const fixtureDate = new Date();
    await prisma.expense.createMany({ data: Array.from({ length: 105 }, () => ({ businessId: created.id, categoryAccountId: dashboardPurchase.id, kind: 'purchase', amount: 1, expenseDate: fixtureDate, status: 'posted' })) });
    await prisma.journalEntry.create({ data: { businessId: created.id, accountingPeriodId: createdPeriods[1].id, sourceType: 'sale', narration: 'Dashboard test sale', entryDate: fixtureDate, lines: { create: [{ accountId: dashboardCash.id, debit: 500 }, { accountId: dashboardIncome.id, credit: 500 }] } } });
    await prisma.journalEntry.create({ data: { businessId: created.id, accountingPeriodId: createdPeriods[1].id, sourceType: 'purchase', narration: 'Dashboard purchase fixture total', entryDate: fixtureDate, lines: { create: [{ accountId: dashboardPurchase.id, debit: 105 }, { accountId: dashboardCash.id, credit: 105 }] } } });
    const dashboardJournalCount = await prisma.journalEntry.count({ where: { businessId: created.id } });
    const initialDashboard = await dashboardAccounting.workspaceDashboard(user.id, created.id);
    assert.equal(initialDashboard.businessId, created.id);
    assert.equal(initialDashboard.metrics.cashBank, 37395);
    assert.equal(initialDashboard.metrics.sales, 500);
    assert.equal(initialDashboard.metrics.purchases, 105);
    assert.equal(initialDashboard.metrics.expenses, 105);
    assert.equal(initialDashboard.metrics.profit, 395);
    assert.equal(initialDashboard.accounts.find(a => a.code === '8878')?.balance, 0);
    assert.deepEqual(initialDashboard.preferences.metrics, ['cashBank','profit']);
    assert.equal(initialDashboard.series.reduce((s, m) => s + m.profit, 0), initialDashboard.metrics.profit);
    const savedDashboard = await onboarding.updateDashboardPreferences(user.id, created.id, { metrics: ['profit'], accountCodes: ['8878'] });
    assert.deepEqual(savedDashboard, { version: 1, metrics: ['profit'], accountCodes: ['8878'] });
    assert.deepEqual((await dashboardAccounting.workspaceDashboard(user.id, created.id)).preferences, savedDashboard);
    await assert.rejects(onboarding.updateDashboardPreferences(user.id, created.id, { metrics: ['unknown'], accountCodes: [] }));
    await assert.rejects(onboarding.updateDashboardPreferences(user.id, created.id, { metrics: [], accountCodes: ['foreign-id'] }));
    await assert.rejects(onboarding.updateDashboardPreferences(user.id, other.id, { metrics: [], accountCodes: [] }));
    await assert.rejects(dashboardAccounting.workspaceDashboard(user.id, other.id));
    const emptyPreferences = await onboarding.updateDashboardPreferences(user.id, created.id, { metrics: [], accountCodes: [] });
    assert.deepEqual((await dashboardAccounting.workspaceDashboard(user.id, created.id)).preferences, emptyPreferences);
    assert.equal(await prisma.journalEntry.count({ where: { businessId: created.id } }), dashboardJournalCount);
    assert.equal(await prisma.auditLog.count({ where: { businessId: created.id, action: 'DASHBOARD_PREFERENCES_UPDATED' } }), 2);
    // 07: use real membership checks, not the accounting test's stubbed access.
    const partyAccess = new BusinessesService(prisma);
    const partyMasters = new PartyMastersService(prisma, partyAccess);
    await prisma.businessMember.create({ data: { businessId: b.id, userId: user.id, role: 'CLIENT_OWNER' } });
    const staff = await prisma.user.create({ data: { name: 'CI client staff', email: `${randomUUID()}@example.invalid`, passwordHash: 'not-a-login' } });
    await prisma.businessMember.create({ data: { businessId: b.id, userId: staff.id, role: 'CLIENT_STAFF' } });
    // Reopen this isolated fixture only, after all earlier locked-period tests have completed.
    await prisma.accountingPeriod.update({ where: { id: period.id }, data: { status: 'OPEN' } });
    await prisma.account.update({ where: { id: ar.id }, data: { isActive: true } });
    const payable = await prisma.account.findUniqueOrThrow({ where: { businessId_code: { businessId: b.id, code: '2000' } } });
    const startPartyJournals = await count();
    const customerInput = { name: '  City   Traders ', code: 'C-001', contactPerson: 'Accounts team', phone: '03000000000', email: 'accounts@example.invalid', ntn: '0012345', strn: '0000123456789', isSalesTaxRegistered: true, paymentTermsDays: 30, defaultAccountId: ar.id, address: 'Test address', isActive: true };
    await assert.rejects(partyMasters.save(user.id, b.id, 'customer', { ...customerInput, ntn: '123456' }), /7-digit NTN/);
    await assert.rejects(partyMasters.save(user.id, b.id, 'vendor', { name: 'Invalid STRN', strn: '1234567' }), /13-digit federal STRN/);
    await assert.rejects(partyMasters.save(user.id, b.id, 'vendor', { name: 'Missing STRN', isSalesTaxRegistered: true }), /STRN is required/);
    const legacyTaxParty = await prisma.customer.create({ data: { businessId: b.id, name: 'Legacy tax fixture', ntn: 'legacy invalid', strn: 'old' } });
    const legacyPayload = { name: legacyTaxParty.name, code:null, contactPerson:null, phone:null, email:null, ntn:legacyTaxParty.ntn, strn:legacyTaxParty.strn, address:null, defaultAccountId:null, isSalesTaxRegistered:legacyTaxParty.isSalesTaxRegistered, paymentTermsDays:null, isActive:true, expectedUpdatedAt:legacyTaxParty.updatedAt.toISOString() };
    const preserved = await partyMasters.save(user.id,b.id,'customer',{...legacyPayload,contactPerson:'Updated only'},legacyTaxParty.id);
    assert.equal(preserved.ntn,'legacy invalid'); assert.equal(preserved.strn,'old');
    await assert.rejects(partyMasters.save(user.id,b.id,'customer',{...legacyPayload,ntn:'still invalid',expectedUpdatedAt:preserved.updatedAt.toISOString()},legacyTaxParty.id), /7-digit NTN/);
    const party = await partyMasters.save(user.id, b.id, 'customer', customerInput);
    assert.equal(party.name, 'City Traders');
    assert.equal(party.ntn, '0012345');
    assert.equal(party.paymentTermsDays, 30);
    assert.equal(party.defaultAccountId, ar.id);
    const vendor = await partyMasters.save(user.id, b.id, 'vendor', { name: 'City Traders', code: 'V-001', defaultAccountId: payable.id, paymentTermsDays: 0 });
    assert.equal(vendor.paymentTermsDays, 0);
    const directory = await partyMasters.list(user.id, b.id, 'customer');
    assert.equal(directory.canManage, true);
    assert.ok(directory.rows.some(r => r.id === party.id));
    assert.ok(!directory.rows.some(r => r.id === foreignCustomer.id));
    assert.deepEqual(directory.accounts.map(a => a.id), [ar.id]);
    assert.equal((await partyMasters.list(staff.id, b.id, 'customer')).canManage, false);
    await assert.rejects(partyMasters.save(staff.id, b.id, 'customer', { name: 'Blocked' }));
    await assert.rejects(partyMasters.list(user.id, other.id, 'customer'));
    await assert.rejects(partyMasters.save(user.id, b.id, 'customer', { ...customerInput, expectedUpdatedAt: new Date().toISOString() }, foreignCustomer.id));
    await assert.rejects(partyMasters.save(user.id, b.id, 'customer', { name: 'Foreign default', defaultAccountId: foreign.id }));
    await assert.rejects(partyMasters.save(user.id, b.id, 'customer', { name: 'Wrong control', defaultAccountId: cash.id }));
    await assert.rejects(partyMasters.save(user.id, b.id, 'vendor', { name: 'Wrong type', defaultAccountId: ar.id }));
    await assert.rejects(partyMasters.save(user.id, b.id, 'customer', { name: 'Bad terms', paymentTermsDays: -1 }));
    await assert.rejects(partyMasters.save(user.id, b.id, 'customer', { name: 'No opening balance writes', openingBalance: 10 }));
    await assert.rejects(partyMasters.save(user.id, b.id, 'customer', { name: 'city traders' }));
    await assert.rejects(partyMasters.save(user.id, b.id, 'customer', { name: 'Different', code: 'c-001' }));
    const concurrent = await Promise.allSettled([partyMasters.save(user.id,b.id,'vendor',{name:'Concurrent supplier'}), partyMasters.save(user.id,b.id,'vendor',{name:'  concurrent   supplier '})]);
    assert.equal(concurrent.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(concurrent.filter(r => r.status === 'rejected').length, 1);
    const edited = await partyMasters.save(user.id,b.id,'customer',{...customerInput, contactPerson:'Updated contact', expectedUpdatedAt:party.updatedAt.toISOString()},party.id);
    assert.equal(edited.contactPerson,'Updated contact');
    await assert.rejects(partyMasters.save(user.id,b.id,'customer',{...customerInput, expectedUpdatedAt:'2000-01-01T00:00:00.000Z'},party.id));
    const inactive = await partyMasters.save(user.id,b.id,'customer',{...customerInput, isActive:false, expectedUpdatedAt:edited.updatedAt.toISOString()},party.id);
    assert.equal(inactive.isActive,false);
    assert.equal(await count(),startPartyJournals);
    await assert.rejects(invoices.create(user.id,b.id,{...invDto,customerName:'city traders',operationId:randomUUID()}));
    await assert.rejects(accounting.createSale(user.id,b.id,{amount:10,customerName:'City Traders',operationId:randomUUID()}));
    const received = await accounting.receivePayment(user.id,b.id,{amount:10,paymentMethod:'cash',partyName:' CITY  TRADERS ',operationId:randomUUID()});
    assert.equal(received.payment.partyId,party.id);
    const reactivated = await partyMasters.save(user.id,b.id,'customer',{...customerInput, expectedUpdatedAt:inactive.updatedAt.toISOString()},party.id);
    assert.equal(reactivated.isActive,true);
    const invoice = await invoices.create(user.id,b.id,{...invDto,customerName:'city traders',operationId:randomUUID()});
    assert.equal(invoice.customerId,party.id);
    assert.equal(await prisma.customer.count({where:{businessId:b.id,name:'City Traders'}}),1);
    const linkedVendor = await accounting.createPurchase(user.id,b.id,{amount:15,paymentMethod:'cash',vendorName:'  CITY TRADERS ',operationId:randomUUID()});
    assert.equal(linkedVendor.purchase.vendorId,vendor.id);
    assert.equal(await prisma.auditLog.count({where:{businessId:b.id,entityId:party.id,action:{in:['PARTY_CREATED','PARTY_UPDATED','PARTY_DEACTIVATED','PARTY_REACTIVATED']}}}),4);
    const crossWriters = await Promise.allSettled([
      partyMasters.save(user.id,b.id,'customer',{name:'Shared creation'}),
      accounting.createSale(user.id,b.id,{amount:11,customerName:' shared   creation ',operationId:randomUUID()}),
    ]);
    assert.equal(crossWriters[1].status,'fulfilled');
    assert.equal(await prisma.customer.count({where:{businessId:b.id,name:{equals:'Shared creation',mode:'insensitive'}}}),1);
    await prisma.businessMember.create({ data:{ businessId:other.id,userId:staff.id,role:'CLIENT_OWNER' } });
    const independent = await partyMasters.save(staff.id,other.id,'customer',{name:'City Traders',code:'C-001'});
    assert.notEqual(independent.id,party.id);
    assert.ok(!(await partyMasters.list(user.id,b.id,'customer')).rows.some(row=>row.id===independent.id));
    const oldCustomer = await prisma.customer.findUniqueOrThrow({where:{id:i1.customerId!}});
    assert.equal(oldCustomer.name,'Test customer');
    assert.equal((await prisma.invoice.findUniqueOrThrow({where:{id:i1.id}})).customerId,oldCustomer.id);
    // 08: dimensions are master data, not accounting entries. Use real client permissions.
    const centres = new CostCentresService(prisma, partyAccess);
    const ordinaryCount = await count();
    const rootInput = { code: 'cc-001', name: 'Administration', description: null, parentId: null, isActive: true };
    const rootCentre = await centres.save(user.id, b.id, rootInput);
    assert.equal(rootCentre.code, 'CC-001');
    await assert.rejects(centres.save(user.id,b.id,{...rootInput,code:'CC-001'}), /already exists/);
    await assert.rejects(centres.save(staff.id,b.id,{...rootInput,code:'CC-002'}));
    const childInput = { ...rootInput, code:'CC-011', name:'Accounts', parentId:rootCentre.id };
    const childCentre = await centres.save(user.id,b.id,childInput);
    await assert.rejects(centres.save(user.id,b.id,{...rootInput,parentId:childCentre.id,expectedUpdatedAt:rootCentre.updatedAt.toISOString()},rootCentre.id), /Circular/);
    await assert.rejects(centres.save(user.id,b.id,{...rootInput,isActive:false,expectedUpdatedAt:rootCentre.updatedAt.toISOString()},rootCentre.id), /child cost centres/);
    const foreignCentre = await centres.save(staff.id,other.id,rootInput);
    await assert.rejects(centres.save(user.id,b.id,{...childInput,code:'CC-012',parentId:foreignCentre.id}));
    assert(!(await centres.list(user.id,b.id)).rows.some(row=>row.id===foreignCentre.id));
    assert.equal((await centres.list(staff.id,b.id)).canManage,false);
    assert.equal(await count(),ordinaryCount);
    // Existing account creation and approval are reused; no system account is recoded.
    const realAccounting = new AccountingService(prisma,partyAccess,periods,refs);
    await assert.rejects(realAccounting.createAccount(user.id,b.id,{name:'Wrong parent',type:'ASSET',parentAccountId:foreign.id}));
    await assert.rejects(realAccounting.createAccount(user.id,b.id,{name:'Wrong classification',type:'EXPENSE',parentAccountId:ar.id}));
    const requested = await realAccounting.createAccount(user.id,b.id,{name:'Receivables subsidiary',type:'ASSET',code:'1199',parentAccountId:ar.id});
    assert(requested.requiresFirmApproval && requested.request);
    assert.equal(requested.request.suggestedParentAccountId,ar.id);
    assert.equal(await prisma.account.count({where:{businessId:b.id,code:'1199'}}),0);
    // Explicit isolated fixture for the same firm approval boundary used in 05B.
    const approver = new BusinessesService(prisma);
    const approverMember = await prisma.organizationMember.create({data:{organizationId:org.id,userId:user.id,role:'FIRM_PARTNER'},include:{organization:true,user:{select:{id:true,name:true,email:true,phone:true}}}});
    approver.ensureFirmUser = async()=>approverMember;
    const firm = new FirmService(prisma,approver);
    await assert.rejects(firm.approveAccountHeadRequest(user.id,requested.request.id,{type:'EXPENSE'}));
    await assert.rejects(firm.approveAccountHeadRequest(user.id,requested.request.id,{code:ar.code}));
    const approvedChild = await firm.approveAccountHeadRequest(user.id,requested.request.id,{});
    assert.equal(approvedChild.account.parentAccountId,ar.id);
    assert.equal((await prisma.account.findUniqueOrThrow({where:{id:ar.id}})).name,ar.name);
    // Line-level API retains balanced amounts and stable idempotency, including dimensions.
    const dimensionJournal = { narration:'Dimension journal', operationId:randomUUID(), lines:[{accountId:cash.id,debit:12,credit:0,costCentreId:childCentre.id},{accountId:sales.id,debit:0,credit:12}] };
    await assert.rejects(accounting.createJournalEntry(user.id,b.id,{...dimensionJournal,operationId:randomUUID(),lines:[{...dimensionJournal.lines[0],costCentreId:foreignCentre.id},dimensionJournal.lines[1]]}));
    const tagged = await accounting.createJournalEntry(user.id,b.id,dimensionJournal);
    const retriedTag = await accounting.createJournalEntry(user.id,b.id,dimensionJournal);
    assert.equal(tagged.entry.id,retriedTag.entry.id);
    assert.match(tagged.entry.referenceNo,/^JE-/);
    assert.equal(await prisma.journalLine.count({where:{journalEntryId:tagged.entry.id,costCentreId:childCentre.id}}),1);
    assert.equal(await prisma.journalLine.count({where:{journalEntryId:tagged.entry.id,costCentreId:null}}),1);
    await assert.rejects(centres.save(user.id,b.id,{...childInput,parentId:null,expectedUpdatedAt:childCentre.updatedAt.toISOString()},childCentre.id), /historical allocations/);
    const disabledCentre = await centres.save(user.id,b.id,{...childInput,isActive:false,expectedUpdatedAt:childCentre.updatedAt.toISOString()},childCentre.id);
    assert.equal(disabledCentre.isActive,false);
    await assert.rejects(accounting.createJournalEntry(user.id,b.id,{...dimensionJournal,operationId:randomUUID()}), /inactive or foreign/);
    assert.equal(await prisma.journalLine.count({where:{journalEntryId:tagged.entry.id,costCentreId:childCentre.id}}),1);
    assert.equal(await count(),ordinaryCount+1);
    assert.equal(await prisma.auditLog.count({where:{businessId:b.id,entityId:childCentre.id,action:{in:['COST_CENTRE_CREATED','COST_CENTRE_DEACTIVATED']}}}),2);
    // 08 hotfix: firm-managed templates and locked, idempotent imports.
    const templateService=new CostCentresService(prisma,approver);
    const library=await templateService.library(user.id);
    const manufacturing=library.templates.find(t=>t.id==='manufacturing')!;
    const pick={templateId:manufacturing.id,revision:manufacturing.revision,codes:['CC-001-01']};
    assert.equal((await centres.previewImport(user.id,b.id,pick)).plan.length,2);
    await assert.rejects(centres.applyImport(staff.id,b.id,pick));
    const imports=await Promise.all([centres.applyImport(user.id,b.id,pick),centres.applyImport(user.id,b.id,pick)]);
    assert.equal(imports.reduce((sum,x)=>sum+x.created,0),1);
    assert.equal(await prisma.costCentre.count({where:{businessId:b.id,code:'CC-001-01'}}),1);
    assert.equal((await centres.applyImport(user.id,b.id,pick)).created,0);
    const imported=await prisma.costCentre.findFirstOrThrow({where:{businessId:b.id,code:'CC-001-01'}});
    assert.equal(imported.parentId,rootCentre.id);
    assert.throws(()=>validateTemplateRows([{code:'A',name:'A',parentCode:'B'},{code:'B',name:'B',parentCode:'A'}]),/Circular/);
    const beforeChange=await count();
    const changed=await templateService.saveTemplate(user.id,manufacturing.id,{revision:manufacturing.revision,rows:manufacturing.rows.map(r=>r.code==='CC-001-01'?{...r,name:'People Operations'}:r)});
    const editedTemplate=changed.templates.find(t=>t.id===manufacturing.id)!;
    await assert.rejects(centres.applyImport(user.id,b.id,pick),/changed/);
    const templateImportConflict={...pick,revision:editedTemplate.revision,codes:['CC-001-01','CC-005']};
    assert((await centres.previewImport(user.id,b.id,templateImportConflict)).plan.some(r=>r.action==='conflict'));
    await assert.rejects(centres.applyImport(user.id,b.id,templateImportConflict),/conflicts/);
    assert.equal(await prisma.costCentre.count({where:{businessId:b.id,code:'CC-005'}}),0);
    await assert.rejects(templateService.saveTemplate(user.id,manufacturing.id,{revision:manufacturing.revision,restore:true}),/changed/);
    assert.equal((await prisma.costCentre.findUniqueOrThrow({where:{id:imported.id}})).name,imported.name);
    assert.equal(await count(),beforeChange);
    assert.equal((await onboarding.onboardingOptions(user.id)).costCentreTemplates.find(t=>t.id===manufacturing.id)!.revision,manufacturing.revision);
    console.log('08 cost centre template import and firm isolation regression passed.');
    console.log('08 account hierarchy and cost centre regression passed.');
    console.log('07 party masters, permissions, duplicates and posting reuse regression passed.');
    console.log('06 dashboard configuration and client isolation regression passed.');
    console.log('05B client onboarding regression passed.');
    console.log('Carry-forward reporting regression passed.');
    console.log('Phase II fiscal period correction tests passed on isolated CI PostgreSQL.');
    await verifyPartySubledgers(prisma);
    // 10: actual manual vouchers share the posting engine and write validated party IDs.
    const voucherBusiness = await prisma.business.create({data:{name:'Voucher CI',organizationId:org.id}});
    const voucherPeriod = await prisma.accountingPeriod.create({data:{businessId:voucherBusiness.id,label:'Voucher test',startDate:new Date(now.getTime()-86400000),endDate:new Date(now.getTime()+86400000)}});
    const voucherCash = await account('1000','Voucher cash','ASSET',voucherBusiness.id);
    const voucherAr = await account('1100','Voucher receivables','ASSET',voucherBusiness.id);
    const voucherAp = await account('2000','Voucher payables','LIABILITY',voucherBusiness.id);
    const voucherSales = await account('4000','Voucher sales','INCOME',voucherBusiness.id);
    const voucherCustomer = await prisma.customer.create({data:{businessId:voucherBusiness.id,name:'Voucher customer'}});
    const voucherVendor = await prisma.vendor.create({data:{businessId:voucherBusiness.id,name:'Voucher vendor'}});
    const voucherCentre = await prisma.costCentre.create({data:{businessId:voucherBusiness.id,code:'V-01',name:'Voucher centre'}});
    const voucherAccess = {getUserAccessForBusiness:async (id:string,company:string)=>{assert.equal(company,voucherBusiness.id);return {business:voucherBusiness,firmMembership:id===user.id?{role:'FIRM_ACCOUNTANT'}:null,clientMembership:id===user.id?null:{role:'CLIENT_STAFF'}};}} as unknown as BusinessesService;
    const voucherAccounting = new AccountingService(prisma,voucherAccess,{ensurePostingAllowed:async()=>voucherPeriod} as unknown as PeriodsService,refs);
    const voucherDto = {narration:'Party voucher',operationId:randomUUID(),lines:[{accountId:voucherAr.id,debit:125,credit:0,partyType:'customer' as const,partyId:voucherCustomer.id,costCentreId:voucherCentre.id},{accountId:voucherSales.id,debit:0,credit:100},{accountId:voucherAp.id,debit:0,credit:25,partyType:'vendor' as const,partyId:voucherVendor.id}]};
    const voucherOptions=await voucherAccounting.journalOptions(user.id,voucherBusiness.id);
    assert(voucherOptions.canPost && voucherOptions.accounts.some(a=>a.id===voucherAr.id&&a.partyKind==='customer'));
    assert(!voucherOptions.customers.some(p=>p.id===foreignCustomer.id));
    const voucherResults=await Promise.all([voucherAccounting.createJournalEntry(user.id,voucherBusiness.id,voucherDto),voucherAccounting.createJournalEntry(user.id,voucherBusiness.id,voucherDto)]);
    assert.equal(voucherResults[0].entry.id,voucherResults[1].entry.id);
    assert.match(voucherResults[0].entry.entryNo,/^JE-/);
    const voucherLines=await prisma.journalLine.findMany({where:{journalEntryId:voucherResults[0].entry.id}});
    assert(voucherLines.some(l=>l.partyId===voucherCustomer.id&&l.costCentreId===voucherCentre.id&&l.debit.eq(125)));
    assert(voucherLines.some(l=>l.partyId===voucherVendor.id&&l.credit.eq(25)));
    const voucherSubledger=new PartySubledgersService(prisma,voucherAccess);
    const voucherCustomerReport=await voucherSubledger.read(user.id,voucherBusiness.id,'customer',voucherCustomer.id,pakistanToday());
    const voucherVendorReport=await voucherSubledger.read(user.id,voucherBusiness.id,'vendor',voucherVendor.id,pakistanToday());
    assert.equal(voucherCustomerReport.reconciliation.partyBalance,'125');
    assert.equal(voucherVendorReport.reconciliation.partyBalance,'25');
    assert.equal(voucherCustomerReport.reconciliation.unexplainedDifference,'0');
    assert.equal(voucherVendorReport.reconciliation.unexplainedDifference,'0');
    const voucherCount=()=>prisma.journalEntry.count({where:{businessId:voucherBusiness.id}});
    const invalidVoucher=(patch:Partial<typeof voucherDto.lines[number]>)=>({...voucherDto,operationId:randomUUID(),lines:[{...voucherDto.lines[0],...patch},...voucherDto.lines.slice(1)]});
    await assert.rejects(voucherAccounting.createJournalEntry(user.id,voucherBusiness.id,invalidVoucher({partyId:foreignCustomer.id})),/inactive or foreign customer/);
    await assert.rejects(voucherAccounting.createJournalEntry(user.id,voucherBusiness.id,invalidVoucher({partyType:'vendor',partyId:voucherVendor.id})),/Party type/);
    await assert.rejects(voucherAccounting.createJournalEntry(user.id,voucherBusiness.id,invalidVoucher({partyId:undefined})),/party type and party/);
    await assert.rejects(voucherAccounting.createJournalEntry(staff.id,voucherBusiness.id,{...voucherDto,operationId:randomUUID()}),/Authorized accounting access/);
    await prisma.customer.update({where:{id:voucherCustomer.id},data:{isActive:false}});
    await assert.rejects(voucherAccounting.createJournalEntry(user.id,voucherBusiness.id,{...voucherDto,operationId:randomUUID()}),/inactive or foreign customer/);
    await prisma.accountingPeriod.update({where:{id:voucherPeriod.id},data:{status:'FINAL_CLOSED'}});
    await assert.rejects(voucherAccounting.createJournalEntry(user.id,voucherBusiness.id,{narration:'Closed voucher',operationId:randomUUID(),lines:[{accountId:voucherCash.id,debit:1,credit:0},{accountId:voucherSales.id,debit:0,credit:1}]}),/no longer open/);
    assert.equal(await voucherCount(),1);
    console.log('10 journal voucher party, permission, idempotency and period checks passed.');
    // 11: use a dedicated bank child, not a name heuristic; test actual posting and replay.
    await prisma.accountingPeriod.update({where:{id:voucherPeriod.id},data:{status:'OPEN'}});
    await prisma.customer.update({where:{id:voucherCustomer.id},data:{isActive:true}});
    const treasuryRoot=await account('1010','Bank','ASSET',voucherBusiness.id);
    const treasuryChild=await prisma.account.create({data:{businessId:voucherBusiness.id,code:'1011',name:'HBL Current',type:'ASSET',parentAccountId:treasuryRoot.id}});
    const treasuryDate=now.toISOString().slice(0,10);
    const treasuryInput={voucherType:'BRV' as const,operationId:randomUUID(),date:treasuryDate,narration:'Receipt CI',amount:50,treasuryAccountId:treasuryChild.id,counterAccountId:voucherAr.id,partyId:voucherCustomer.id,counterCostCentreId:voucherCentre.id,externalReference:'BANK-TEST'};
    const treasuryResults=await Promise.all([voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,treasuryInput),voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,treasuryInput)]);
    assert.equal(treasuryResults[0].entry.id,treasuryResults[1].entry.id);
    assert.match(treasuryResults[0].payment!.paymentNo!,/^REC-/);
    assert.equal(await prisma.payment.count({where:{businessId:voucherBusiness.id}}),1);
    const treasuryLines=await prisma.journalLine.findMany({where:{journalEntryId:treasuryResults[0].entry.id}});
    assert(treasuryLines.some(l=>l.accountId===treasuryChild.id&&l.debit.eq(50)));
    assert(treasuryLines.some(l=>l.accountId===voucherAr.id&&l.credit.eq(50)&&l.partyId===voucherCustomer.id&&l.costCentreId===voucherCentre.id));
    const treasuryReport=await voucherSubledger.read(user.id,voucherBusiness.id,'customer',voucherCustomer.id,pakistanToday());
    assert.equal(treasuryReport.reconciliation.partyBalance,'75');
    const treasuryPay=await voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),voucherType:'BPV',counterAccountId:voucherAp.id,partyId:voucherVendor.id,amount:10});
    assert.match(treasuryPay.payment!.paymentNo!,/^PAY-/);
    const treasuryTransfer={...treasuryInput,operationId:randomUUID(),voucherType:'CV' as const,partyId:undefined,counterAccountId:voucherCash.id,amount:20};
    const treasuryMoved=await voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,treasuryTransfer);
    assert.equal(treasuryMoved.payment,null);
    assert.equal(treasuryMoved.entry.sourceType,'contra_transfer');
    assert.equal(await prisma.payment.count({where:{businessId:voucherBusiness.id}}),2);
    await assert.rejects(voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),treasuryAccountId:foreign.id}),/active accounts/);
    await assert.rejects(voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),partyId:foreignCustomer.id}),/active party/);
    await assert.rejects(voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryTransfer,operationId:randomUUID(),counterAccountId:treasuryChild.id}),/different accounts/);
    await assert.rejects(voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),voucherType:'CRV'}),/matching the voucher type/);
    await assert.rejects(voucherAccounting.createTreasuryVoucher(staff.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID()}),/Authorized accounting access/);
    await assert.rejects(voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),counterCostCentreId:foreignCentre.id}),/foreign cost centre/);
    await assert.rejects(voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),counterAccountId:voucherCash.id,partyId:undefined}),/contra voucher/);
    await assert.rejects(voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),partyId:undefined}),/Select a party/);
    const treasuryCashReceipt=await voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),voucherType:'CRV',treasuryAccountId:voucherCash.id,counterAccountId:voucherSales.id,partyId:undefined,amount:12});
    assert.match(treasuryCashReceipt.payment!.paymentNo!,/^REC-/);
    const treasuryExpense=await account('5600','Office expense','EXPENSE',voucherBusiness.id);
    const treasuryCashPayment=await voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID(),voucherType:'CPV',treasuryAccountId:voucherCash.id,counterAccountId:treasuryExpense.id,partyId:undefined,amount:5});
    assert.match(treasuryCashPayment.payment!.paymentNo!,/^PAY-/);
    const treasuryGL=await prisma.journalLine.groupBy({by:['accountId'],where:{journalEntry:{businessId:voucherBusiness.id},accountId:{in:[voucherCash.id,treasuryChild.id]}},_sum:{debit:true,credit:true}});
    assert.equal(treasuryGL.reduce((sum,row)=>sum+Number(row._sum.debit)-Number(row._sum.credit),0),47);
    assert.equal(await prisma.payment.count({where:{businessId:voucherBusiness.id}}),4);
    await prisma.accountingPeriod.update({where:{id:voucherPeriod.id},data:{status:'FINAL_CLOSED'}});
    await assert.rejects(voucherAccounting.createTreasuryVoucher(user.id,voucherBusiness.id,{...treasuryInput,operationId:randomUUID()}),/no longer open/);
    assert.equal(await voucherCount(),6);
    console.log('11 treasury voucher references, replay, subledger, contra and isolation checks passed.');
    console.log('Phase II posting integrity tests passed on isolated CI PostgreSQL.');
  } finally { await prisma.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
