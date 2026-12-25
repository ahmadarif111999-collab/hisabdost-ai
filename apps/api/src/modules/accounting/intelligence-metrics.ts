import { IsString, Matches, IsIn } from "class-validator";
import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { balanceJournalFilter } from "../../common/accounting-balance.util";
import { pakistanToday } from "./party-subledgers.service";
type Tx = Prisma.TransactionClient;
const Decimal = Prisma.Decimal.clone({ precision: 60 });
const iso = (date: Date) => date.toISOString().slice(0, 10);
const dayAfter = (day: string) => new Date(+new Date(day) + 86400000);

export function reviewDates(month: string, today = pakistanToday()) {
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    month < "1901-02" ||
    month > today.slice(0, 7)
  )
    throw new BadRequestException("Choose a reporting month through today.");
  const from = month + "-01";
  const [y, m] = month.split("-").map(Number);
  const ongoing =
    month === today.slice(0, 7) && today < iso(new Date(Date.UTC(y, m, 0)));
  const to = ongoing ? today : iso(new Date(Date.UTC(y, m, 0)));
  const previousFrom = iso(new Date(Date.UTC(y, m - 2, 1)));
  const previousLast = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  const previousTo = iso(
    new Date(
      Date.UTC(
        y,
        m - 2,
        ongoing ? Math.min(previousLast, Number(to.slice(8))) : previousLast,
      ),
    ),
  );
  return { from, to, previousFrom, previousTo, ongoing };
}
export type Dates = ReturnType<typeof reviewDates>;
type Balance = {
  accountId: string;
  _sum: { debit: Prisma.Decimal | null; credit: Prisma.Decimal | null };
};
type Head = { id: string; code: string; name: string; type: string };

export function explainMovements(
  accounts: Head[],
  current: Balance[],
  previous: Balance[],
) {
  const net = (list: Balance[]) =>
    new Map(
      list.map((l) => [
        l.accountId,
        new Decimal(l._sum.credit ?? 0).minus(l._sum.debit ?? 0),
      ]),
    );
  const a = net(current),
    b = net(previous);
  const zero = new Decimal(0);
  let income = zero,
    priorIncome = zero,
    expenses = zero,
    priorExpenses = zero;
  const drivers = accounts
    .flatMap((h) => {
      if (!a.has(h.id) && !b.has(h.id)) return [];
      const now = a.get(h.id) ?? zero,
        prior = b.get(h.id) ?? zero;
      const cost = h.type === "EXPENSE";
      if (cost) {
        expenses = expenses.minus(now);
        priorExpenses = priorExpenses.minus(prior);
      } else {
        income = income.plus(now);
        priorIncome = priorIncome.plus(prior);
      }
      return [
        {
          code: h.code,
          name: h.name,
          kind: cost ? "expenses" : "income",
          current: (cost ? now.neg() : now).toFixed(2),
          previous: (cost ? prior.neg() : prior).toFixed(2),
          impact: now.minus(prior).toFixed(2),
        },
      ];
    })
    .sort(
      (a, b) =>
        new Decimal(b.impact).abs().cmp(new Decimal(a.impact).abs()) ||
        a.code.localeCompare(b.code),
    );
  const compare = (n: Prisma.Decimal, p: Prisma.Decimal) => ({
    current: n.toFixed(2),
    previous: p.toFixed(2),
    change: n.minus(p).toFixed(2),
    percent: p.gt(0) ? n.minus(p).times(100).div(p).toFixed(1) : null,
  });
  return {
    profit: compare(income.minus(expenses), priorIncome.minus(priorExpenses)),
    income: compare(income, priorIncome),
    expenses: compare(expenses, priorExpenses),
    drivers,
  };
}

async function references(tx: Tx, businessId: string, ids: string[]) {
  const refs = ids.length
    ? await tx.businessReference.findMany({
        where: { businessId, entityType: "journal", entityId: { in: ids } },
        select: { entityId: true, referenceNo: true },
      })
    : [];
  return new Map(refs.map((r) => [r.entityId, r.referenceNo]));
}
export async function movements(tx: Tx, businessId: string, dates: Dates) {
  const sum = (from: string, to: string) =>
    tx.journalLine.groupBy({
      by: ["accountId"],
      where: {
        account: { businessId, type: { in: ["INCOME", "EXPENSE"] } },
        journalEntry: {
          businessId,
          ...balanceJournalFilter,
          sourceType: { not: "year_end_close" },
          entryDate: { gte: new Date(from), lt: dayAfter(to) },
        },
      },
      _sum: { debit: true, credit: true },
    });
  const current = await sum(dates.from, dates.to);
  const previous = await sum(dates.previousFrom, dates.previousTo);
  const accounts = await tx.account.findMany({
    where: {
      businessId,
      id: {
        in: [...new Set([...current, ...previous].map((x) => x.accountId))],
      },
    },
    select: { id: true, name: true, code: true, type: true },
  });
  return explainMovements(accounts, current, previous);
}

