import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { JournalLine, Prisma } from "@prisma/client";
import {
  IsBoolean,
  IsIn,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from "class-validator";
import { createHash } from "node:crypto";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { PrismaService } from "../../prisma/prisma.service";
import { BusinessesService } from "../businesses/businesses.service";
import { ReferenceNumbersService } from "../reference-numbers/reference-numbers.service";
import {
  executePosting,
  newPostingReference,
} from "../../common/accounting-posting.util";
import {
  lockDimensions,
  validateJournalDimensions,
} from "../../common/accounting-dimensions.util";
import { readCommercialContact } from "../../common/commercial-contact";
import {
  accountChain,
  purchasePaymentAccount,
} from "../../common/commercial-purchase.util";
import {
  PartySubledgersService,
  openPeriod,
  pakistanToday,
} from "./party-subledgers.service";

const D = Prisma.Decimal.clone({ precision: 90 });
type Tx = Prisma.TransactionClient;
const roles = [
  "OWNER",
  "ADMIN",
  "ACCOUNTANT",
  "FIRM_OWNER",
  "FIRM_PARTNER",
  "FIRM_MANAGER",
  "FIRM_ACCOUNTANT",
  "SUPER_ADMIN",
];
class Proposal {
  @IsIn(["return", "allowance", "reversal"]) kind!: string;
  @Matches(/^\d{1,18}(?:\.\d{1,2})?$/) amount!: string;
  @IsString() @MaxLength(500) reason!: string;
}
class Confirm extends Proposal {
  @IsUUID() operationId!: string;
  @Matches(/^[a-f0-9]{64}$/) preview!: string;
  @IsBoolean() acceptCredit!: boolean;
}
const cents = (v: Prisma.Decimal) =>
  v.isFinite() && v.decimalPlaces() <= 2 && v.gt(0);
const review = () =>
  new ConflictException(
    "Inconsistent or unsupported source. Ask the firm to review the original journal and allocations.",
  );
const signature = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");

@Injectable()
export class CommercialNotesService {
  constructor(
    private db: PrismaService,
    private businesses: BusinessesService,
    private refs: ReferenceNumbersService,
    private ledger: PartySubledgersService,
  ) {}
  private async access(userId: string, businessId: string) {
    const a = await this.businesses.getVoucherAccess(userId, businessId);
    if (!a.firmMembership || !roles.includes(a.firmMembership.role))
      throw new ForbiddenException("Firm accounting access required.");
    return a.business;
  }
  private async source(
    tx: Tx,
    businessId: string,
    referenceNo: string,
    day: Date,
    currency: string,
  ) {
    const ref = await tx.businessReference.findFirst({
      where: {
        businessId,
        referenceNo,
        entityType: { in: ["invoice", "purchase"] },
      },
    });
    if (!ref)
      throw new NotFoundException(
        "Select a sales or supplier invoice from this company.",
      );
    const sale = ref.entityType === "invoice",
      sourceId = ref.entityId;
    const partyKind = sale ? "customer" : "vendor",
      noteKind = sale ? "credit_note" : "debit_note";
    const invoice = sale
      ? await tx.invoice.findFirst({
          where: {
            businessId,
            id: sourceId,
            status: { in: ["SENT", "OVERDUE", "PAID"] },
          },
        })
      : null;
    const bill = !sale
      ? await tx.expense.findFirst({
          where: {
            businessId,
            id: sourceId,
            kind: "purchase",
            status: "posted",
          },
        })
      : null;
    const partyId = invoice?.customerId || bill?.vendorId,
      total = invoice?.totalAmount || bill?.amount;
    const sourceAudit = await tx.auditLog.findFirst({
      where: {
        businessId,
        entityType: sale ? "Invoice" : "Expense",
        entityId: sourceId,
        action: sale ? "SALES_INVOICE_POSTED" : "COMMERCIAL_PURCHASE_POSTED",
      },
    });
    if (!partyId || !total || !cents(total) || !sourceAudit) throw review();
    const contact = readCommercialContact(
      sale ? sourceAudit.afterJson : bill?.commercialDetails,
      partyId,
    );
    if (contact && contact.company.currency !== currency) throw review();
    const where = { businessId, id: partyId, isActive: true };
    const party = sale
      ? await tx.customer.findFirst({ where })
      : await tx.vendor.findFirst({ where });
    if (!party) throw review();
    const entries = await tx.journalEntry.findMany({
      where: {
        businessId,
        sourceId,
        sourceType: { in: [ref.entityType, noteKind] },
      },
      include: { lines: { orderBy: { id: "asc" } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const originals = entries.filter((j) => j.sourceType === ref.entityType),
      source = originals[0];
    const notes = entries.filter((j) => j.sourceType === noteKind);
    if (
      originals.length !== 1 ||
      source.entryDate.getTime() !==
        (invoice?.invoiceDate || bill?.expenseDate)?.getTime() ||
      entries.some(
        (j) =>
          j.status !== "POSTED" || j.isSystemGenerated || j.entryDate > day,
      )
    )
      throw review();
    const accounts = await tx.account.findMany({ where: { businessId } });
    const controlLines = source.lines.filter((l) =>
      sale ? l.debit.gt(0) : l.credit.gt(0),
    );
    const control = controlLines[0];
    if (
      controlLines.length !== 1 ||
      !(sale ? control.debit : control.credit).eq(total) ||
      !(sale ? control.credit : control.debit).isZero() ||
      control.costCentreId
    )
      throw review();
    const paid =
      !!bill &&
      (bill.commercialDetails as { paymentMode?: string } | null)
        ?.paymentMode === "paid";
    let target = control.accountId;
    if (paid) {
      if (
        control.partyId ||
        control.partyType ||
        bill?.paymentAccountId !== control.accountId
      )
        throw review();
      purchasePaymentAccount(accounts, control.accountId, "paid", true);
      target =
        party.defaultAccountId ||
        accounts.find((a) => a.code === "2000")?.id ||
        "";
    } else if (control.partyType !== partyKind || control.partyId !== partyId)
      throw review();
    if (sale) {
      if (
        !accountChain(accounts, target, true).some(
          (a) => a.code === "1100" && a.type === "ASSET",
        )
      )
        throw review();
    } else purchasePaymentAccount(accounts, target, "payable", true);
    const state = await this.ledger.snapshot(tx, businessId, partyKind, day);
    const open = state.itemMap.get(state.key(partyId, control.id));
    if (
      state.reconciliation.issues.length ||
      (!paid && (!open || !open.value.eq(total))) ||
      (await tx.partySettlement.count({
        where: {
          openLineId: control.id,
          OR: [
            { businessId: { not: businessId } },
            { effectiveDate: { gt: day } },
            { reversedDate: { gt: day } },
          ],
        },
      }))
    )
      throw review();
    const outstanding = new D(open?.remaining.toString() || 0);
    if (invoice?.status === "PAID" && !outstanding.isZero()) throw review();
    const groups = new Map<
      string,
      { line: JournalLine; left: Prisma.Decimal }
    >();
    function record(line: JournalLine, opposite: boolean) {
      const value = sale !== opposite ? line.credit : line.debit;
      if (
        line.partyId ||
        line.partyType ||
        line.accountId === target ||
        !cents(value) ||
        !(sale !== opposite ? line.debit : line.credit).eq(0)
      )
        throw review();
      const key = JSON.stringify([
        line.accountId,
        line.costCentreId,
        line.description,
      ]);
      const group = groups.get(key) || { line, left: new D(0) };
      group.left = opposite ? group.left.minus(value) : group.left.plus(value);
      if (group.left.lt(0)) throw review();
      groups.set(key, group);
      return value;
    }
    const originalTotal = source.lines
      .filter((l) => l.id !== control.id)
      .reduce((n, l) => n.plus(record(l, false)), new D(0));
    if (!originalTotal.eq(total)) throw review();
    const links = await tx.businessReference.findMany({
      where: {
        businessId,
        entityId: { in: entries.map((j) => j.id) },
        entityType: { in: ["journal", noteKind] },
      },
    });
    const refOf = (id: string, type: string) =>
      links.find((r) => r.entityType === type && r.entityId === id)
        ?.referenceNo;
    if (
      !refOf(source.id, "journal") ||
      refOf(source.id, "journal") !==
        (sourceAudit.afterJson as { journalReference?: string } | null)
          ?.journalReference
    )
      throw review();
    const history = notes.map((j) => {
      const offset = j.lines.filter(
          (l) => l.partyId === partyId && l.partyType === partyKind,
        ),
        c = offset[0];
      if (
        offset.length !== 1 ||
        !(sale ? c.debit : c.credit).isZero() ||
        !refOf(j.id, noteKind) ||
        !refOf(j.id, "journal")
      )
        throw review();
      const amount = j.lines
        .filter((l) => l.id !== c.id)
        .reduce((n, l) => n.plus(record(l, true)), new D(0));
      if (!cents(amount) || !amount.eq(sale ? c.credit : c.debit))
        throw review();
      return {
        date: j.entryDate.toISOString().slice(0, 10),
        reference: refOf(j.id, noteKind),
        journal: refOf(j.id, "journal"),
        amount: amount.toFixed(2),
        description: j.narration,
      };
    });
    const available = Array.from(groups.values()).reduce(
      (n, g) => n.plus(g.left),
      new D(0),
    );
    const summary = {
      businessId,
      referenceNo,
      currency,
      sale,
      party: contact?.party?.name || party.name,
      paid,
      history,
      day: day.toISOString().slice(0, 10),
      total: total.toFixed(2),
      outstanding: outstanding.toFixed(2),
      available: available.toFixed(2),
    };
    return {
      summary,
      source,
      control,
      target,
      partyId,
      partyKind,
      noteKind,
      accounts,
      groups,
      available,
      outstanding,
    };
  }

  async read(userId: string, businessId: string, ref: string) {
    const business = await this.access(userId, businessId);
    return this.db.$transaction(
      async (tx) =>
        (
          await this.source(
            tx,
            businessId,
            ref,
            new Date(pakistanToday()),
            business.baseCurrency,
          )
        ).summary,
      { isolationLevel: "RepeatableRead", timeout: 20000 },
    );
  }
  private async plan(
    tx: Tx,
    businessId: string,
    reference: string,
    d: Proposal,
    day: Date,
    currency: string,
    periodId: string,
  ) {
    if (
      !d.reason?.trim() ||
      d.reason.length > 500 ||
      !["reversal", "return", "allowance"].includes(d.kind) ||
      !/^\d{1,18}(?:\.\d{1,2})?$/.test(d.amount)
    )
      throw new BadRequestException(
        "Choose a reason and a positive amount with up to two decimal places.",
      );
    const s = await this.source(tx, businessId, reference, day, currency);
    const { sale, paid, history } = s.summary;
    const amount = new D(d.amount);
    if (!cents(amount) || amount.gt(s.available))
      throw new BadRequestException(
        "Amount exceeds the remaining document value or is zero.",
      );
    if (
      d.kind === "reversal" &&
      (paid ||
        history.length ||
        !amount.eq(s.available) ||
        !s.outstanding.eq(amount) ||
        s.source.lockedAt ||
        s.source.accountingPeriodId !== periodId)
    )
      throw new ConflictException(
        "A full reversal requires an open original period, no active settlements and no earlier notes.",
      );
    const applied = Prisma.Decimal.min(amount, s.outstanding);
    const credit = amount.minus(applied);
    // Cumulative rounding by residual weight keeps every original head and centre
    // within its remaining amount, including the final cent of the last return.
    let weight = new D(0),
      allocated = new D(0);
    const lines: Pick<
      JournalLine,
      | "accountId"
      | "costCentreId"
      | "description"
      | "partyId"
      | "partyType"
      | "debit"
      | "credit"
    >[] = [];
    for (const { line, left } of s.groups.values()) {
      weight = weight.plus(left);
      const cumulative = weight
        .times(amount)
        .div(s.available)
        .toDecimalPlaces(2, D.ROUND_HALF_UP);
      const value = cumulative.minus(allocated);
      allocated = cumulative;
      if (value.isZero()) continue;
      if (value.lt(0) || value.gt(left)) throw review();
      lines.push({
        accountId: line.accountId,
        costCentreId: line.costCentreId,
        description: line.description,
        partyId: null,
        partyType: null,
        debit: sale ? value : new D(0),
        credit: sale ? new D(0) : value,
      });
    }
    if (!allocated.eq(amount)) throw review();
    lines.push({
      accountId: s.target,
      costCentreId: null,
      partyId: s.partyId,
      partyType: s.partyKind,
      description: reference,
      debit: sale ? new D(0) : amount,
      credit: sale ? amount : new D(0),
    });
    const centres = await tx.costCentre.findMany({
      where: {
        businessId,
        id: {
          in: lines.flatMap((l) => (l.costCentreId ? [l.costCentreId] : [])),
        },
        isActive: true,
      },
    });
    const view = lines.map((l) => {
      const a = accountChain(s.accounts, l.accountId, true)[0];
      const centre = centres.find((c) => c.id === l.costCentreId);
      if (l.costCentreId && !centre) throw review();
      return {
        account: a.code + " · " + a.name,
        centre: centre?.name || "",
        description: l.description,
        debit: l.debit.toFixed(2),
        credit: l.credit.toFixed(2),
      };
    });
    const display = {
      ...s.summary,
      kind: d.kind,
      amount: amount.toFixed(2),
      reason: d.reason.trim(),
      applied: applied.toFixed(2),
      credit: credit.toFixed(2),
      lines: view,
    };
    const preview = signature({
      display,
      lines,
      periodId,
      source: s.source.id,
    });
    return { s, lines, result: { ...display, preview } };
  }
  async preview(userId: string, businessId: string, ref: string, d: Proposal) {
    const business = await this.access(userId, businessId),
      day = new Date(pakistanToday());
    return this.db.$transaction(
      async (tx) => {
        const period = await openPeriod(tx, businessId, day);
        return (
          await this.plan(
            tx,
            businessId,
            ref,
            d,
            day,
            business.baseCurrency,
            period.id,
          )
        ).result;
      },
      { isolationLevel: "RepeatableRead", timeout: 20000 },
    );
  }
  async post(
    userId: string,
    businessId: string,
    reference: string,
    d: Confirm,
  ) {
    const business = await this.access(userId, businessId),
      day = new Date(pakistanToday());
    if (!d.operationId || !d.preview)
      throw new BadRequestException("Preview the note before posting.");
    const operation = { ...d, reference };
    return executePosting(
      this.db,
      businessId,
      userId,
      "commercial_note",
      operation,
      () => openPeriod(this.db, businessId, day),
      async (tx, period) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${businessId}), hashtext('party-subledger'))`;
        await lockDimensions(tx, businessId);
        const { s, lines, result } = await this.plan(
          tx,
          businessId,
          reference,
          d,
          day,
          business.baseCurrency,
          period.id,
        );
        if (result.preview !== d.preview || result.day !== pakistanToday())
          throw new ConflictException(
            "The document or settlements changed. Preview the note again.",
          );
        if (new D(result.credit).gt(0) && !d.acceptCredit)
          throw new BadRequestException(
            "Confirm the unapplied balance before posting.",
          );
        await validateJournalDimensions(tx, businessId, lines);
        const label =
          d.kind === "reversal"
            ? "Reversal"
            : d.kind === "allowance"
              ? "Allowance"
              : result.sale
                ? "Sales return"
                : "Purchase return";
        const entry = await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate: day,
            sourceType: s.noteKind,
            sourceId: s.source.sourceId,
            createdById: userId,
            narration: label + " · " + reference + " · " + result.reason,
            lines: { create: lines },
          },
          include: { lines: true },
        });
        const note = await newPostingReference(
          tx,
          this.refs,
          businessId,
          s.noteKind,
          entry.id,
          day,
        );
        const journal = await newPostingReference(
          tx,
          this.refs,
          businessId,
          "journal",
          entry.id,
          day,
        );
        const creditLine = entry.lines.find((l) => l.partyId === s.partyId);
        if (!creditLine) throw review();
        const settlement = new D(result.applied).gt(0)
          ? await tx.partySettlement.create({
              data: {
                businessId,
                partyKind: s.partyKind,
                partyId: s.partyId,
                openLineId: s.control.id,
                creditLineId: creditLine.id,
                amount: result.applied,
                effectiveDate: day,
                createdById: userId,
              },
            })
          : null;
        const receipt = {
          businessId,
          reference,
          note,
          journal,
          amount: result.amount,
          applied: result.applied,
          credit: result.credit,
        };
        await tx.auditLog.create({
          data: {
            businessId,
            organizationId: business.organizationId,
            userId,
            entityType: "CommercialNote",
            entityId: entry.id,
            action: "COMMERCIAL_NOTE_POSTED",
            afterJson: {
              ...receipt,
              sourceId: s.source.sourceId,
              sourceJournal: s.source.id,
              reason: result.reason,
              kind: d.kind,
              settlementId: settlement?.id || null,
              partyId: s.partyId,
              lines: result.lines,
            },
          },
        });
        return receipt;
      },
    );
  }
}
@Controller("commercial-notes/businesses/:businessId/:reference")
@UseGuards(JwtAuthGuard)
export class CommercialNotesController {
  constructor(private notes: CommercialNotesService) {}
  @Get() detail(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("reference") ref: string,
  ) {
    return this.notes.read(u.sub, b, ref);
  }
  @Post("preview") preview(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("reference") ref: string,
    @Body() d: Proposal,
  ) {
    return this.notes.preview(u.sub, b, ref, d);
  }
  @Post() post(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("reference") ref: string,
    @Body() d: Confirm,
  ) {
    return this.notes.post(u.sub, b, ref, d);
  }
}
