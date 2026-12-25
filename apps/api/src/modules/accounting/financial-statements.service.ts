import {bookDate} from '../../common/book-date';
import { treasuryKind } from '../../common/treasury-account.util';
import { balanceJournalFilter } from '../../common/accounting-balance.util';
import { Injectable } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { BusinessesService } from '../businesses/businesses.service';
import { PrismaService } from '../../prisma/prisma.service';
import { formatPakistanDate, formatPakistanDateTime, normalBalanceLabel } from '../../common/accounting-format.util';

type FinancialStatementFilterDto = {
  startDate?: string;
  endDate?: string;
  includeZeroBalances?: boolean;
};

type NormalizedFilter = {
  startDate: string;
  endDate: string;
  includeZeroBalances: boolean;
};

type Balance = {
  id: string; code: string; name: string; type: AccountType; bank: boolean;
  openingBalance: number; closingBalance: number; periodDebit: number; periodCredit: number;
};

type StatementColumn = {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
};

type StatementSection = {
  title: string;
  columns: StatementColumn[];
  rows: Record<string, any>[];
  totals?: Record<string, any>;
  note?: string;
};

type Statement = {
  key: string;
  title: string;
  subtitle: string;
  sections: StatementSection[];
};

@Injectable()
export class FinancialStatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  async preview(userId: string, businessId: string, dto: FinancialStatementFilterDto, includeOpening = false) {
    const business = await this.businesses.getAccessibleBusiness(userId, businessId);

    const filters = this.normalizeFilters(
      dto,
      business.fiscalYearStartMonth || 7,
      business.fiscalYearStartDay || 1,
    );

    const profitLoss = await this.statementOfProfitOrLoss(business.name, businessId, filters);
    const balances = await this.accountBalances(businessId, filters.startDate, filters.endDate);
    const financialPosition = this.statementOfFinancialPosition(business.name, filters, balances);
    // Reuse the signed balances just before the first day. Never add
    // carry-forward snapshots to posted history a second time.
    const openingPosition = includeOpening ? this.statementOfFinancialPosition(
      business.name,
      {...filters, endDate: new Date(Date.parse(filters.startDate)-86400000).toISOString().slice(0,10)},
      balances.map(b => ({...b, closingBalance:b.openingBalance})),
    ) : undefined;
    const cashFlows = await this.statementOfCashFlows(business.name, businessId, filters);
    const changesInEquity = await this.statementOfChangesInEquity(
      balances, business.name,
      businessId,
      filters,
    );
    const notes = await this.notesToFinancialStatements(business.name, businessId, filters);

