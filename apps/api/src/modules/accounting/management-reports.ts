import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";
import { createHash } from "node:crypto";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { balanceJournalFilter } from "../../common/accounting-balance.util";
import { newPostingReference } from "../../common/accounting-posting.util";
import { PrismaService } from "../../prisma/prisma.service";
import { BusinessesService } from "../businesses/businesses.service";
import { ReferenceNumbersService } from "../reference-numbers/reference-numbers.service";
import {
  PartySubledgersService,
  pakistanToday,
  ageBucket,
} from "./party-subledgers.service";
import { assertCompanyReportView } from "../../common/auth/report-access";
import { FinancialStatementsService } from "./financial-statements.service";
import { ReportApprovalService } from "./report-approval.service";
import { renderFile, Report, Table, Cell, withTotals } from "./report-files";

import { statementReview } from "./statement-review";
import { maturitySchedule } from "./maturity";

import {movements,closing,reviewDates} from './intelligence-metrics';
const types = {
  workpapers: "Monthly working papers",
  receivables: "Receivable ageing",
  payables: "Payable ageing",
  centres: "Cost centres",
  ledger: "Account ledger",
  statements: "Financial statements",
};
type Kind = keyof typeof types;
class Filter {
  @IsIn(Object.keys(types)) kind!: Kind;
  @IsString() to!: string;
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() @MaxLength(100) filter?: string;
  @IsOptional() @IsIn(["management", "ifrs"]) basis?: string;
  @IsOptional() @IsString() @MaxLength(40000) maturity?: string;
  @IsOptional() @IsIn(["xlsx", "pdf", "csv"]) format?: string;
  @IsOptional() @IsString() @MaxLength(100) approval?: string;
}
type Tx = Prisma.TransactionClient;
const D = Prisma.Decimal.clone({ precision: 60 });
function num(v: Prisma.Decimal | string | number) {
  const n = new D(v);
  if (!n.isFinite() || n.abs().gt("9999999999999.99") || n.decimalPlaces() > 2)
    throw new ConflictException(
      "Review precision before reporting this balance.",
    );
  return Number(n.toFixed(2));
}
function date(s: string) {
  const d = new Date(s);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(+d) ||
    d.toISOString().slice(0, 10) !== s ||
    s < "1901-01-01" ||
    s > pakistanToday()
  )
    throw new BadRequestException(
      "Choose a valid reporting date through today.",
    );
  return d;
}
function priorYear(s: string) {
  const y = Number(s.slice(0, 4)) - 1,
    m = Number(s.slice(5, 7)),
    d = Number(s.slice(8));
  return new Date(
    Date.UTC(y, m - 1, Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate())),
  )
    .toISOString()
    .slice(0, 10);
}
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const age = (k: string) => k === "receivables" || k === "payables";
@Injectable()
export class ManagementReports {
  constructor(
    private db: PrismaService,
    private businesses: BusinessesService,
    private parties: PartySubledgersService,
    private approvals: ReportApprovalService,
    private refs: ReferenceNumbersService,
  ) {}
  async access(userId: string, businessId: string) {
    const a = await this.businesses.getVoucherAccess(userId, businessId);
    const permission = await this.db.reportPermission.findUnique({
      where: { businessId },
    });
    const role = a.clientMembership?.role;
    const view =
      role === "CLIENT_OWNER"
        ? (permission?.allowClientOwnerViewReports ?? true)
        : role === "CLIENT_MANAGER"
          ? (permission?.allowClientManagerViewReports ?? true)
          : role === "CLIENT_STAFF"
            ? permission?.allowClientStaffViewReports
            : false;
    // A saved denial for a company role takes precedence over analysis grants.
    if (!a.firmMembership && permission && role && ["CLIENT_OWNER","CLIENT_MANAGER","CLIENT_STAFF","CLIENT_ASSIGNED"].includes(role)) {
      assertCompanyReportView(role === "CLIENT_ASSIGNED" ? "CLIENT_STAFF" : role, permission);
    }
    const extras = a.clientMembership?.extraAccess || [];
    if (!a.firmMembership && !view && !extras.includes('ANALYSIS') && !extras.includes('ANALYSIS_EXPORT'))
      throw new ForbiddenException("The firm has not granted report access.");
    const { name, organizationId, baseCurrency } = a.business;
    return {
      name, organizationId, baseCurrency,
      firm: !!a.firmMembership,
      direct: this.approvals.canDirectExport(a, permission) || extras.includes('ANALYSIS_EXPORT'),
    };
  }
  private async ageing(tx: Tx, businessId: string, d: Filter) {
    const s = await this.parties.snapshot(
      tx,
      businessId,
      d.kind === "receivables" ? "customer" : "vendor",
      date(d.to),
    );
    if (s.reconciliation.issues.length)
      throw new ConflictException(
        "Control accounts have exceptions. Review the party subledger.",
      );
    const rows = s.rows.filter((p) => !d.filter || p.id === d.filter);
    if (d.filter && !rows.length)
      throw new BadRequestException("Select a party in this company.");
    const buckets = ["current", "1-30", "31-60", "61-90", "90+", "unknown"];
    const summary = withTotals({
      title: "Party summary",
      columns: [
        "Name",
        "Code",
        "Current",
        "1–30",
        "31–60",
        "61–90",
        "Over 90",
        "Unknown due",
        "Open",
        "Advances",
        "Net",
      ],
      sum: range(2, 10),
      rows: rows.map((p) => [
        p.name,
        p.code || "",
        ...buckets.map((b) => num(p.ageing[b])),
        num(p.outstanding),
        num(p.unallocated),
        num(p.balance),
      ]),
    });
    const detail = withTotals({
      title: "Open items",
      columns: [
        "Party",
        "Reference",
        "Journal",
        "Date",
        "Due",
        "Basis",
        "Bucket",
        "Open",
        "Advance",
        "Net",
      ],
      sum: [7, 8, 9],
      rows: rows.flatMap((p) =>
        (s.byParty.get(p.id) || [])
          .filter((i) => i.remaining.gt(0))
          .map((i) => [
            p.name,
            i.reference || "",
            i.journalReference || "",
            i.date,
            i.dueDate || "",
            i.dueBasis,
            i.value.lt(0) ? "Advance" : ageBucket(i.dueDate, date(d.to)),
            i.value.gt(0) ? num(i.remaining) : 0,
            i.value.lt(0) ? num(i.remaining) : 0,
            num(i.value.gt(0) ? i.remaining : i.remaining.negated()),
          ]),
      ),
    });
    if (summary.total?.[10] !== detail.total?.[9])
      throw new ConflictException("Party details do not match the summary.");
    const rec = s.reconciliation;
    const unmatched = withTotals({
      title: "Unassigned",
      columns: ["Date", "Reference", "Account", "Narration", "Net"],
      sum: [4],
      rows: s.unassigned.map((i) => [
        i.date,
        i.reference || "",
        i.accountCode + " " + i.accountName,
        i.narration,
        num(i.value),
      ]),
    });
    const reconcile: Table = {
      title: "Company control",
      columns: ["Reconciliation", "Balance"],
      rows: [
        ["All parties", num(rec.partyBalance)],
        ["Unassigned", num(rec.unassignedBalance)],
        ["General ledger", num(rec.glBalance)],
        ["Unexplained difference", num(rec.unexplainedDifference)],
      ],
      note: "The control reconciliation and unassigned lines always cover the whole company. Party filters apply to summary and detail.",
    };
    return {
      options: s.rows.map((p) => ({
        id: p.id,
        label: p.name + " " + (p.code || ""),
      })),
      tables: [summary, detail, unmatched, reconcile],
    };
  }
  private async movements(tx: Tx, businessId: string, d: Filter) {
    const ledger = d.kind === "ledger",
      start = date(d.from!),
      end = new Date(+date(d.to) + 86400000);
    const accounts = await tx.account.findMany({
        where: { businessId },
        orderBy: { code: "asc" },
      }),
      centres = await tx.costCentre.findMany({
        where: { businessId },
        orderBy: { code: "asc" },
      });
    const options = (ledger ? accounts : centres).map((v) => ({
      id: v.id,
      label: v.code + " · " + v.name,
    }));
    if (!ledger) options.push({ id: "none", label: "Unassigned" });
    if (d.filter && !options.some((o) => o.id === d.filter))
      throw new BadRequestException("Invalid account or centre.");
    const where: Prisma.JournalLineWhereInput = {
      journalEntry: {
        businessId,
        ...balanceJournalFilter,
        entryDate: { gte: start, lt: end },
      },
      account: { businessId },
      ...(ledger && d.filter ? { accountId: d.filter } : {}),
    };
    const lines = await tx.journalLine.findMany({
      where,
      include: { journalEntry: true, account: true },
      orderBy: [
        { journalEntry: { entryDate: "asc" } },
        { journalEntry: { createdAt: "asc" } },
        { id: "asc" },
      ],
    });
    const links = await tx.businessReference.findMany({
      where: {
        businessId,
        entityType: "journal",
        referenceDate: { gte: start, lt: end },
      },
    });
    const refs = new Map(links.map((r) => [r.entityId, r.referenceNo]));
    const converted = (l: (typeof lines)[number]) => [
      l.journalEntry.entryDate.toISOString().slice(0, 10),
      refs.get(l.journalEntry.id) || "Historical",
      l.account.code + " " + l.account.name,
      l.description || l.journalEntry.narration,
    ];
    if (ledger) {
      const opening = await tx.journalLine.groupBy({
        by: ["accountId"],
        where: {
          account: { businessId },
          journalEntry: {
            businessId,
            ...balanceJournalFilter,
            entryDate: { lt: start },
          },
        },
        _sum: { debit: true, credit: true },
      });
      const openings = new Map(
        opening.map((r) => [
          r.accountId,
          new D(r._sum.debit || 0).minus(r._sum.credit || 0),
        ]),
      );
      const movements = new Map<string, typeof lines>();
      for (const line of lines) {
        const a = movements.get(line.accountId) || [];
        a.push(line);
        movements.set(line.accountId, a);
      }
      const detail: Cell[][] = [],
        summary: Cell[][] = [];
      for (const a of accounts.filter((a) => !d.filter || a.id === d.filter)) {
        let balance = openings.get(a.id) || new D(0),
          dr = new D(0),
          cr = new D(0);
        const prior = num(balance),
          account = a.code + " " + a.name;
        detail.push([d.from!, "", account, "Opening", 0, 0, prior]);
        for (const l of movements.get(a.id) || []) {
          dr = dr.plus(l.debit);
          cr = cr.plus(l.credit);
          balance = balance.plus(l.debit).minus(l.credit);
          detail.push([
            ...converted(l),
            num(l.debit),
            num(l.credit),
            num(balance),
          ]);
        }
        detail.push([d.to, "", account, "Closing", 0, 0, num(balance)]);
        summary.push([account, prior, num(dr), num(cr), num(balance)]);
      }
      return {
        options,
        tables: [
          withTotals({
            title: "Account balances",
            columns: ["Account", "Opening", "Debit", "Credit", "Closing"],
            rows: summary,
            sum: [1, 2, 3, 4],
            note: "Balances are signed. Debit is positive and credit is negative.",
          }),
          withTotals({
            title: "Ledger entries",
            columns: [
              "Date",
              "Journal",
              "Account",
              "Description",
              "Debit",
              "Credit",
              "Running",
            ],
            rows: detail,
            sum: [4, 5],
          }),
        ],
      };
    }
    const byId = new Map(centres.map((c) => [c.id, c]));
    function path(id: string | null) {
      let label = "";
      const seen = new Set<string>();
      while (id) {
        const c = byId.get(id);
        if (!c || seen.has(id))
          throw new ConflictException("Review cost centre hierarchy.");
        seen.add(id);
        label = c.code + " " + c.name + (label ? " / " + label : "");
        id = c.parentId;
      }
      return label || "Unassigned";
    }
    const groups = new Map<
        string,
        { dr: Prisma.Decimal; cr: Prisma.Decimal }
      >(),
      detail: Cell[][] = [];
    let dr = new D(0),
      cr = new D(0);
    const chosen = new Set<string>();
    if (d.filter && d.filter !== "none") {
      chosen.add(d.filter);
      let more = true;
      while (more) {
        more = false;
        for (const c of centres)
          if (c.parentId && chosen.has(c.parentId) && !chosen.has(c.id)) {
            chosen.add(c.id);
            more = true;
          }
      }
    }
    for (const l of lines) {
      const name = path(l.costCentreId);
      if (
        d.filter === "none"
          ? !!l.costCentreId
          : chosen.size && !chosen.has(l.costCentreId || "")
      )
        continue;
      const g = groups.get(l.costCentreId || "") || {
        dr: new D(0),
        cr: new D(0),
      };
      g.dr = g.dr.plus(l.debit);
      g.cr = g.cr.plus(l.credit);
      groups.set(l.costCentreId || "", g);
      dr = dr.plus(l.debit);
      cr = cr.plus(l.credit);
      detail.push([
        name,
        ...converted(l),
        num(l.debit),
        num(l.credit),
        num(new D(l.debit).minus(l.credit)),
      ]);
    }
    const gl = await tx.journalLine.aggregate({
      where: {
        ...where,
        ...(d.filter
          ? {
              costCentreId:
                d.filter === "none"
                  ? null
                  : {
                      in: [...chosen],
                    },
            }
          : {}),
      },
      _sum: { debit: true, credit: true },
    });
    if (!dr.eq(gl._sum.debit || 0) || !cr.eq(gl._sum.credit || 0))
      throw new ConflictException(
        "Cost centres do not reconcile to the ledger.",
      );
    return {
      options,
      tables: [
        withTotals({
          title: "Centre groups",
          columns: ["Hierarchy", "Debit", "Credit", "Net"],
          sum: [1, 2, 3],
          rows: Array.from(groups, ([key, g]) => [
            path(key || null),
            num(g.dr),
            num(g.cr),
            num(g.dr.minus(g.cr)),
          ]),
          note: "Each line appears once. Parent filters include descendants. Debits and credits agree with the filtered general ledger.",
        }),
        withTotals({
          title: "Centre entries",
          columns: [
            "Hierarchy",
            "Date",
            "Journal",
            "Account",
            "Description",
            "Debit",
            "Credit",
            "Net",
          ],
          rows: detail,
          sum: [5, 6, 7],
        }),
      ],
    };
  }
  private async statements(
    tx: Tx,
    userId: string,
    businessId: string,
    d: Filter,
  ) {
    const service = new FinancialStatementsService(
      tx as PrismaService,
      this.businesses,
    );
    const tables: Table[] = [];
    const framework =
      d.basis === "ifrs" ? "IFRS-style review" : "Management review";
    const comparable = await service.preview(userId, businessId, {
      startDate: priorYear(d.from!),
      endDate: priorYear(d.to),
    }, d.basis === "ifrs");
    const current = await service.preview(userId, businessId, {
      startDate: d.from,
      endDate: d.to,
    });
    function keyAmounts(pack: typeof current) {
      const [position, profit, cash] = pack.statements;
      const equity = position.sections[2].totals!;
      if (equity.balanceCheck !== 0)
        throw new ConflictException(
          "The balance sheet does not reconcile. Review the journal history.",
        );
      return [
        position.sections[0].totals!.totalAssets,
        position.sections[1].totals!.totalLiabilities,
        equity.totalEquity,
        equity.balanceCheck,
        profit.sections[0].totals!.totalRevenue,
        profit.sections[1].totals!.totalExpenses,
        profit.sections[2].rows.at(-1)!.amount,
        ...cash.sections
          .slice(0, 3)
          .map((x) => x.rows.reduce((n, r) => n + r.netMovement, 0)),
        cash.sections.at(-1)!.rows.at(-1)!.amount,
      ].map((v) => num(new D(v).toFixed(2)));
    }
    const a = keyAmounts(current),
      b = keyAmounts(comparable);
    tables.push({
      title: "Comparatives",
      columns: ["Measure", d.to, priorYear(d.to), "Change"],
      rows: [
        "Assets",
        "Liabilities",
        "Equity",
        "Balance check",
        "Revenue",
        "Expenses",
        "Period result",
        "Net operating cash",
        "Net investing cash",
        "Net financing cash",
        "Closing cash",
      ].map((name, i) => [name, a[i], b[i], num(new D(a[i]).minus(b[i]))]),
      note:
        framework +
        " · Prior range " +
        priorYear(d.from!) +
        " to " +
        priorYear(d.to) +
        ". Accountant review required. No compliance certification.",
    });
    if (d.basis === "ifrs") {
      tables.push(...statementReview(current, comparable));
    }
    for (const pack of [current, comparable]) {
      for (const statement of pack.statements) {
        if (d.basis !== "ifrs" && statement.key === "notes") continue;
        const rows: Cell[][] = [];
        for (const section of statement.sections) {
          for (const r of section.rows) {
            const parts = section.columns
              .filter((c) => c.align !== "right")
              .map((c) => String(r[c.key] ?? ""))
              .filter(Boolean);
            const numbers = section.columns.filter((c) => c.align === "right");
            if (!numbers.length)
              rows.push([section.title, parts.join(" · "), "", ""]);
            for (const c of numbers)
              rows.push([
                section.title,
                parts.join(" · "),
                c.label,
                num(new D(r[c.key] || 0).toFixed(2)),
              ]);
          }
          for (const [k, v] of Object.entries(section.totals || {}))
            if (typeof v === "number")
              rows.push([
                section.title,
                k.replace(/([A-Z])/g, " $1"),
                "Total",
                num(new D(v).toFixed(2)),
              ]);
        }
        tables.push({
          title: (pack === current ? "Current " : "Prior ") + statement.key,
          columns: ["Section", "Description", "Measure", "Amount"],
          rows,
          note: statement.subtitle,
        });
      }
    }
    return { options: [] as { id: string; label: string }[], tables };
  }
  private async papers(tx:Tx,businessId:string,d:Filter){
    if(d.filter||d.basis==='ifrs'||d.from!==d.to.slice(0,7)+'-01')throw new BadRequestException('Choose a month from its first day.');
    const dates=reviewDates(d.to.slice(0,7),d.to);
    const summary=await movements(tx,businessId,dates);
    const checks=await closing(tx,businessId,dates);
    const side=async(kind:'customer'|'vendor')=>{
      const s=await this.parties.snapshot(tx,businessId,kind,date(d.to)),r=s.reconciliation;
      return [kind==='customer'?'Receivables':'Payables',num(r.glBalance),num(r.partyBalance),num(r.unassignedBalance),num(r.unexplainedDifference),r.unassignedCount,r.issues.length];
    };
    const tables:Table[]=[
      {title:'Profit comparison',columns:['Measure','Prior','Current','Movement'],rows:[
        ...[summary.income,summary.expenses,summary.profit].map((v,i)=>[['Income','Expenses','Net profit'][i],num(v.previous),num(v.current),num(v.change)])],
        note:'Prior period '+dates.previousFrom+' to '+dates.previousTo+'. Posted movements exclude system carry-forwards and year-end closing transfers.'},
      {title:'Profit by account',columns:['Code','Account','Prior','Current','Profit effect'],rows:summary.drivers.map(v=>[v.code,v.name,num(v.previous),num(v.current),num(v.impact)])},
      {title:'Party control accounts',columns:['Control','Ledger','Assigned','Unassigned','Gap','Unassigned lines','Issues'],rows:[await side('customer'),await side('vendor')],note:'Review any unassigned lines even if the gap is zero.'},
      {title:'Month-end checklist',columns:['Check','Count'],rows:[['Missing evidence',checks.missing],['Draft journals',checks.drafts],['Manual journals tested',checks.checked],['Possible duplicate groups',checks.duplicates.length]],note:checks.more?'Limited to the latest 300 posted manual journals. Review remaining entries separately.':'Investigate possible duplicates before any correction.'},
      {title:'Candidate pairs and groups',columns:['Date','Amount','Reference'],rows:checks.duplicates.flatMap(g=>g.references.map(ref=>[g.day,num(g.amount),ref??'Unnumbered']))}
    ];
    return {options:[] as {id:string;label:string}[],tables};
  }
  async view(userId: string, businessId: string, d: Filter) {
    const access = await this.access(userId, businessId);
    if (d.maturity !== undefined &&
      (!access.firm || !access.direct || d.kind !== "statements" || d.basis !== "ifrs" || d.approval))
      throw new ForbiddenException("Only a direct firm export may use a classification worksheet.");
    if (!Object.hasOwn(types, d.kind))
      throw new BadRequestException("Select a report.");
    const end = date(d.to),
      start = age(d.kind) ? end : date(d.from || "");
    if (start > end) throw new BadRequestException("Check the period dates.");
    const { options, tables } = await this.db.$transaction(
      (tx) =>
        d.kind==="workpapers" ? this.papers(tx,businessId,d) : age(d.kind)
          ? this.ageing(tx, businessId, d)
          : d.kind === "statements"
            ? this.statements(tx, userId, businessId, d)
            : this.movements(tx, businessId, d),
      { isolationLevel: "RepeatableRead", timeout: 30000 },
    );
    if (d.kind === "statements" && d.filter)
      throw new BadRequestException("Select a complete statement pack.");
    let maturityKey: string | undefined;
    if (d.kind === "statements" && d.basis === "ifrs") {
      const position = tables.find(t => t.title === "Position by account")!;
      const schedule = maturitySchedule(businessId,d.from!,d.to,position,d.maturity);
      if (access.firm && access.direct) maturityKey = schedule.key;
      tables.splice(tables.indexOf(position)+1,0,schedule.totals,schedule.detail);
    }
    const report: Report = {
      company: access.name,
      currency: access.baseCurrency,
      title: types[d.kind],
      period:
        (age(d.kind) ? "As of " : d.from + " to ") +
        d.to +
        (d.filter ? " · " + options.find((o) => o.id === d.filter)?.label : ""),
      tables,
    };
    return {
      businessId,
      firm: access.firm,
      direct: access.direct,
      maturityKey,
      options,
      report,
    };
  }
  async requests(userId: string, businessId: string) {
    const a = await this.access(userId, businessId);
    const requests = await this.db.reportExportRequest.findMany({
      where: {
        businessId,
        reportType: { startsWith: "analysis-" },
        ...(a.firm ? {} : { requestedById: userId }),
      },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        status: true,
        reportType: true,
        format: true,
        filtersJson: true,
        requestedBy: { select: { name: true } },
      },
    });
    const refs = await this.db.businessReference.findMany({
      where: {
        businessId,
        entityType: "report_request",
        entityId: { in: requests.map((r) => r.id) },
      },
    });
    return requests.map((r) => ({
      ...r,
      reference: refs.find((v) => v.entityId === r.id)?.referenceNo,
    }));
  }
  async file(userId: string, businessId: string, d: Filter, request: boolean) {
    const a = await this.access(userId, businessId);
    const format = d.format || "xlsx",
      reportType = "analysis-" + d.kind;
    if (!request && !d.approval && !a.direct) throw new ForbiddenException('An approved export is required.');
    const view = await this.view(userId, businessId, d);
    const filters = {
      kind: d.kind,
      format,
      from: age(d.kind) ? d.to : d.from!,
      to: d.to,
      filter: d.filter || "",
      basis: d.basis || "management",
      ...(d.kind==="workpapers"?{snapshot:createHash("sha256").update(JSON.stringify(view.report)).digest("hex")} : {}),
      ...(d.maturity ? {maturityHash: createHash("sha256").update(d.maturity).digest("hex")} : {}),
    };
    const hash = createHash("sha256")
      .update(JSON.stringify(filters))
      .digest("hex");
    const common = {
      businessId,
      organizationId: a.organizationId,
      reportType,
      format,
      dateFrom: date(filters.from),
      dateTo: date(d.to),
    };
    const filtersJson = { ...filters, hash, label: view.report.period };
    if (request) {
      if (a.direct) throw new BadRequestException("Use direct export.");
      return this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${userId}),hashtext(${hash}))`;
        const previous = await tx.reportExportRequest.findFirst({
          where: {
            ...common,
            requestedById: userId,
            status: "pending",
            filtersJson: { path: ["hash"], equals: hash },
          },
        });
        if (previous)
          throw new ConflictException(
            "An identical request is already pending.",
          );
        const row = await tx.reportExportRequest.create({
          data: {
            ...common,
            requestedById: userId,
            filtersJson,
            reason:
              view.report.title +
              " · " +
              view.report.period +
              " · " +
              filters.basis,
          },
        });
        const reference = await newPostingReference(
          tx,
          this.refs,
          businessId,
          "report_request",
          row.id,
          row.createdAt,
        );
        await tx.auditLog.create({
          data: {
            businessId,
            userId,
            organizationId: a.organizationId,
            entityType: "ReportExportRequest",
            entityId: row.id,
            action: "REPORT_EXPORT_REQUESTED",
            afterJson: { reference, hash },
          },
        });
        return { reference };
      });
    }
    const output = await renderFile(view.report, format);
    if (output.contentBase64.length > 4000000)
      throw new BadRequestException(
        "Reduce the selected range before downloading.",
      );
    const reference = await this.db.$transaction(async (tx) => {
      if (d.approval) {
        const claimed = await tx.reportExportRequest.updateMany({
          where: {
            ...common,
            id: d.approval,
            requestedById: userId,
            status: "approved",
            filtersJson: { path: ["hash"], equals: hash },
          },
          data: { status: "exported" },
        });
        if (!claimed.count)
          throw new ForbiddenException(
            "This approval is unavailable, used or for a different report.",
          );
      }
      const entry = await tx.reportExportLog.create({
        data: {
          ...common,
          userId,
          filtersJson: { ...filtersJson, approval: d.approval || null },
        },
      });
      const no = await newPostingReference(
        tx,
        this.refs,
        businessId,
        "report_export",
        entry.id,
        entry.createdAt,
      );
      await tx.reportExportLog.update({
        where: { id: entry.id },
        data: { filename: no + "-" + d.kind + "." + format },
      });
      await tx.auditLog.create({
        data: {
          businessId,
          userId,
          organizationId: a.organizationId,
          entityType: "ReportExportLog",
          entityId: entry.id,
          action: "REPORT_EXPORTED",
          afterJson: { reference: no, hash, format },
        },
      });
      return no;
    });
    return {
      ...output,
      reference,
      filename: reference + "-" + d.kind + "." + format,
    };
  }
}
@Controller("analysis/businesses/:businessId")
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private reports: ManagementReports) {}
  @Post("view") view(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Body() d: Filter,
  ) {
    return this.reports.view(u.sub, b, d);
  }
  @Get("requests") requests(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
  ) {
    return this.reports.requests(u.sub, b);
  }
  @Post("request") request(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Body() d: Filter,
  ) {
    return this.reports.file(u.sub, b, d, true);
  }
  @Post("export") download(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Body() d: Filter,
  ) {
    return this.reports.file(u.sub, b, d, false);
  }
}
