import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { lockDimensions } from "../../common/accounting-dimensions.util";
import { lockPartyMaster } from "../../common/party-master.util";
import { Prisma } from "@prisma/client";
import { createHash } from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { AccountingService } from "./accounting.service";
import { BusinessesService } from "../businesses/businesses.service";
import {
  journalAmounts,
  newPostingReference,
} from "../../common/accounting-posting.util";
import { balanceJournalFilter } from "../../common/accounting-balance.util";
import { ReferenceNumbersService } from "../reference-numbers/reference-numbers.service";
import { TreasuryVoucherDto } from "./dto/accounting.dto";
type Row = {
  voucher: string;
  date: string;
  account: string;
  debit: string;
  credit: string;
  party: string;
  centre: string;
  narration: string;
};
type Batch = { kind: string; rows: Row[] };
const hash = (s: unknown) =>
  createHash("sha256").update(JSON.stringify(s)).digest("hex");
const modes = ["JV", "BPV", "BRV", "CPV", "CRV", "CV", "OPENING", "TRIAL"];
const logType = "FileImport";
const bad = (message: string): never => {
  throw new BadRequestException(message);
};
function normalize(body: Batch) {
  if (
    !body ||
    !modes.includes(body.kind) ||
    !Array.isArray(body.rows) ||
    !body.rows.length ||
    body.rows.length > 300
  )
    bad("Select a supported file with 1–300 data rows.");
  return {
    kind: body.kind,
    rows: body.rows.map((r, i) => {
      function read(key: keyof Row) {
        const v = r?.[key] ?? "";
        if (typeof v !== "string" || v.length > 300 || /^[=+@-]/.test(v.trim()))
          throw new BadRequestException("Row " + (i + 1) + ": invalid " + key);
        return v.trim();
      }
      const date = read("date"),
        voucher = read("voucher").toUpperCase();
      if (
        !/^[\w./-]{1,60}$/.test(voucher) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date
      )
        bad("Row " + (i + 1) + ": use a voucher ID and YYYY-MM-DD date.");
      return {
        voucher,
        date,
        account: read("account"),
        debit: read("debit"),
        credit: read("credit"),
        party: read("party"),
        centre: read("centre"),
        narration: read("narration"),
      };
    }),
  };
}
class RollbackPreview {
  constructor(readonly refs: string[]) {}
}

