import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Header,
  Injectable,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  IsInt,
  Min,
  IsBoolean,
} from "class-validator";
import { createHash, randomUUID } from "node:crypto";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { balanceJournalFilter } from "../../common/accounting-balance.util";
import { treasuryKind } from "../../common/treasury-account.util";
import { PrismaService } from "../../prisma/prisma.service";
import { BusinessesService } from "../businesses/businesses.service";
import { ManagementReports } from "./management-reports";
import { AccountingService } from "./accounting.service";
import { reviewDates } from "./intelligence-metrics";

type Tx = Prisma.TransactionClient;
const D = Prisma.Decimal.clone({ precision: 60 });
const digest = (obj: unknown) =>
  createHash("sha256").update(JSON.stringify(obj)).digest("hex");
const json = (obj: unknown) =>
  JSON.parse(JSON.stringify(obj)) as Prisma.InputJsonValue;
const ops = [
  "accounts",
  "view",
  "stage",
  "match",
  "undo",
  "note",
  "submit",
  "approve",
  "reject",
  "withdraw",
] as const;
class BankInput {
  @IsIn([...ops]) op!: (typeof ops)[number];
  @IsString() @MaxLength(7) month!: string;
  @IsOptional() @IsString() @MaxLength(80) account?: string;
  @IsOptional() @IsString() @MaxLength(100) version?: string;
  @IsOptional() @IsString() @MaxLength(42000) statement?: string;
  @IsOptional() @IsBoolean() approved?: boolean;
  @IsOptional() @IsInt() @Min(0) row?: number;
  @IsOptional() @IsString() @MaxLength(80) line?: string;
  @IsOptional() @IsString() @MaxLength(24) amount?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsString() @MaxLength(80) offset?: string;
}
type StatementRow = {
  date: string;
  ref: string;
  amount: string;
  balance: string;
};
type Match = {
  index: number;
  line: string;
  amount: string;
  signature: string;
  posted?: string;
};
type Proposal = {
  id: string;
  index: number;
  offset: string;
  amount: string;
  book: string;
  actor: string;
};
type Stage = {
  opening: string;
  closing: string;
  rows: StatementRow[];
  matches: Match[];
  notes: { index: number; body: string; at: string }[];
  pending: Proposal[];
  revision: string;
};
type BookLine = {
  id: string;
  date: string;
  amount: string;
  ref: string;
  signature: string;
};
const invalid = (s: string): never => {
  throw new BadRequestException(s);
};
const conflict = (s: string): never => {
  throw new ConflictException(s);
};
function money(s: string) {
  if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(s))
    return invalid("Enter a plain amount with at most two decimals.");
  return new D(s);
}

