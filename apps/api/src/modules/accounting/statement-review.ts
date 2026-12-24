import { ConflictException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { FinancialStatementsService } from "./financial-statements.service";
import type { Table, Cell } from "./report-files";

type Pack = Awaited<ReturnType<FinancialStatementsService["preview"]>>;
type Section = Pack["statements"][number]["sections"][number];
const D = Prisma.Decimal.clone({precision: 50});

function money(value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > 9999999999999.99)
    throw new ConflictException("Review the statement amounts before export.");
  return Number(new D(value).toFixed(2));
}

// Signed balances preserve contra accounts. A bank moving into overdraft
// appears in different sections for the two periods, never netted.
function compare(groups: Section[][], field: "amount" | "signedBalance"): Cell[][] {
  const rows: Cell[][] = [];
  for (const [i, section] of groups[0].entries()) {
    const accounts = new Map<string, Cell[]>();
    groups.forEach((sections, period) => {
      for (const row of sections[i].rows) {
        const key = JSON.stringify([row.code,row.account]);
        const values = accounts.get(key) || [section.title, row.code + " " + row.account, ...groups.map(()=>0)];
        values[period+2] = money(row[field]);
        accounts.set(key,values);
      }
    });
    const items = [...accounts.values()].sort((a,b)=>String(a[1]).localeCompare(String(b[1])));
    rows.push(...items);
    rows.push([section.title, "Total", ...groups.map((_,p) => money(items.reduce(
      (sum,row)=>sum.plus(row[p+2]), new D(0),
    ).toNumber()))]);
  }
  return rows;
}

function differences(pack: Pack) {
  const [position, profit, cash, equity] = pack.statements;
  const movement = equity.sections[0].totals!;
  const cashRows = cash.sections.at(-1)!.rows;
  const opening = cashRows.slice(0,-2).reduce((s,row) => s.plus(row.amount),new D(0));
  const flows = cash.sections.slice(0,3).flatMap(s=>s.rows)
    .reduce((s,row)=>s.plus(row.netMovement), new D(0));
  const result = profit.sections[2].rows.at(-1)!.amount;
  const booked = position.sections[2].rows.filter(row=>!row.unclosed)
    .reduce((s,row)=>s.plus(row.signedBalance),new D(0));
  return [
    money(position.sections[2].totals!.balanceCheck),
    money(new D(movement.openingEquity).plus(movement.creditMovement).minus(movement.debitMovement).minus(movement.closingEquity).toNumber()),
    money(booked.minus(movement.closingEquity).toNumber()),
    money(new D(result).minus(equity.sections[1].rows[0].amount).toNumber()),
    money(opening.plus(flows).minus(cashRows.at(-1)!.amount).toNumber()),
  ];
}

export function statementReview(current: Pack, prior: Pack): Table[] {
  const opening = prior.openingPosition;
  if (!opening || money(opening.sections[2].totals!.balanceCheck) !== 0)
    throw new ConflictException("Review the opening comparative position.");
  const a=differences(current), b=differences(prior);
  if ([...a,...b].some(n=>n!==0))
    throw new ConflictException("Cash, equity or profit does not reconcile. Review the period before export.");
  const dates = [current.filters.endDate,prior.filters.endDate];
  const periods = [current,prior];
  const result = periods.map(p=>money(p.statements[1].sections[2].rows.at(-1)!.amount));
  return [
    {
      title: "Reconciliation",
      columns: ["Difference",...dates],
      rows: [
        "Assets less liabilities and equity",
        "Opening equity plus credits less debits and closing balance",
        "Booked equity vs position before unclosed earnings",
        "Period result vs equity transfer summary",
        "Cash including manual openings and all flows vs closing cash",
      ].map((name,i)=>[name,a[i],b[i]]),
      note: "Each difference must be zero. Agreement of totals does not establish completeness or correct classification.",
    },
    {
      title: "Position by account",
      columns: ["Class","Account",...dates,"Opening "+prior.filters.startDate],
      rows: compare([...periods.map(p=>p.statements[0].sections),opening.sections],"signedBalance"),
      note: "Opening balances precede the first comparative day. Review retrospective adjustments and reclassifications before using this as a third statement of financial position.",
    },
    {
      title: "Performance by account",
      columns: ["Class","Account",...dates],
      rows: [
        ...compare(periods.map(p=>p.statements[1].sections.slice(0,2)),"amount"),
        ["Profit or loss","Period result",...result],
        ["Other comprehensive income","Separate allocation","Review","Review"],
        ["Total comprehensive income","Pending OCI review","Pending","Pending"],
      ],
      note: "Expense credits reduce expense. The ledger has no separate OCI allocation. Obtain supporting schedules before calculating total comprehensive income.",
    },
    {
      title: "Presentation review",
      columns: ["Area","Evidence needed before issue"],
      rows: [
        ["Framework", current.filters.startDate >= "2027-01-01"
          ? "Review IFRS 18 applicability, required profit subtotals and management-defined measures."
          : "Confirm the applicable framework and whether IFRS 18 has been adopted early."],
        ["Scope", "Confirm the reporting entity, consolidation, functional and presentation currencies, going concern and comparative periods."],
        ["Assets and liabilities", "Verify current and non-current splits from settlement rights, terms and the operating cycle. Document any liquidity presentation."],
        ["Bank balances", "Review on-demand facilities, cash management and offset rights. The pack separates overdrafts as financing."],
        ["Income and tax", "Review operating classifications, income tax, discontinued activities and material items against the posted accounts."],
        ["Other comprehensive income", "Identify amounts by nature, tax effect and potential reclassification to profit or loss. Do not assume zero."],
        ["Equity", "Reconcile distributions, contributions, reserves, unclosed earnings, ownership changes and any prior-period corrections."],
        ["Notes", "Compare both periods. Complete material policies, estimates, related parties, commitments, contingencies and subsequent events."],
      ],
      note: "Working papers for accountant review. No statutory compliance assertion.",
    },
  ];
}