@Controller("imports/:businessId")
@UseGuards(JwtAuthGuard)
export class ImportController {
  constructor(
    private db: PrismaService,
    private accounting: AccountingService,
    private businesses: BusinessesService,
    private refs: ReferenceNumbersService,
  ) {}
  private async authorize(uid: string, b: string) {
    const access = await this.businesses.getVoucherAccess(uid, b);
    const member = access.firmMembership;
    if (
      !member ||
      !["FIRM_PARTNER", "FIRM_MANAGER", "FIRM_ACCOUNTANT"].includes(member.role)
    )
      throw new ForbiddenException("A firm accountant is required.");
    return member;
  }
  @Get()
  async list(@CurrentUser() u: RequestUser, @Param("businessId") b: string) {
    const m = await this.authorize(u.sub, b);
    const files = await this.db.auditLog.findMany({
      where: { businessId: b, entityType: logType, action: "IMPORT_SUBMITTED" },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const events = await this.db.auditLog.findMany({
      where: {
        businessId: b,
        entityType: logType,
        entityId: { in: files.map((x) => x.entityId!) },
        action: { in: ["IMPORT_APPROVED", "IMPORT_REJECTED", "IMPORT_POSTED"] },
      },
      orderBy: { createdAt: "desc" },
    });
    return files.map((f) => ({
      id: f.entityId,
      mine: f.userId === u.sub,
      createdAt: f.createdAt,
      batch: f.afterJson,
      status: events.find((e) => e.entityId === f.entityId)?.action || f.action,
      canApprove: m.role !== "FIRM_ACCOUNTANT",
    }));
  }
  @Post()
  async run(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Body() input: Batch & { action: string; id: string },
  ) {
    const member = await this.authorize(u.sub, b),
      action = input?.action;
    if (!["preview", "submit", "approve", "reject", "commit"].includes(action))
      bad("Invalid import action.");
    const first = action === "preview" || action === "submit";
    const file = first ? normalize(input) : null;
    const id = file ? hash([b, file]) : input.id;
    if (!/^[a-f0-9]{64}$/.test(id) || (action === "submit" && input.id !== id))
      bad("Preview the unchanged file first.");
    const where = { businessId: b, entityType: logType, entityId: id };
    try {
      return await this.db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${b} FOR UPDATE`;
          const current = await tx.organizationMember.findFirst({
            where: {
              userId: u.sub,
              organizationId: member.organizationId,
              status: "active",
              role: member.role,
            },
          });
          if (!current) throw new ForbiddenException();
          const records = await tx.auditLog.findMany({
            where,
            orderBy: { createdAt: "desc" },
          });
          const submitted = records.find(
            (r) => r.action === "IMPORT_SUBMITTED",
          );
          const log = (action: string, data: unknown) =>
            tx.auditLog.create({
              data: {
                ...where,
                action,
                userId: u.sub,
                organizationId: member.organizationId,
                afterJson: JSON.parse(JSON.stringify(data)),
              },
            });
          if (!first && !submitted) bad("Unknown import.");
          if (records.some((r) => r.action === "IMPORT_POSTED"))
            return { id, status: "Already posted" };
          if (records.some((r) => r.action === "IMPORT_REJECTED"))
            bad("Rejected import. Prepare a corrected file.");
          if (first && submitted) return { id, status: "Already submitted" };
          const batch =
            file || normalize(submitted!.afterJson as unknown as Batch);
          const right = batch.kind === "OPENING" ? "OPEN" : batch.kind;
          if (
            current.extraAccess.includes("LIMIT_FILE_" + batch.kind) ||
            current.extraAccess.includes("LIMIT_" + right)
          )
            throw new ForbiddenException("This import type is restricted.");
          if (action === "approve" || action === "reject") {
            if (
              member.role === "FIRM_ACCOUNTANT" ||
              submitted?.userId === u.sub
            )
              throw new ForbiddenException(
                "Another firm partner or manager must review.",
              );
            if (records.length !== 1)
              throw new ConflictException("Already reviewed.");
            await log(
              action === "approve" ? "IMPORT_APPROVED" : "IMPORT_REJECTED",
              { id },
            );
            return { id, status: "Review saved" };
          }
          if (
            action === "commit" &&
            !records.some((r) => r.action === "IMPORT_APPROVED")
          )
            throw new ForbiddenException("Independent approval required.");
          if (batch.kind === "TRIAL") {
            if (action !== "preview")
              bad("Trial balance comparison never posts.");
            return this.compare(tx, b, batch);
          }
          if (action === "submit")
            await tx.$executeRaw`SAVEPOINT validate_file`;
          const { refs, mapping } = await this.apply(tx, b, u.sub, batch);
          if (action === "submit") {
            await tx.$executeRaw`ROLLBACK TO SAVEPOINT validate_file`;
            await log("IMPORT_SUBMITTED", { ...batch, mapping });
            return { id, status: "Submitted for independent approval" };
          }
          if (
            action === "commit" &&
            (submitted!.afterJson as { mapping: string }).mapping !== mapping
          )
            bad(
              "A mapped account, party or centre changed. Review a new file before posting.",
            );
          if (action === "preview") throw new RollbackPreview(refs);
          await log("IMPORT_POSTED", { refs });
          return { id, status: "Posted", refs };
        },
        { timeout: 60000, maxWait: 5000 },
      );
    } catch (e) {
      if (e instanceof RollbackPreview)
        return {
          id,
          status: "Validated without posting",
          count: e.refs.length,
        };
      throw e;
    }
  }
  private cents(s: string) {
    if (!s) return 0;
    if (!/^\d{1,11}(\.\d{1,2})?$/.test(s))
      bad("Use nonnegative decimal amounts with up to two places.");
    return Math.round(Number(s) * 100);
  }
  private async compare(tx: Prisma.TransactionClient, b: string, batch: Batch) {
    const date = batch.rows[0].date,
      seen = new Map<string, number>();
    for (const [i, r] of batch.rows.entries()) {
      const d = this.cents(r.debit),
        c = this.cents(r.credit);
      if (seen.has(r.account) || r.date !== date || (d && c))
        bad(
          "Row " +
            (i + 1) +
            ": one as-of date and one balance per account required.",
        );
      seen.set(r.account, d - c);
    }
    if ([...seen.values()].reduce((a, x) => a + x, 0))
      bad("Trial balance does not balance.");
    const accounts = await tx.account.findMany({ where: { businessId: b } });
    const totals = await tx.journalLine.groupBy({
      by: ["accountId"],
      where: {
        journalEntry: {
          ...balanceJournalFilter,
          businessId: b,
          entryDate: { lt: new Date(+new Date(date) + 86400000) },
        },
      },
      _sum: { debit: true, credit: true },
    });
    if ([...seen.keys()].some((k) => !accounts.some((a) => a.code === k)))
      bad("Unmapped account code.");
    return {
      status: "Comparison only",
      comparison: accounts
        .map((a) => {
          const sum = totals.find((t) => t.accountId === a.id)?._sum;
          const book = (sum?.debit || new Prisma.Decimal(0))
              .minus(sum?.credit || 0)
              .toNumber(),
            file = (seen.get(a.code) || 0) / 100;
          return {
            code: a.code,
            name: a.name,
            file,
            book,
            difference: Math.round((file - book) * 100) / 100,
          };
        })
        .filter((x) => x.book || x.file),
    };
  }
  private async apply(
    tx: Prisma.TransactionClient,
    b: string,
    uid: string,
    file: Batch,
  ) {
    await lockDimensions(tx, b);
    await lockPartyMaster(tx, b, "customer");
    await lockPartyMaster(tx, b, "vendor");
    const identities: unknown[] = [];
    const groups = new Map<string, Row[]>(),
      refs: string[] = [];
    const accounts = await tx.account.findMany({
      where: { businessId: b, isActive: true },
    });
    const customers = await tx.customer.findMany({
      where: { businessId: b, isActive: true },
    });
    const vendors = await tx.vendor.findMany({
      where: { businessId: b, isActive: true },
    });
    const centres = await tx.costCentre.findMany({
      where: { businessId: b, isActive: true },
    });
    for (const r of file.rows)
      groups.set(r.voucher, [...(groups.get(r.voucher) || []), r]);
    if (groups.size > 30 || (file.kind === "OPENING" && groups.size !== 1))
      bad("Use one opening or at most 30 vouchers per batch.");
    for (const [ref, rows] of groups) {
      const date = rows[0].date,
        narration = rows[0].narration || "Import " + ref;
      const dup = await tx.auditLog.findFirst({
        where: { businessId: b, action: "IMPORT_REFERENCE", entityId: ref },
      });
      if (
        dup ||
        (await tx.payment.findFirst({
          where: {
            businessId: b,
            referenceNo: { equals: ref, mode: "insensitive" },
          },
        }))
      )
        bad("Duplicate voucher " + ref);
      const lines = rows.map((r) => {
        const row = "Data row " + (file.rows.indexOf(r) + 1) + " · ";
        const account =
          accounts.find((a) => a.code === r.account) ??
          bad(row + "unknown account " + r.account);
        const centre = centres.find((x) => x.code === r.centre);
        if (
          date !== r.date ||
          (r.centre && !centre) ||
          (r.narration && r.narration !== narration)
        )
          bad(row + "inconsistent date, centre or narration.");
        const kind = this.accounting.journalControlKind(accounts, account.id);
        const party =
          kind === "customer"
            ? customers.find((x) => x.code === r.party)
            : kind === "vendor"
              ? vendors.find((x) => x.code === r.party)
              : null;
        if ((kind && (!r.party || !party)) || (!kind && r.party))
          bad(row + "use a valid party code for control accounts only.");
        identities.push([
          account.id,
          account.name,
          account.type,
          party?.id,
          party?.name,
          centre?.id,
          centre?.name,
        ]);
        let debit = 0,
          credit = 0;
        try {
          debit = this.cents(r.debit) / 100;
          credit = this.cents(r.credit) / 100;
        } catch {
          bad(row + "invalid amount.");
        }
        if (!!debit === !!credit) bad(row + "enter one positive amount.");
        return {
          debit,
          credit,
          accountId: account.id,
          costCentreId: centre?.id,
          partyType: (kind || undefined) as "customer" | "vendor" | undefined,
          partyId: party?.id,
        };
      });
      const operationId = "batch_" + hash([b, ref]);
      const common = { date, narration, operationId };
      try {
        journalAmounts(lines);
        if (file.kind === "OPENING") {
          const start = new Date(date);
          const period = await tx.accountingPeriod.findFirst({
            where: {
              businessId: b,
              startDate: start,
              status: { in: ["OPEN", "REOPENED"] },
            },
          });
          if (!period)
            throw new BadRequestException(
              "Opening date must start an open period.",
            );
          await tx.$queryRaw`SELECT id FROM "AccountingPeriod" WHERE id=${period.id} AND status::text IN ('OPEN','REOPENED') FOR UPDATE`.then(
            (r: any) => {
              if (!r.length) bad("Period changed.");
            },
          );
          if (
            (await tx.journalEntry.count({ where: { businessId: b } })) ||
            (await tx.openingBalance.count({ where: { businessId: b } }))
          )
            bad("Only an empty ledger can receive an opening import.");
          if (
            lines.some(
              (l) =>
                l.costCentreId ||
                !["ASSET", "LIABILITY", "EQUITY"].includes(
                  accounts.find((a) => a.id === l.accountId)!.type,
                ),
            )
          )
            bad("Only balance sheet accounts without centres can be opened.");
          const grouped = new Map<
            string,
            { accountId: string; debit: number; credit: number }
          >();
          for (const l of lines) {
            const g = grouped.get(l.accountId) || {
              accountId: l.accountId,
              debit: 0,
              credit: 0,
            };
            g.debit = Math.round((g.debit + l.debit) * 100) / 100;
            g.credit = Math.round((g.credit + l.credit) * 100) / 100;
            if (g.debit && g.credit) bad("Use one side per opening account.");
            grouped.set(l.accountId, g);
          }
          const base = {
            businessId: b,
            accountingPeriodId: period.id,
            createdById: uid,
            narration,
          };
          await tx.openingBalance.createMany({
            data: [...grouped.values()].map((l) => ({ ...base, ...l })),
          });
          const entry = await tx.journalEntry.create({
            data: {
              ...base,
              entryDate: start,
              sourceType: "opening_balance",
              sourceId: "period:" + period.id,
              status: "POSTED",
              lines: { create: [...grouped.values()] },
            },
            include: { lines: true },
          });
          for (const l of lines)
            if (l.partyId)
              await tx.partyOpeningSplit.create({
                data: {
                  businessId: b,
                  lineId: entry.lines.find((x) => x.accountId === l.accountId)!
                    .id,
                  partyKind: l.partyType!,
                  partyId: l.partyId,
                  amount: l.debit || l.credit,
                  createdById: uid,
                },
              });
          refs.push(
            await newPostingReference(
              tx,
              this.refs,
              b,
              "journal",
              entry.id,
              start,
            ),
          );
        } else if (file.kind === "JV") {
          const result = await this.accounting.createJournalEntry(
            uid,
            b,
            { ...common, lines },
            tx,
          );
          refs.push(result.entry.entryNo);
        } else {
          if (lines.length !== 2) bad("Treasury vouchers need two lines.");
          const receipt = ["BRV", "CRV"].includes(file.kind);
          const treasury = lines.find((l) => (receipt ? l.debit : l.credit))!;
          const counter = lines.find((l) => l !== treasury)!;
          const result = await this.accounting.createTreasuryVoucher(
            uid,
            b,
            {
              ...common,
              voucherType: file.kind as TreasuryVoucherDto["voucherType"],
              treasuryAccountId: treasury.accountId,
              counterAccountId: counter.accountId,
              amount: treasury.debit || treasury.credit,
              treasuryCostCentreId: treasury.costCentreId,
              counterCostCentreId: counter.costCentreId,
              partyId: counter.partyId,
              externalReference: ref,
            },
            tx,
          );
          refs.push(result.entry.entryNo);
        }
        await tx.auditLog.create({
          data: {
            businessId: b,
            userId: uid,
            action: "IMPORT_REFERENCE",
            entityType: "Voucher",
            entityId: ref,
            afterJson: { journal: refs[refs.length - 1] },
          },
        });
      } catch (e) {
        if (e instanceof BadRequestException) bad(ref + " · " + e.message);
        throw e;
      }
    }
    return { refs, mapping: hash(identities) };
  }
}