// Restrict the file to approved columns. Never persist the raw CSV or bank memo.
export function parseBank(text: string, from: string, to: string): Stage {
  const [header, ...raw] = text
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (
    header.toLowerCase().replace(/\s/g, "") !==
      "date,reference,amount,balance" ||
    !raw.length ||
    raw.length > 300
  )
    return invalid("Use Date,Reference,Amount,Balance and 1 to 300 rows.");
  let last = "",
    running = new D(0),
    opening = "";
  const seen = new Set<string>();
  const rows = raw.map((line, i) => {
    const cells = line.split(",").map((s) => s.trim());
    const [date, ref, amt, bal] = cells;
    if (
      cells.length !== 4 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date < from ||
      date > to ||
      date < last ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      return invalid(
        "Check the selected month, date order and four columns on line " +
          (i + 2) +
          ".",
      );
    if (
      !/^[A-Za-z0-9][A-Za-z0-9_./-]{0,47}$/.test(ref) ||
      seen.has(ref.toUpperCase())
    )
      return invalid(
        "Use a distinct short bank reference on line " + (i + 2) + ".",
      );
    last = date;
    seen.add(ref.toUpperCase());
    const amount = money(amt),
      balance = money(bal);
    if (amount.isZero()) return invalid("Statement amounts cannot be zero.");
    if (!i) {
      running = balance.minus(amount);
      opening = running.toFixed(2);
    }
    running = running.plus(amount);
    if (!running.eq(balance))
      return invalid("Running balance does not agree on line " + (i + 2) + ".");
    return {
      date,
      ref,
      amount: amount.toFixed(2),
      balance: balance.toFixed(2),
    };
  });
  return {
    opening,
    closing: running.toFixed(2),
    rows,
    matches: [],
    pending: [],
    notes: [],
    revision: randomUUID(),
  };
}

async function readBook(
  tx: Tx,
  businessId: string,
  accountId: string,
  from: string,
  to: string,
) {
  const where = { accountId, account: { businessId } };
  const opening = await tx.journalLine.aggregate({
    where: {
      ...where,
      journalEntry: {
        ...balanceJournalFilter,
        businessId,
        entryDate: { lt: new Date(from) },
      },
    },
    _sum: { debit: true, credit: true },
  });
  const entries = await tx.journalLine.findMany({
    where: {
      ...where,
      journalEntry: {
        ...balanceJournalFilter,
        businessId,
        entryDate: {
          gte: new Date(from),
          lt: new Date(Date.parse(to) + 86400000),
        },
      },
    },
    orderBy: [{ journalEntry: { entryDate: "asc" } }, { id: "asc" }],
    take: 2501,
    select: {
      id: true,
      debit: true,
      credit: true,
      journalEntry: { select: { id: true, entryDate: true } },
    },
  });
  if (entries.length > 2500)
    return invalid(
      "This account exceeds the 2,500 book-line review limit. No results were truncated.",
    );
  const refs = await tx.businessReference.findMany({
    where: {
      businessId,
      entityType: "journal",
      entityId: { in: entries.map((e) => e.journalEntry.id) },
    },
    select: { entityId: true, referenceNo: true },
  });
  const refById = new Map(refs.map((r) => [r.entityId, r.referenceNo]));
  const start = new D(opening._sum.debit || 0).minus(opening._sum.credit || 0);
  let end = start;
  const lines: BookLine[] = entries.map((e) => {
    const date = e.journalEntry.entryDate.toISOString().slice(0, 10);
    const amount = new D(e.debit).minus(e.credit);
    end = end.plus(amount);
    return {
      id: e.id,
      date,
      amount: amount.toFixed(2),
      ref: refById.get(e.journalEntry.id) || "Journal",
      signature: digest([e.id, date, amount.toFixed()]),
    };
  });
  return { opening: start.toFixed(2), closing: end.toFixed(2), lines };
}

export function reconcileStage(stage: Stage, lines: BookLine[]) {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const remaining = stage.rows.map((row) => new D(row.amount));
  const left = new Map(lines.map((l) => [l.id, new D(l.amount)]));
  const links = stage.matches.map((m) => {
    const line = byId.get(m.line),
      stale = !line || line.signature !== m.signature;
    if (!stale) {
      const amount = new D(m.amount);
      remaining[m.index] = remaining[m.index].minus(amount);
      left.set(m.line, left.get(m.line)!.minus(amount));
    }
    return { ...m, stale, ref: line?.ref || "Entry no longer posted" };
  });
  const books = lines.map((l) => ({
    ...l,
    remaining: left.get(l.id)!.toFixed(2),
  }));
  const rows = stage.rows.map((r, i) => {
    const open = remaining[i],
      pending = stage.pending.find((p) => p.index === i);
    const valid = links.filter((l) => l.index === i);
    const exact = books.filter((l) => open.eq(l.remaining) && !open.isZero());
    const competing = remaining.some((amt, j) => j !== i && open.eq(amt));
    const status = valid.some((l) => l.stale)
      ? "Recheck"
      : pending
        ? "Pending approval"
        : open.isZero()
          ? "Matched"
          : valid.length
            ? "Partial"
            : exact.length > 1 || (exact.length === 1 && competing)
              ? "Ambiguous"
              : exact.length === 1
                ? exact[0].date === r.date
                  ? "Exact candidate"
                  : "Date difference"
                : "Unmatched";
    return { ...r, remaining: open.toFixed(2), status };
  });
  return { rows, books, links };
}

@Injectable()
export class BankReviewService {
  constructor(
    private db: PrismaService,
    private businesses: BusinessesService,
    private reports: ManagementReports,
    private accounting: AccountingService,
  ) {}
  async run(userId: string, businessId: string, q: BankInput) {
    const { from, to } = reviewDates(q.month);
    const access = await this.reports.access(userId, businessId);
    const a = await this.businesses.getVoucherAccess(userId, businessId);
    const membership = a.firmMembership || a.clientMembership;
    if (!membership) throw new ForbiddenException();
    const role = membership.role;
    const firm = !!a.firmMembership;
    const actor = firm
      ? await this.db.organizationMember.findFirst({
          where: {
            organizationId: access.organizationId,
            userId,
            status: "active",
          },
          select: { extraAccess: true, role: true },
        })
      : a.clientMembership;
    if (!actor || actor.role !== role) throw new ForbiddenException();
    const rights = actor.extraAccess || [];
    const canMatch =
      role === "FIRM_PARTNER" ||
      (rights.includes("BANK_MATCH") && !rights.includes("LIMIT_ALLOCATE"));
    const canPropose =
      canMatch &&
      !rights.some((x) => ["LIMIT_JV", "LIMIT_PROPOSE"].includes(x)) &&
      (await this.accounting.journalPermission(userId, businessId)).canPost;
    const canDecide =
      canMatch &&
      firm &&
      ["FIRM_PARTNER", "FIRM_MANAGER", "FIRM_ACCOUNTANT"].includes(role) &&
      !rights.some((x) => ["LIMIT_JV", "LIMIT_DECIDE"].includes(x));
    if (!canMatch)
      throw new ForbiddenException(
        "Bank matching permission and report access are required.",
      );
    const accounts = await this.db.account.findMany({
      where: { businessId, isActive: true },
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        parentAccountId: true,
        type: true,
      },
    });
    const byId = new Map(accounts.map((x) => [x.id, x]));
    const banks = accounts.filter(
      (x) => treasuryKind(accounts, x.id, byId) === "bank",
    );
    const options = accounts.filter((x) =>
      ["EXPENSE", "INCOME"].includes(x.type),
    );
    const queue = async (client: Tx) => {
      const approvals = await client.aiActionQueue.findMany({
        where: { businessId, actionType: "BANK_ADJUSTMENT", status: "pending" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 100,
        select: { proposedPayloadJson: true },
      });
      return approvals.flatMap((a) => {
        const x = a.proposedPayloadJson as {
          account: string;
          date: string;
          index: number;
        };
        const bank = banks.find((b) => b.id === x.account);
        return bank
          ? [
              {
                account: bank.id,
                code: bank.code,
                month: x.date.slice(0, 7),
                index: x.index,
              },
            ]
          : [];
      });
    };
    const base = {
      businessId,
      from,
      to,
      canPropose,
      canDecide,
      currency: access.baseCurrency,
      banks,
      options,
    };
    if (q.op === "accounts") return { ...base, queue: await queue(this.db) };
    const account = banks.find((b) => b.id === q.account);
    if (!account)
      return invalid("Select an active bank account in this company.");
    // The colon prefix cannot be used by voucher idempotency keys. One review
    // receipt per company, bank and month, serialized across authorized actors.
    const operationId = "bank:v1:" + account.id + ":" + q.month;
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${businessId}),hashtext(${operationId}))`;
        const saved = await tx.postingOperation.findFirst({
          where: { businessId, operationId },
        });
        let stage = saved?.response as unknown as Stage | undefined;
        let book = await readBook(tx, businessId, account.id, from, to);
        const version = () =>
          digest([businessId, operationId, stage?.revision, book]);
        const key = {
          businessId,
          operationId,
          userId: saved?.userId ?? userId,
        };
        if (q.op !== "view" && q.version !== version())
          return conflict("Review changed. Reload before continuing.");
        const note = q.note?.trim();
        if (q.op === "stage") {
          if (stage)
            return conflict("Already staged. Open the existing review.");
          if (q.approved !== true)
            return invalid("Confirm the statement belongs to this account.");
          stage = parseBank(q.statement || "", from, to);
          await tx.postingOperation.create({
            data: {
              ...key,
              fingerprint: digest(stage.rows),
              response: json(stage),
            },
          });
        } else if (q.op === "withdraw") {
          if (
            !stage ||
            stage.matches.length ||
            stage.pending.length ||
            stage.notes.length ||
            (!canDecide && userId !== saved?.userId)
          )
            return conflict(
              "Only an untouched import can be withdrawn by its creator or a bank reviewer.",
            );
          await tx.postingOperation.update({
            where: { businessId_userId_operationId: key },
            data: {
              operationId: "bank:withdrawn:" + randomUUID(),
              response: json({ withdrawn: true }),
            },
          });
          stage = undefined;
        } else if (q.op !== "view") {
          if (!stage || q.row == null || !stage.rows[q.row])
            return invalid("Select a staged line.");
          const index = q.row,
            row = stage.rows[index],
            state = reconcileStage(stage, book.lines);
          const pending = stage.pending.find((p) => p.index === index);
          const remaining = new D(state.rows[index].remaining);
          if (q.op === "note") {
            if (!note || stage.notes.length >= 500)
              return invalid("Enter a review note. Maximum 500 per statement.");
            stage.notes.push({
              index,
              body: note,
              at: new Date().toISOString(),
            });
          } else if (q.op === "undo") {
            if (pending) return conflict("Resolve the pending proposal first.");
            const match = stage.matches.find(
              (m) => m.index === index && m.line === q.line,
            );
            if (!match || !note || stage.notes.length >= 500)
              return invalid("Select a match and explain its removal.");
            if (
              match.posted &&
              state.links.some(
                (l) => l.index === index && l.line === match.line && !l.stale,
              )
            )
              return conflict(
                "The approved adjustment remains posted. Review the journal before removing its match.",
              );
            stage.matches = stage.matches.filter((m) => m !== match);
            stage.notes.push({
              index,
              body: "Match removed. " + note,
              at: new Date().toISOString(),
            });
          } else if (q.op === "match") {
            if (pending || state.links.some((l) => l.stale))
              return conflict("Resolve stale matches or pending review first.");
            const line = state.books.find((b) => b.id === q.line);
            const value = money(q.amount || "");
            if (
              !line ||
              value.lte(0) ||
              value.gt(remaining.abs()) ||
              value.gt(new D(line.remaining).abs()) ||
              remaining.times(line.remaining).lte(0)
            )
              return invalid(
                "Select a same-direction posting and an amount within both open balances.",
              );
            const part = remaining.lt(0) ? value.neg() : value;
            const prior = stage.matches.find(
              (m) => m.index === index && m.line === line.id,
            );
            if (prior) prior.amount = part.plus(prior.amount).toFixed(2);
            else
              stage.matches.push({
                index,
                line: line.id,
                amount: part.toFixed(2),
                signature: line.signature,
              });
          } else {
            if (q.op === "submit") {
              if (!canPropose)
                throw new ForbiddenException(
                  "Journal preparation access is required.",
                );
              if (
                pending ||
                remaining.isZero() ||
                state.links.some((l) => l.stale) ||
                !note
              )
                return invalid(
                  "Select an unresolved item and explain the adjustment.",
                );
              const offset = options.find(
                (x) =>
                  x.id === q.offset &&
                  x.type === (remaining.lt(0) ? "EXPENSE" : "INCOME"),
              );
              if (!offset || remaining.abs().gt("9999999999.99"))
                return invalid(
                  "Select a valid offset for this line and review the amount.",
                );
              const payload = {
                index,
                amount: remaining.toFixed(2),
                book: digest(book),
                offset: offset.id,
                actor: userId,
                operationId,
                note,
                account: account.id,
                date: row.date,
              };
              const proposal = await tx.aiActionQueue.create({
                data: {
                  businessId,
                  userId,
                  actionType: "BANK_ADJUSTMENT",
                  requiresAccountantReview: true,
                  proposedPayloadJson: json(payload),
                },
              });
              stage.pending.push({
                id: proposal.id,
                index,
                actor: userId,
                book: payload.book,
                offset: offset.id,
                amount: payload.amount,
              });
            } else {
              if (!canDecide || !pending || pending.actor === userId)
                throw new ForbiddenException(
                  "Another authorized firm accountant must decide.",
                );
              const action = await tx.aiActionQueue.findFirst({
                where: {
                  id: pending.id,
                  businessId,
                  actionType: "BANK_ADJUSTMENT",
                  status: "pending",
                  userId: pending.actor,
                },
              });
              if (!action) return conflict("Proposal no longer pending.");
              const payload = action.proposedPayloadJson as Record<
                string,
                unknown
              >;
              const approve = q.op === "approve";
              if (!approve && q.op !== "reject")
                return invalid("Unsupported action.");
              let journal: string | null = null;
              if (approve) {
                const offset = options.find(
                  (x) =>
                    x.id === pending.offset &&
                    x.type === (remaining.lt(0) ? "EXPENSE" : "INCOME"),
                );
                if (
                  !offset ||
                  remaining.isZero() ||
                  !remaining.eq(pending.amount) ||
                  pending.book !== digest(book) ||
                  payload.operationId !== operationId ||
                  payload.index !== index ||
                  payload.offset !== offset.id ||
                  payload.amount !== pending.amount ||
                  payload.account !== account.id ||
                  payload.date !== row.date ||
                  payload.book !== pending.book ||
                  typeof payload.note !== "string"
                )
                  return conflict(
                    "The ledger or adjustment changed. Reject and prepare a fresh proposal.",
                  );
                const amount = remaining.abs().toNumber();
                const result = await this.accounting.createJournalEntry(
                  userId,
                  businessId,
                  {
                    date: row.date,
                    narration: "Bank adjustment · " + payload.note,
                    operationId: "bank_" + action.id,
                    lines: [
                      {
                        accountId: remaining.lt(0) ? offset.id : account.id,
                        debit: amount,
                        credit: 0,
                      },
                      {
                        accountId: remaining.lt(0) ? account.id : offset.id,
                        debit: 0,
                        credit: amount,
                      },
                    ],
                  },
                  tx,
                );
                journal = result.entry.entryNo;
                const created = result.entry.lines.find(
                  (l) => l.accountId === account.id,
                );
                book = await readBook(tx, businessId, account.id, from, to);
                const match = book.lines.find((l) => l.id === created?.id);
                if (!match || !remaining.eq(match.amount))
                  return conflict("New posting could not be reconciled.");
                stage.matches.push({
                  index,
                  line: match.id,
                  signature: match.signature,
                  amount: match.amount,
                  posted: journal,
                });
              }
              const claim = await tx.aiActionQueue.updateMany({
                where: {
                  id: action.id,
                  businessId,
                  status: "pending",
                  actionType: "BANK_ADJUSTMENT",
                },
                data: {
                  status: approve ? "approved" : "rejected",
                  resultJson: json({ reviewer: userId, journal }),
                },
              });
              if (claim.count !== 1) return conflict("Already reviewed.");
              stage.pending = stage.pending.filter((p) => p !== pending);
            }
          }
          stage.revision = randomUUID();
          await tx.postingOperation.update({
            where: { businessId_userId_operationId: key },
            data: { response: json(stage) },
          });
        }
        await tx.auditLog.create({
          data: {
            userId,
            businessId,
            organizationId: access.organizationId,
            entityType: "BankReview",
            entityId: operationId,
            action: "BANK_REVIEW_" + q.op.toUpperCase(),
            afterJson: json({ index: q.row, revision: stage?.revision }),
          },
        });
        const actions = stage?.pending.length
          ? await tx.aiActionQueue.findMany({
              where: {
                businessId,
                actionType: "BANK_ADJUSTMENT",
                status: "pending",
                id: { in: stage.pending.map((p) => p.id) },
              },
              select: { id: true, proposedPayloadJson: true },
            })
          : [];
        const state = stage ? reconcileStage(stage, book.lines) : null;
        return {
          ...base,
          account: account.id,
          queue: await queue(tx),
          version: version(),
          bookOpening: book.opening,
          bookClosing: book.closing,
          review:
            stage && state
              ? {
                  ...state,
                  opening: stage.opening,
                  closing: stage.closing,
                  openingGap: new D(stage.opening)
                    .minus(book.opening)
                    .toFixed(2),
                  closingGap: new D(stage.closing)
                    .minus(book.closing)
                    .toFixed(2),
                  notes: stage.notes,
                  pending: stage.pending.map((p) => ({
                    index: p.index,
                    amount: p.amount,
                    offset: p.offset,
                    mine: p.actor === userId,
                    stale: p.book !== digest(book),
                    note:
                      (
                        actions.find((a) => a.id === p.id)
                          ?.proposedPayloadJson as { note?: string }
                      )?.note || "",
                  })),
                }
              : null,
        };
      },
      { maxWait: 5000, timeout: 30000, isolationLevel: "Serializable" },
    );
  }
}
@Controller("intelligence/businesses/:businessId")
@UseGuards(JwtAuthGuard)
export class BankReviewController {
  constructor(private service: BankReviewService) {}
  @Post("bank")
  @Header("Cache-Control", "private, no-store")
  bank(
    @CurrentUser() u: RequestUser,
    @Param("businessId") id: string,
    @Body() q: BankInput,
  ) {
    return this.service.run(u.sub, id, q);
  }
}
