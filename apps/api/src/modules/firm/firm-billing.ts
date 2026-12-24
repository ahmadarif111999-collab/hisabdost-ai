import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from "class-validator";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { PrismaService } from "../../prisma/prisma.service";
import { BusinessesService } from "../businesses/businesses.service";
import { pakistanToday } from "../accounting/party-subledgers.service";

class Entry {
  @IsUUID() operationId!: string;
  @IsString() clientId!: string;
  @IsOptional() @IsUUID() invoiceId?: string;
  @IsString() @MaxLength(500) description!: string;
  @Matches(/^\d{1,15}(?:\.\d{1,2})?$/) amount!: string;
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d\d-\d\d$/) issued!: string;
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d\d-\d\d$/)
  due?: string;
}
const Decimal = Prisma.Decimal.clone({ precision: 60 });
const date = (d: Date) => d.toISOString().slice(0, 10);
@Injectable()
export class BillingService {
  constructor(
    private db: PrismaService,
    private businesses: BusinessesService,
  ) {}
  async access(userId: string) {
    const member = await this.businesses.ensureFirmUser(userId);
    if (
      ![
        "OWNER",
        "ADMIN",
        "ACCOUNTANT",
        "FIRM_OWNER",
        "FIRM_PARTNER",
        "FIRM_MANAGER",
        "FIRM_ACCOUNTANT",
        "SUPER_ADMIN",
      ].includes(member.role) && !member.extraAccess?.includes("FIRM_BILLING")
    )
      throw new ForbiddenException("Firm accounting access required.");
    return member;
  }
  async register(userId: string) {
    const { organizationId: firmId, organization } = await this.access(userId);
    const [clients, entries] = await this.db.$transaction(
      [
        this.db.business.findMany({
          where: { organizationId: firmId, status: "active" },
          orderBy: { name: "asc" },
          select: { id: true, name: true, baseCurrency: true },
        }),
        this.db.firmBillingEntry.findMany({
          where: {
            firmId,
            invoiceId: null,
            client: { organizationId: firmId },
          },
          orderBy: [{ issued: "desc" }, { createdAt: "desc" }],
          include: {
            receipts: { where: { firmId }, orderBy: { issued: "asc" } },
          },
        }),
      ],
      { isolationLevel: "RepeatableRead" },
    );
    const totals = new Map<
      string,
      { open: Prisma.Decimal; overdue: Prisma.Decimal; paid: Prisma.Decimal }
    >();
    const today = pakistanToday();
    const invoices = entries.map((e) => {
      const paid = e.receipts.reduce(
          (sum, r) => sum.plus(r.amount),
          new Decimal(0),
        ),
        left = new Decimal(e.amount).minus(paid);
      if (!e.due || left.lt(0))
        throw new ConflictException("Review inconsistent firm receipts.");
      const overdue = left.gt(0) && date(e.due) < today;
      const t = totals.get(e.currency) || {
        open: new Decimal(0),
        overdue: new Decimal(0),
        paid: new Decimal(0),
      };
      t.open = t.open.plus(left);
      t.paid = t.paid.plus(paid);
      if (overdue) t.overdue = t.overdue.plus(left);
      totals.set(e.currency, t);
      return {
        id: e.id,
        reference: e.reference,
        clientId: e.clientId,
        client: e.clientName,
        issued: date(e.issued),
        due: date(e.due),
        currency: e.currency,
        description: e.description,
        amount: e.amount.toFixed(2),
        paid: paid.toFixed(2),
        balance: left.toFixed(2),
        overdue,
        receipts: e.receipts.map((r) => ({
          reference: r.reference,
          issued: date(r.issued),
          description: r.description,
          amount: r.amount.toFixed(2),
        })),
      };
    });
    return {
      firm: organization.name,
      today,
      clients,
      invoices,
      totals: Array.from(totals, ([currency, t]) => ({
        currency,
        open: t.open.toFixed(2),
        overdue: t.overdue.toFixed(2),
        paid: t.paid.toFixed(2),
      })),
    };
  }
  async record(userId: string, d: Entry) {
    const { organizationId: firmId, organization } = await this.access(userId);
    if (
      !d.operationId ||
      !d.description?.trim() ||
      !d.clientId ||
      !/^\d{1,15}(?:\.\d{1,2})?$/.test(d.amount) ||
      !new Decimal(d.amount).gt(0) ||
      d.issued > pakistanToday() ||
      (d.invoiceId ? !!d.due : !d.due || d.due < d.issued)
    )
      throw new BadRequestException(
        "Review client, service or receipt details, dates and positive amount.",
      );
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          userId,
          d.clientId,
          d.invoiceId,
          d.issued,
          d.due,
          d.description,
          d.amount,
        ]),
      )
      .digest("hex");
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${firmId}),hashtext('firm-billing'))`;
      const client = await tx.business.findFirst({
        where: { id: d.clientId, organizationId: firmId, status: "active" },
      });
      if (!client) throw new NotFoundException("Select an active firm client.");
      const prior = await tx.firmBillingEntry.findUnique({
        where: { firmId_operationId: { firmId, operationId: d.operationId } },
      });
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          throw new ConflictException(
            "This request was already used for different details.",
          );
        return { reference: prior.reference };
      }
      const parent = d.invoiceId
        ? await tx.firmBillingEntry.findFirst({
            where: {
              firmId,
              id: d.invoiceId,
              clientId: client.id,
              invoiceId: null,
            },
            include: { receipts: true },
          })
        : null;
      if (d.invoiceId) {
        if (!parent || date(parent.issued) > d.issued)
          throw new BadRequestException(
            "Select an existing invoice for this client issued by the payment date.",
          );
        const balance = parent.receipts.reduce(
          (n, r) => n.minus(r.amount),
          new Decimal(parent.amount),
        );
        if (balance.lt(d.amount))
          throw new ConflictException(
            "Payment exceeds the outstanding fee. Refresh the register.",
          );
      }
      const prefix = (parent ? "FRC-" : "FEE-") + d.issued.slice(0, 4) + "-";
      const n = await tx.firmBillingEntry.count({
        where: { firmId, reference: { startsWith: prefix } },
      });
      const reference = prefix + String(n + 1).padStart(6, "0");
      const entry = await tx.firmBillingEntry.create({
        data: {
          firmId,
          clientId: client.id,
          firmName: parent?.firmName || organization.name,
          clientName: parent?.clientName || client.legalName || client.name,
          createdById: userId,
          reference,
          operationId: d.operationId,
          fingerprint,
          invoiceId: parent?.id,
          issued: new Date(d.issued),
          due: d.due ? new Date(d.due) : null,
          description: d.description.trim(),
          amount: d.amount,
          currency: parent?.currency || client.baseCurrency,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: firmId,
          userId,
          entityType: "FirmBillingEntry",
          entityId: entry.id,
          action: parent ? "FIRM_FEE_RECEIVED" : "FIRM_FEE_ISSUED",
          afterJson: {
            reference,
            invoice: parent?.reference || null,
            amount: d.amount,
            currency: entry.currency,
            clientId: client.id,
          },
        },
      });
      return { reference };
    });
  }
}
@Controller("firm/billing")
@UseGuards(JwtAuthGuard)
export class BillingController {
  constructor(private billing: BillingService) {}
  @Get() register(@CurrentUser() u: RequestUser) {
    return this.billing.register(u.sub);
  }
  @Post() record(@CurrentUser() u: RequestUser, @Body() d: Entry) {
    return this.billing.record(u.sub, d);
  }
}