    return {
      title: 'Financial Statements',
      clientName: business.name,
      generatedAt: formatPakistanDateTime(new Date()),
      timezone: 'Asia/Karachi',
      filters: {
        startDate: filters.startDate,
        startDateDisplay: formatPakistanDate(filters.startDate),
        endDate: filters.endDate,
        endDateDisplay: formatPakistanDate(filters.endDate),
        includeZeroBalances: filters.includeZeroBalances,
      },
      openingPosition,
      statements: [financialPosition, profitLoss, cashFlows, changesInEquity, notes],
    };
  }

  private async statementOfProfitOrLoss(
    clientName: string,
    businessId: string,
    filters: NormalizedFilter,
  ): Promise<Statement> {
    const lines = await this.periodLines(businessId, filters.startDate, filters.endDate, [
      AccountType.INCOME,
      AccountType.EXPENSE,
    ]);

    const grouped = new Map<
      string,
      {
        code: string;
        account: string;
        type: AccountType;
        amount: number;
      }
    >();

    for (const line of lines) {
      if (line.journalEntry.sourceType === 'year_end_close') continue;

      const key = line.accountId;
      const signed = this.signedAmount(
        line.account.type,
        Number(line.debit || 0),
        Number(line.credit || 0),
      );

      const current =
        grouped.get(key) ||
        {
          code: line.account.code,
          account: line.account.name,
          type: line.account.type,
          amount: 0,
        };

      current.amount += signed;
      grouped.set(key, current);
    }

    const incomeRows = Array.from(grouped.values())
      .filter((row) => row.type === AccountType.INCOME)
      .filter((row) => filters.includeZeroBalances || Math.abs(row.amount) >= 0.01)
      .map((row) => ({
        code: row.code,
        account: row.account,
        amount: row.amount,
      }))
      .sort((a, b) => a.code.localeCompare(b.code));

    const expenseRows = Array.from(grouped.values())
      .filter((row) => row.type === AccountType.EXPENSE)
      .filter((row) => filters.includeZeroBalances || Math.abs(row.amount) >= 0.01)
      .map((row) => ({
        code: row.code,
        account: row.account,
        // A credit balance reduces expenses, including a refund or reversal.
        amount: row.amount,
      }))
      .sort((a, b) => a.code.localeCompare(b.code));

    const totalIncome = incomeRows.reduce((sum, row) => sum + row.amount, 0);
    const totalExpenses = expenseRows.reduce((sum, row) => sum + row.amount, 0);
    const result = totalIncome - totalExpenses;
    const netSales=incomeRows.filter(row=>['4000','4100','4900'].includes(row.code)).reduce((s,r)=>s+r.amount,0);
    const costOfSales=expenseRows.filter(row=>['5000','5010','5020','5030','5040','5050'].includes(row.code)).reduce((s,r)=>s+r.amount,0);
    const incomeTax=expenseRows.filter(r=>r.code==='6400').reduce((s,r)=>s+r.amount,0);

    return {
      key: 'profit-loss',
      title: 'Statement of Profit or Loss',
      subtitle: `${clientName} — From ${formatPakistanDate(filters.startDate)} to ${formatPakistanDate(
        filters.endDate,
      )}`,
      sections: [
        {
          title: 'Revenue',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'account', label: 'Account' },
            { key: 'amount', label: 'Amount', align: 'right' },
          ],
          rows: incomeRows,
          totals: {
            totalRevenue: totalIncome,
          },
        },
        {
          title: 'Expenses',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'account', label: 'Account' },
            { key: 'amount', label: 'Amount', align: 'right' },
          ],
          rows: expenseRows,
          totals: {
            totalExpenses,
          },
        },
        {
          title: 'Profit / Loss Summary',
          note: 'Net sales use 4000, 4100 and 4900. Cost of sales uses 5000 through 5050 in steps of ten. Income tax uses 6400. Other heads are shown separately in income or expenses.',
          columns: [
            { key: 'description', label: 'Description' },
            { key: 'amount', label: 'Amount', align: 'right' },
          ],
          rows: [
            { description: 'Net sales and services', amount: netSales },
            { description: 'Cost of sales, including stock adjustments', amount: costOfSales },
            { description: 'Gross profit / loss', amount: netSales-costOfSales },
            { description: 'Other income', amount: totalIncome-netSales },
            { description: 'Other expenses before income tax', amount: totalExpenses-costOfSales-incomeTax },
            { description: 'Profit / loss before income tax', amount: result+incomeTax },
            { description: 'Income tax expense', amount: incomeTax },
            { description: result >= 0 ? 'Profit for the period' : 'Loss for the period', amount: result },
          ],
        },
      ],
    };
  }

  private statementOfFinancialPosition(
    clientName: string, filters: NormalizedFilter, balances: Balance[],
  ): Statement {
    const unclosedProfit = balances.reduce((sum, row) => sum + (row.type === 'INCOME' ? row.closingBalance : row.type === 'EXPENSE' ? -row.closingBalance : 0), 0);

    const overdrafts=balances.filter(row=>row.bank&&row.closingBalance<=-0.005);
    const assets = balances
      .filter((row) => row.type === AccountType.ASSET && !overdrafts.includes(row))
      .filter((row) => filters.includeZeroBalances || Math.abs(row.closingBalance) >= 0.01)
      .map((row) => ({
        code: row.code,
        account: row.name,
        amount: Math.abs(row.closingBalance),
        side: normalBalanceLabel(row.type, row.closingBalance),
        signedBalance: row.closingBalance,
      }));

    const liabilities = balances
      .filter((row) => row.type === AccountType.LIABILITY)
      .filter((row) => filters.includeZeroBalances || Math.abs(row.closingBalance) >= 0.01)
      .map((row) => ({
        code: row.code,
        account: row.name,
        amount: Math.abs(row.closingBalance),
        side: normalBalanceLabel(row.type, row.closingBalance),
        signedBalance: row.closingBalance,
      }));

    // Present each borrowing separately. No evidence of an offset arrangement
    // or on-demand cash-management facility exists in the account master.
    for (const row of overdrafts) liabilities.push({
      code:row.code,account:'Bank overdraft · '+row.name,amount:-row.closingBalance,
      side:normalBalanceLabel(AccountType.LIABILITY,-row.closingBalance),signedBalance:-row.closingBalance,
    });
    const equity: Array<{code:string; account:string; amount:number; side:string; signedBalance:number; unclosed?:boolean}> = balances
      .filter((row) => row.type === AccountType.EQUITY)
      .filter((row) => filters.includeZeroBalances || Math.abs(row.closingBalance) >= 0.01)
      .map((row) => ({
        code: row.code,
        account: row.name,
        amount: Math.abs(row.closingBalance),
        side: normalBalanceLabel(row.type, row.closingBalance),
        signedBalance: row.closingBalance,
      }));

    if (Math.abs(unclosedProfit) >= 0.01) {
      equity.push({
        code: 'PL',
        unclosed: true,
        account: unclosedProfit >= 0 ? 'Unclosed profit' : 'Unclosed loss',
        amount: Math.abs(unclosedProfit),
        side: unclosedProfit >= 0 ? 'Credit' : 'Debit',
        signedBalance: unclosedProfit,
      });
    }

    const totalAssets = assets.reduce((sum, row) => sum + row.signedBalance, 0);
    const totalLiabilities = liabilities.reduce((sum, row) => sum + row.signedBalance, 0);
    const totalEquity = equity.reduce((sum, row) => sum + row.signedBalance, 0);
    const balanceCheck = Math.round((totalAssets - totalLiabilities - totalEquity) * 100) / 100;

    return {
      key: 'financial-position',
      title: 'Statement of Financial Position',
      subtitle: `${clientName} — As at ${formatPakistanDate(filters.endDate)}`,
      sections: [
        {
          title: 'Assets',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'account', label: 'Account' },
            { key: 'amount', label: 'Amount', align: 'right' },
            { key: 'side', label: 'Side' },
          ],
          rows: assets,
          totals: {
            totalAssets,
          },
        },
        {
          title: 'Liabilities',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'account', label: 'Account' },
            { key: 'amount', label: 'Amount', align: 'right' },
            { key: 'side', label: 'Side' },
          ],
          rows: liabilities,
          totals: {
            totalLiabilities,
          },
        },
        {
          title: 'Equity',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'account', label: 'Account' },
            { key: 'amount', label: 'Amount', align: 'right' },
            { key: 'side', label: 'Side' },
          ],
          rows: equity,
          totals: {
            totalEquity,
            liabilitiesPlusEquity: totalLiabilities + totalEquity,
            balanceCheck,
          },
          note:
            'Equity includes any cumulative profit or loss not yet transferred by a posted closing journal. System carry-forward snapshots are excluded.',
        },
      ],
    };
  }

  private async statementOfCashFlows(
    clientName: string,
    businessId: string,
    filters: NormalizedFilter,
  ): Promise<Statement> {
    const cashAccounts = await this.cashAccounts(businessId);
    const cashAccountIds = new Set(cashAccounts.map((account) => account.id));

    const banks=cashAccounts.filter(a=>treasuryKind(cashAccounts,a.id)==='bank').map(a=>a.id);
    const balances=await this.prisma.journalLine.groupBy({
      by:['accountId'],_sum:{debit:true,credit:true},where:{
        accountId:{in:[...cashAccountIds]},
        journalEntry:{businessId,...balanceJournalFilter,entryDate:{lt:new Date(filters.startDate)}}
      }
    });
    const opening=new Map<string,number>(balances.map(l=>[l.accountId,Number(l._sum.debit||0)-Number(l._sum.credit||0)]));
    const borrowing=(book:Map<string,number>)=>banks.reduce((sum,id)=>sum+Math.max(0,-(book.get(id)||0)),0);
    const openingCash=[...opening.values()].reduce((a,b)=>a+b,0)+borrowing(opening);

    const entries = await this.prisma.journalEntry.findMany({
      where: {
        businessId,
        ...balanceJournalFilter,
        entryDate: {
          gte: new Date(filters.startDate),
          lte: this.endOfDay(filters.endDate),
        },
      },
      include: {
        lines: {
          include: {
            account: true,
          },
        },
      },
    });

    entries.sort((a, b) => {
      const dateA = new Date(a.entryDate).getTime();
      const dateB = new Date(b.entryDate).getTime();
      if (dateA !== dateB) return dateA - dateB;
      return a.id.localeCompare(b.id);
    });

    const withOpenings=new Map(opening),closing=new Map(opening);
    for(const entry of entries)for(const line of entry.lines){
      if(!cashAccountIds.has(line.accountId))continue;
      const value=Number(line.debit)-Number(line.credit);
      closing.set(line.accountId,(closing.get(line.accountId)||0)+value);
      if(entry.sourceType==='opening_balance')withOpenings.set(line.accountId,(withOpenings.get(line.accountId)||0)+value);
    }
    const creditChange=borrowing(closing)-borrowing(withOpenings);
    const manualOpeningCash = borrowing(withOpenings)-borrowing(opening)+entries.filter(entry => entry.sourceType === 'opening_balance')
      .flatMap(entry => entry.lines).filter(line => cashAccountIds.has(line.accountId))
      .reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0);
    const rows = entries.filter(entry => entry.sourceType !== 'opening_balance')
      .map((entry) => {
        const cashMovement = entry.lines
          .filter((line) => cashAccountIds.has(line.accountId))
          .reduce((sum, line) => sum + Number(line.debit || 0) - Number(line.credit || 0), 0);

        if (Math.abs(cashMovement) < 0.01) return null;

        const nonCashAccounts = entry.lines
          .filter((line) => !cashAccountIds.has(line.accountId))
          .map((line) => line.account);

        return {
          date: formatPakistanDate(entry.entryDate),
          activity: (({customer_payment:'Customer receipt',supplier_payment:'Supplier payment',expense:'Operating expense',purchase:'Supplier purchase',contra_transfer:'Treasury transfer'} as Record<string,string>)[entry.sourceType] || 'Cash movement') + ' · ' + entry.narration,
          category: this.classifyCashFlow(entry.sourceType, nonCashAccounts),
          cashInflow: cashMovement > 0 ? cashMovement : 0,
          cashOutflow: cashMovement < 0 ? Math.abs(cashMovement) : 0,
          netMovement: cashMovement,
        };
      })
      .filter(Boolean) as Record<string, any>[];

    if(Math.abs(creditChange)>=0.005)rows.push({
      activity:creditChange>0?'Increase in bank overdraft financing':'Repayment of bank overdraft financing',
      category:'Financing',date:formatPakistanDate(filters.endDate),cashInflow:Math.max(creditChange,0),
      cashOutflow:Math.max(-creditChange,0),netMovement:creditChange,
    });
    const operatingRows = rows.filter((row) => row.category === 'Operating');
    const investingRows = rows.filter((row) => row.category === 'Investing');
    const financingRows = rows.filter((row) => row.category === 'Financing');

    const operatingNet = operatingRows.reduce((sum, row) => sum + row.netMovement, 0);
    const investingNet = investingRows.reduce((sum, row) => sum + row.netMovement, 0);
    const financingNet = financingRows.reduce((sum, row) => sum + row.netMovement, 0);
    const netIncrease = operatingNet + investingNet + financingNet;
    const closingCash = openingCash + manualOpeningCash + netIncrease;
    const controlCash=[...closing.values()].reduce((a,b)=>a+b,0)+borrowing(closing);
    if(Math.abs(controlCash-closingCash)>=0.005)throw new Error('Cash movements do not reconcile with closing balances.');

    const columns: StatementColumn[] = [
      { key: 'date', label: 'Date' },
      { key: 'activity', label: 'Activity' },
      { key: 'cashInflow', label: 'Cash Inflow', align: 'right' },
      { key: 'cashOutflow', label: 'Cash Outflow', align: 'right' },
      { key: 'netMovement', label: 'Net Movement', align: 'right' },
    ];

    return {
      key: 'cash-flows',
      title: 'Statement of Cash Flows',
      subtitle: `${clientName} — From ${formatPakistanDate(filters.startDate)} to ${formatPakistanDate(
        filters.endDate,
      )}`,
      sections: [
        {
          title: 'Operating Activities',
          columns,
          rows: operatingRows,
          totals: {
            netCashFromOperatingActivities: operatingNet,
          },
        },
        {
          title: 'Investing Activities',
          columns,
          rows: investingRows,
          totals: {
            netCashFromInvestingActivities: investingNet,
          },
        },
        {
          title: 'Financing Activities',
          columns,
          rows: financingRows,
          totals: {
            netCashFromFinancingActivities: financingNet,
          },
        },
        {
          title: 'Cash and Cash Equivalents Summary',
          columns: [
            { key: 'description', label: 'Description' },
            { key: 'amount', label: 'Amount', align: 'right' },
          ],
          rows: [
            { description: 'Opening cash and bank balance', amount: openingCash },
            ...(Math.abs(manualOpeningCash) >= 0.01 ? [{ description: 'Manual opening balances entered during period (not cash flows)', amount: manualOpeningCash }] : []),
            { description: 'Net increase / decrease in cash', amount: netIncrease },
            { description: 'Closing cash and bank balance', amount: closingCash },
          ],
        },
      ],
    };
  }

  private async statementOfChangesInEquity(
    balances: Balance[],
    clientName: string,
    businessId: string,
    filters: NormalizedFilter,
  ): Promise<Statement> {
    const rows = [];
    for (const account of balances) {
      if (account.type !== AccountType.EQUITY) continue;
      const opening = account.openingBalance;
      const movement = {debit:account.periodDebit, credit:account.periodCredit};
      const closing = account.closingBalance;

      if (
        filters.includeZeroBalances ||
        Math.abs(opening) >= 0.01 ||
        Math.abs(movement.debit) >= 0.01 ||
        Math.abs(movement.credit) >= 0.01 ||
        Math.abs(closing) >= 0.01
      ) {
        rows.push({
          code: account.code,
          account: account.name,
          openingBalance: opening,
          debitMovement: movement.debit,
          creditMovement: movement.credit,
          closingBalance: closing,
          side: normalBalanceLabel(account.type, closing),
        });
      }
    }

    const unclosed=(key:'openingBalance'|'closingBalance')=>Math.round(balances.reduce((sum,r)=>sum+(r.type==='INCOME'?r[key]:r.type==='EXPENSE'?-r[key]:0),0)*100)/100;
    const opening=unclosed('openingBalance'),closing=unclosed('closingBalance');
    if(opening||closing||filters.includeZeroBalances) rows.push({
      code:'PL',account:'Unclosed profit / loss',openingBalance:opening,
      debitMovement:Math.max(0,opening-closing),creditMovement:Math.max(0,closing-opening),
      closingBalance:closing,side:normalBalanceLabel(AccountType.EQUITY,closing),
    });
    const profitLossTotals = await this.profitLossTotals(businessId, filters.startDate, filters.endDate);

    return {
      key: 'changes-in-equity',
      title: 'Statement of Changes in Equity',
      subtitle: `${clientName} — From ${formatPakistanDate(filters.startDate)} to ${formatPakistanDate(
        filters.endDate,
      )}`,
      sections: [
        {
          title: 'Equity Account Movement',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'account', label: 'Equity Account' },
            { key: 'openingBalance', label: 'Opening', align: 'right' },
            { key: 'debitMovement', label: 'Debit Movement', align: 'right' },
            { key: 'creditMovement', label: 'Credit Movement', align: 'right' },
            { key: 'closingBalance', label: 'Closing', align: 'right' },
            { key: 'side', label: 'Side' },
          ],
          rows,
          totals: {
            openingEquity: rows.reduce((sum, row) => sum + row.openingBalance, 0),
            debitMovement: rows.reduce((sum, row) => sum + row.debitMovement, 0),
            creditMovement: rows.reduce((sum, row) => sum + row.creditMovement, 0),
            closingEquity: rows.reduce((sum, row) => sum + row.closingBalance, 0),
          },
        },
        {
          title: 'Profit / Loss Transfer Summary',
          columns: [
            { key: 'description', label: 'Description' },
            { key: 'amount', label: 'Amount', align: 'right' },
          ],
          rows: [
            { description: 'Profit / loss for the period before year-end close', amount: profitLossTotals.netProfit },
          ],
          note:
            'The PL row shows the net change in unclosed results. As the closing journal transfers profit to capital or retained earnings, the unclosed balance falls by the same amount.',
        },
      ],
    };
  }

  private async notesToFinancialStatements(
    clientName: string,
    businessId: string,
    filters: NormalizedFilter,
  ): Promise<Statement> {
    const accounts = await this.prisma.account.findMany({
      where: {
        businessId,
      },
      orderBy: {
        code: 'asc',
      },
    });

    const taxAccounts = accounts.filter((account) =>
      /tax|withholding|advance income|sales tax|income tax/i.test(account.name),
    );

    const cashAccounts = accounts.filter((account) => account.type==='ASSET'&&(this.isCashAccount(account)||treasuryKind(accounts,account.id)));
    const ppeAccounts = accounts.filter((account) =>
      /fixed asset|property|plant|equipment|vehicle|furniture|computer|machinery/i.test(account.name),
    );

    const noteRows = [
      {
        noteNo: '1',
        title: 'Basis of preparation',
        description:
          'These financial statements use posted journal history. Automatically generated opening balances are carry-forward snapshots, not additional ledger movements.',
      },
      {
        noteNo: '2',
        title: 'Reporting period',
        description: `The reporting period is from ${formatPakistanDate(filters.startDate)} to ${formatPakistanDate(
          filters.endDate,
        )}.`,
      },
      {
        noteNo: '3',
        title: 'Revenue recognition',
        description:
          'Revenue is presented from income accounts posted during the selected reporting period, excluding year-end closing entries.',
      },
      {
        noteNo: '4',
        title: 'Expense recognition',
        description:
          'Expenses are presented from expense accounts posted during the selected reporting period, excluding year-end closing entries.',
      },
      {
        noteNo: '5',
        title: 'Cash and bank',
        description: cashAccounts.length
          ? `Cash and bank balances include: ${cashAccounts.map((account) => `${account.code} ${account.name}`).join(', ')}.`
          : 'No cash or bank accounts were identified from the chart of accounts.',
      },
      {
        noteNo: '6',
        title: 'Property and equipment',
        description: ppeAccounts.length
          ? `Property/equipment related accounts identified: ${ppeAccounts
              .map((account) => `${account.code} ${account.name}`)
              .join(', ')}.`
          : 'No property/equipment accounts were identified from the chart of accounts.',
      },
      {
        noteNo: '7',
        title: 'Tax-sensitive accounts',
        description: taxAccounts.length
          ? `Tax-sensitive accounts include: ${taxAccounts
              .map((account) => `${account.code} ${account.name}`)
              .join(', ')}.`
          : 'No tax-sensitive accounts were identified from the chart of accounts.',
      },
      {
        noteNo: '8',
        title: 'Overdraft policy',
        description:'Credit balances under bank head 1010 are presented separately as borrowings. Changes are financing flows. Review on-demand facilities integral to cash management and any offset rights with the firm.',
      },
      {
        noteNo: '9',
        title: 'System limitation',
        description:
          'These are beta financial statements. Accountant review is required before sharing with clients, banks, tax authorities, or regulators.',
      },
    ];

    return {
      key: 'notes',
      title: 'Notes to the Financial Statements',
      subtitle: `${clientName} — For the period ended ${formatPakistanDate(filters.endDate)}`,
      sections: [
        {
          title: 'Notes',
          columns: [
            { key: 'noteNo', label: 'Note' },
            { key: 'title', label: 'Title' },
            { key: 'description', label: 'Description' },
          ],
          rows: noteRows,
        },
      ],
    };
  }

  private async accountBalances(businessId: string, startDate: string, endDate: string) {
    const accounts = await this.prisma.account.findMany({
      where: {
        businessId,
      },
      orderBy: {
        code: 'asc',
      },
    });

    const aggregate = (entryDate: {lt: Date} | {gte: Date; lte: Date}) =>
      this.prisma.journalLine.groupBy({
        by: ['accountId'],
        where: {account:{businessId}, journalEntry:{businessId,...balanceJournalFilter,entryDate}},
        _sum: {debit:true, credit:true},
      });
    const start = new Date(startDate);
    const [opening, movement] = await Promise.all([
      aggregate({lt:start}), aggregate({gte:start,lte:this.endOfDay(endDate)}),
    ]);
    const before = new Map(opening.map(row=>[row.accountId,row._sum]));
    const within = new Map(movement.map(row=>[row.accountId,row._sum]));
    return accounts.map(({id,code,name,type}) => {
      const prior=before.get(id), period=within.get(id);
      const openingBalance=this.signedAmount(type,Number(prior?.debit || 0),Number(prior?.credit || 0));
      const periodDebit=Number(period?.debit || 0), periodCredit=Number(period?.credit || 0);
      return {
        id,code,name,type,bank:treasuryKind(accounts,id)==='bank',
        openingBalance,periodDebit,periodCredit,
        closingBalance: openingBalance+this.signedAmount(type,periodDebit,periodCredit),
      };
    });
  }

  private async periodLines(
    businessId: string,
    startDate: string,
    endDate: string,
    types: AccountType[],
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
          businessId,
          ...balanceJournalFilter,
          entryDate: {
            gte: new Date(startDate),
            lte: this.endOfDay(endDate),
          },
        },
      },
      include: {
        account: true,
        journalEntry: true,
      },
    });
  }

  private async profitLossTotals(businessId: string, startDate: string, endDate: string) {
    const lines = await this.periodLines(businessId, startDate, endDate, [
      AccountType.INCOME,
      AccountType.EXPENSE,
    ]);

    let totalIncome = 0;
    let totalExpenses = 0;

    for (const line of lines) {
      if (line.journalEntry.sourceType === 'year_end_close') continue;

      const amount = this.signedAmount(
        line.account.type,
        Number(line.debit || 0),
        Number(line.credit || 0),
      );

      if (line.account.type === AccountType.INCOME) {
        totalIncome += amount;
      }

      if (line.account.type === AccountType.EXPENSE) {
        totalExpenses += amount;
      }
    }

    return {
      totalIncome,
      totalExpenses,
      netProfit: totalIncome - totalExpenses,
    };
  }

  private async hasYearEndClose(businessId: string, startDate: string, endDate: string) {
    const count = await this.prisma.journalEntry.count({
      where: {
        businessId,
        status: 'POSTED',
        sourceType: 'year_end_close',
        entryDate: {
          gte: new Date(startDate),
          lte: this.endOfDay(endDate),
        },
      },
    });

    return count > 0;
  }

  private async cashAccounts(businessId: string) {
    const accounts = await this.prisma.account.findMany({
      where: {
        businessId,
        type: AccountType.ASSET,
      },
      orderBy: {
        code: 'asc',
      },
    });

    return accounts.filter((account) => account.type==='ASSET'&&(this.isCashAccount(account)||treasuryKind(accounts,account.id)));
  }

  private isCashAccount(account: { code: string; name: string }) {
    return (
      ['1000', '1010', '1020'].includes(account.code) ||
      /cash|bank|wallet|easypaisa|jazzcash/i.test(account.name)
    );
  }

  private classifyCashFlow(
    sourceType: string,
    nonCashAccounts: Array<{ name: string; type: AccountType }>,
  ) {
    const text = `${sourceType} ${nonCashAccounts.map((account) => account.name).join(' ')}`;

    if (/fixed asset|property|plant|equipment|vehicle|furniture|computer|machinery/i.test(text)) {
      return 'Investing';
    }

    if (/loan|capital|equity|drawing|dividend|owner|share/i.test(text)) {
      return 'Financing';
    }

    return 'Operating';
  }

  private normalizeFilters(
    dto: FinancialStatementFilterDto,
    fiscalYearStartMonth: number,
    fiscalYearStartDay: number,
  ): NormalizedFilter {
    const today = bookDate();
    const defaultRange = this.periodRangeForDate(today, fiscalYearStartMonth, fiscalYearStartDay);

    return {
      startDate: dto.startDate || defaultRange.startDate.toISOString().slice(0, 10),
      endDate: dto.endDate || today.toISOString().slice(0, 10),
      includeZeroBalances: dto.includeZeroBalances ?? false,
    };
  }

  private periodRangeForDate(date: Date, fiscalYearStartMonth: number, fiscalYearStartDay: number) {
    const current = this.startOfUtcDate(date);

    let start = this.safeUtcDate(
      current.getUTCFullYear(),
      fiscalYearStartMonth,
      fiscalYearStartDay,
    );

    if (current < start) {
      start = this.safeUtcDate(
        current.getUTCFullYear() - 1,
        fiscalYearStartMonth,
        fiscalYearStartDay,
      );
    }

    const nextStart = this.safeUtcDate(
      start.getUTCFullYear() + 1,
      fiscalYearStartMonth,
      fiscalYearStartDay,
    );

    return {
      startDate: start,
      endDate: new Date(nextStart.getTime() - 1),
    };
  }

  private safeUtcDate(year: number, month: number, day: number) {
    const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const safeDay = Math.min(day, lastDayOfMonth);

    return new Date(Date.UTC(year, month - 1, safeDay, 0, 0, 0, 0));
  }

  private startOfUtcDate(date: Date) {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }

  private signedAmount(type: AccountType, debit: number, credit: number) {
    if (type === AccountType.ASSET || type === AccountType.EXPENSE) {
      return debit - credit;
    }

    return credit - debit;
  }

  private endOfDay(value: string) {
    const date = new Date(value);
    date.setUTCHours(23, 59, 59, 999);
    return date;
  }
}