export class Evidence {
  @IsString() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month!: string;
  @IsString() @Matches(/^.{1,128}$/) code!: string;
  @IsIn(["current", "previous"]) period!: "current" | "previous";
}
export async function evidence(
  tx: Tx,
  businessId: string,
  d: Dates,
  q: Evidence,
) {
  const current = q.period === "current";
  const from = current ? d.from : d.previousFrom,
    to = current ? d.to : d.previousTo;
  const lines = await tx.journalLine.findMany({
    where: {
      account: {
        businessId,
        code: q.code,
        type: { in: ["INCOME", "EXPENSE"] },
      },
      journalEntry: {
        businessId,
        ...balanceJournalFilter,
        sourceType: { not: "year_end_close" },
        entryDate: { gte: new Date(from), lt: dayAfter(to) },
      },
    },
    select: {
      debit: true,
      credit: true,
      journalEntry: { select: { id: true, entryDate: true, narration: true } },
    },
    orderBy: [{ journalEntry: { entryDate: "desc" } }, { id: "asc" }],
    take: 51,
  });
  const shown = lines.slice(0, 50);
  const refs = await references(
    tx,
    businessId,
    shown.map((l) => l.journalEntry.id),
  );
  return {
    from,
    to,
    more: lines.length > 50,
    lines: shown.map((l) => ({
      day: iso(l.journalEntry.entryDate),
      ref: refs.get(l.journalEntry.id) ?? null,
      description: l.journalEntry.narration,
      debit: l.debit.toFixed(2),
      credit: l.credit.toFixed(2),
    })),
  };
}

// Flag exact matches for a human. Equal postings may both be valid.
type Entry = {
  id: string;
  entryDate: Date;
  lines: {
    accountId: string;
    debit: Prisma.Decimal;
    credit: Prisma.Decimal;
    partyType: string | null;
    partyId: string | null;
    costCentreId: string | null;
  }[];
};
export function repeatCandidates(entries: Entry[]) {
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    const signature = JSON.stringify([
      iso(entry.entryDate),
      entry.lines
        .map((l) =>
          JSON.stringify([
            l.accountId,
            l.debit.toString(),
            l.credit.toString(),
            l.partyType,
            l.partyId,
            l.costCentreId,
          ]),
        )
        .sort(),
    ]);
    const group = groups.get(signature) ?? [];
    group.push(entry.id);
    groups.set(signature, group);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

export async function closing(tx: Tx, businessId: string, d: Dates) {
  const range = { gte: new Date(d.from), lt: dayAfter(d.to) };
  const missing = await tx.expense.count({
    where: {
      businessId,
      expenseDate: range,
      status: "posted",
      documentId: null,
    },
  });
  const drafts = await tx.journalEntry.count({
    where: { businessId, entryDate: range, status: "DRAFT" },
  });
  const journals = await tx.journalEntry.findMany({
    where: {
      businessId,
      entryDate: range,
      status: "POSTED",
      sourceType: "manual_journal",
    },
    orderBy: [{ entryDate: "desc" }, { id: "asc" }],
    take: 301,
    select: {
      id: true,
      entryDate: true,
      lines: {
        select: {
          accountId: true,
          debit: true,
          credit: true,
          partyType: true,
          partyId: true,
          costCentreId: true,
        },
      },
    },
  });
  const checked = journals.slice(0, 300);
  const groups = repeatCandidates(checked);
  const refs = await references(tx, businessId, groups.flat());
  const rows = new Map(checked.map((e) => [e.id, e]));
  const duplicates = groups.map((ids) => {
    const first = rows.get(ids[0])!;
    return {
      day: iso(first.entryDate),
      amount: first.lines
        .reduce((n, l) => n.plus(l.debit), new Decimal(0))
        .toFixed(2),
      references: ids.map((id) => refs.get(id) ?? null),
    };
  });
  return {
    missing,
    drafts,
    duplicates,
    checked: checked.length,
    more: journals.length > 300,
  };
}
