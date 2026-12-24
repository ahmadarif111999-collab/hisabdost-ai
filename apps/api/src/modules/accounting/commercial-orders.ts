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
import { CommercialOrder, Prisma } from "@prisma/client";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { createHash, randomUUID } from "node:crypto";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import {
  accountChain,
  purchaseCostAccount,
  purchasePaymentAccount,
} from "../../common/commercial-purchase.util";
import { newPostingReference } from "../../common/accounting-posting.util";
import { validateJournalDimensions } from "../../common/accounting-dimensions.util";
import { PrismaService } from "../../prisma/prisma.service";
import { BusinessesService } from "../businesses/businesses.service";
import { InvoicesService } from "../invoices/invoices.service";
import { CreateInvoiceItemDto } from "../invoices/dto/create-invoice.dto";
import { invoiceAmounts } from "../invoices/invoice-amounts.util";
import { ReferenceNumbersService } from "../reference-numbers/reference-numbers.service";
import { CommercialPurchasesService } from "./commercial-purchases.service";

const kinds = [
  "sales_order",
  "purchase_order",
  "sales_draft",
  "purchase_draft",
];
const firmRoles = [
  "OWNER",
  "ADMIN",
  "ACCOUNTANT",
  "FIRM_OWNER",
  "FIRM_PARTNER",
  "FIRM_MANAGER",
  "FIRM_ACCOUNTANT",
  "SUPER_ADMIN",
];
class OrderInput {
  @IsIn(kinds) kind!: string;
  @IsUUID() requestId!: string;
  @IsString() partyId!: string;
  @IsString() controlId!: string;
  @IsDateString({ strict: true }) date!: string;
  @IsOptional() @IsDateString({ strict: true }) dueDate?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsString() @MaxLength(200) supplierReference?: string;
  @IsOptional() @IsIn(["recoverable", "nonrecoverable"]) taxTreatment?:
    | "recoverable"
    | "nonrecoverable";
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateInvoiceItemDto)
  items!: CreateInvoiceItemDto[];
}
class Decision {
  @IsInt() @Min(1) version!: number;
  @IsIn(["submit", "approve", "reject", "convert"]) action!: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsString() @MaxLength(200) supplierReference?: string;
}
type Tx = Prisma.TransactionClient;
type Payload = Omit<OrderInput, "requestId"> & {
  labels: Record<string, string>;
};

@Injectable()
export class CommercialOrdersService {
  constructor(
    private db: PrismaService,
    private businesses: BusinessesService,
    private refs: ReferenceNumbersService,
    private invoices: InvoicesService,
    private bills: CommercialPurchasesService,
  ) {}

  private async access(userId: string, businessId: string) {
    const a = await this.businesses.getVoucherAccess(userId, businessId);
    const firm =
      !!a.firmMembership && firmRoles.includes(a.firmMembership.role);
    if (
      !firm &&
      !["CLIENT_MANAGER", "CLIENT_OWNER"].includes(
        a.clientMembership?.role || "",
      )
    )
      throw new ForbiddenException("Accounting access required.");
    return {
      firm,
      currency: a.business.baseCurrency,
      taxRegistered: a.business.isSalesTaxRegistered,
    };
  }

  private async validate(
    tx: Tx,
    businessId: string,
    input: OrderInput,
    access: Awaited<ReturnType<CommercialOrdersService["access"]>>,
  ) {
    const { requestId, ...data } = input;
    if (
      !kinds.includes(data.kind) ||
      !data.partyId ||
      !data.controlId ||
      !/^\d{4}-\d\d-\d\d$/.test(data.date) ||
      (data.dueDate &&
        (!/^\d{4}-\d\d-\d\d$/.test(data.dueDate) || data.dueDate < data.date))
    )
      throw new BadRequestException("Check the party, account and dates.");
    const { total, tax } = invoiceAmounts(data.items);
    const sale = data.kind.startsWith("sales");
    if (sale && (data.taxTreatment || data.supplierReference))
      throw new BadRequestException("Unexpected supplier details.");
    if (
      tax.gt(0) &&
      (!access.firm ||
        ((sale || data.taxTreatment === "recoverable") &&
          !access.taxRegistered))
    )
      throw new ForbiddenException(
        "Tax requires appropriate firm and company access.",
      );
    const where = { id: data.partyId, businessId, isActive: true };
    const party = sale
      ? await tx.customer.findFirst({ where })
      : await tx.vendor.findFirst({ where });
    if (!party)
      throw new BadRequestException("Select an active party in this company.");
    const accounts = await tx.account.findMany({ where: { businessId } });
    if (sale) {
      const control = accountChain(accounts, data.controlId, access.firm);
      if (
        control[0].type !== "ASSET" ||
        !control.some((a) => a.code === "1100")
      )
        throw new BadRequestException("Select a receivable control account.");
    } else
      purchasePaymentAccount(accounts, data.controlId, "payable", access.firm);
    await validateJournalDimensions(tx, businessId, data.items);
    const centres = await tx.costCentre.findMany({
      where: {
        businessId,
        isActive: true,
        id: {
          in: data.items.flatMap((i) =>
            i.costCentreId ? [i.costCentreId] : [],
          ),
        },
      },
    });
    const labels: Record<string, string> = {};
    for (const row of data.items) {
      if (!row.accountId)
        throw new BadRequestException("Choose a line account.");
      const account = sale
        ? accountChain(accounts, row.accountId, access.firm)[0]
        : purchaseCostAccount(accounts, row.accountId, "purchase", access.firm);
      if (sale && account.type !== "INCOME")
        throw new BadRequestException("Select an income account.");
      labels[account.id] = account.code + " · " + account.name;
    }
    const control = accounts.find((a) => a.id === data.controlId)!;
    labels[control.id] = control.code + " · " + control.name;
    for (const c of centres) labels[c.id] = c.code + " · " + c.name;
    return {
      amount: total,
      currency: access.currency,
      partyId: party.id,
      partyName: party.name,
      payload: JSON.parse(
        JSON.stringify({ ...data, labels }),
      ) as Prisma.InputJsonValue,
    };
  }

  private async audit(
    tx: Tx,
    o: CommercialOrder,
    userId: string,
    action: string,
    reason?: string,
  ) {
    await tx.auditLog.create({
      data: {
        businessId: o.businessId,
        userId,
        entityType: "CommercialOrder",
        entityId: o.id,
        action: "ORDER_" + action,
        afterJson: {
          version: o.version,
          reference: o.referenceNo,
          state: o.state,
          reason: reason || null,
          postedReference: o.postedReference,
          journalReference: o.journalReference,
          ...(["CREATED", "REVISED"].includes(action)
            ? { payload: o.payload }
            : {}),
        },
      },
    });
  }

  async save(
    userId: string,
    businessId: string,
    input: OrderInput,
    id?: string,
    version?: number,
  ) {
    const access = await this.access(userId, businessId);
    const requestHash = createHash("sha256")
      .update(JSON.stringify(input))
      .digest("hex");
    const existing = async () => {
      const prior = await this.db.commercialOrder.findFirst({
        where: { businessId, createdById: userId, requestId: input.requestId },
      });
      if (prior && prior.requestHash !== requestHash)
        throw new ConflictException(
          "This save was already used for different details.",
        );
      return prior;
    };
    if (!id) {
      const prior = await existing();
      if (prior) return prior;
    }
    try {
      return await this.db.$transaction(async (tx) => {
        const values = await this.validate(tx, businessId, input, access);
        if (id) {
          if (!Number.isInteger(version) || !version)
            throw new BadRequestException("Revision required.");
          const revised = await tx.commercialOrder.updateMany({
            where: {
              id,
              businessId,
              createdById: userId,
              version,
              kind: input.kind,
              state: { in: ["DRAFT", "REJECTED"] },
            },
            data: { ...values, state: "DRAFT", version: { increment: 1 } },
          });
          if (!revised.count)
            throw new ConflictException(
              "Only the latest draft or rejected document can be edited by its author.",
            );
          const row = await tx.commercialOrder.findFirstOrThrow({
            where: { businessId, id },
          });
          await this.audit(tx, row, userId, "REVISED");
          return row;
        }
        const orderId = randomUUID();
        const referenceNo = await newPostingReference(
          tx,
          this.refs,
          businessId,
          input.kind,
          orderId,
          new Date(input.date),
        );
        const row = await tx.commercialOrder.create({
          data: {
            ...values,
            id: orderId,
            businessId,
            createdById: userId,
            kind: input.kind,
            referenceNo,
            requestId: input.requestId,
            requestHash,
          },
        });
        await this.audit(tx, row, userId, "CREATED");
        return row;
      });
    } catch (error) {
      if (!id) {
        const prior = await existing();
        if (prior) return prior;
      }
      throw error;
    }
  }

  async list(userId: string, businessId: string) {
    const { firm } = await this.access(userId, businessId);
    const rows = await this.db.commercialOrder.findMany({
      where: { businessId },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    });
    return {
      businessId,
      firm,
      rows: rows.map(
        ({ requestId, requestHash, createdById, approvedById, ...row }) => ({
          ...row,
          mine: createdById === userId,
        }),
      ),
    };
  }

  async history(userId: string, businessId: string, id: string) {
    await this.access(userId, businessId);
    const events = await this.db.auditLog.findMany({
      where: { businessId, entityType: "CommercialOrder", entityId: id },
      orderBy: { createdAt: "asc" },
      select: {
        action: true,
        createdAt: true,
        afterJson: true,
        user: { select: { name: true } },
      },
    });
    return {
      businessId,
      id,
      events: events.map((e) => ({
        action: e.action,
        date: e.createdAt,
        actor: e.user?.name,
        reason: (e.afterJson as { reason?: string } | null)?.reason,
      })),
    };
  }

  async decide(userId: string, businessId: string, id: string, d: Decision) {
    const access = await this.access(userId, businessId);
    const read = () =>
      this.db.commercialOrder.findFirst({ where: { businessId, id } });
    const row = await read();
    if (!row) throw new NotFoundException("Document unavailable.");
    const mine = row.createdById === userId;
    if (d.action === "submit" && !mine)
      throw new ForbiddenException("Only the author can submit.");
    if (["approve", "reject"].includes(d.action) && (!access.firm || mine))
      throw new ForbiddenException(
        "A different firm accountant must review this document.",
      );
    if (d.action === "convert" && !access.firm)
      throw new ForbiddenException(
        "Firm accounting access required for conversion.",
      );
    if (d.action === "reject" && !d.reason?.trim())
      throw new BadRequestException("Explain what needs correction.");
    const next = (
      {
        submit: "SUBMITTED",
        approve: "APPROVED",
        reject: "REJECTED",
        convert: "POSTED",
      } as Record<string, string>
    )[d.action];
    if (row.state === next && row.version === d.version + 1) return row;
    const expected =
      d.action === "convert"
        ? "APPROVED"
        : d.action === "submit"
          ? "DRAFT"
          : "SUBMITTED";
    if (row.state !== expected || row.version !== d.version)
      throw new ConflictException(
        "Document changed. Refresh before continuing.",
      );
    const advance = async (
      tx: Tx,
      posting?: {
        postedId: string;
        postedReference: string;
        journalReference: string;
      },
    ) => {
      const change = await tx.commercialOrder.updateMany({
        where: { id, businessId, state: expected, version: d.version },
        data: {
          state: next,
          version: { increment: 1 },
          ...(d.action === "approve" ? { approvedById: userId } : {}),
          ...posting,
        },
      });
      if (!change.count)
        throw new ConflictException(
          "Another action has already been recorded.",
        );
      const current = await tx.commercialOrder.findFirstOrThrow({
        where: { businessId, id },
      });
      await this.audit(
        tx,
        current,
        userId,
        next,
        d.action === "reject" ? d.reason?.trim() : undefined,
      );
      return current;
    };
    try {
      if (d.action !== "convert")
        return await this.db.$transaction((tx) => advance(tx));
      if (access.currency !== row.currency)
        throw new ConflictException(
          "Company currency changed. Do not post this document.",
        );
      const data = row.payload as unknown as Payload;
      const payload = {
        operationId: randomUUID(),
        items: data.items,
        dueDate: data.dueDate,
        notes: data.notes,
      };
      if (
        !invoiceAmounts(data.items).total.eq(row.amount) ||
        data.partyId !== row.partyId ||
        data.kind !== row.kind
      )
        throw new ConflictException(
          "Approved total or identity changed. Review required.",
        );
      // The conditional update and audit must commit in the same transaction as the journal.
      const link = async (
        tx: Tx,
        postedId: string,
        postedReference: string,
        journalReference: string,
      ) => {
        await advance(tx, { postedId, postedReference, journalReference });
      };
      if (row.kind.startsWith("sales")) {
        await this.invoices.create(
          userId,
          businessId,
          {
            ...payload,
            customerId: data.partyId,
            invoiceDate: data.date,
            receivableAccountId: data.controlId,
          },
          link,
        );
      } else {
        const supplierReference =
          data.supplierReference?.trim() || d.supplierReference?.trim();
        if (!supplierReference)
          throw new BadRequestException(
            "Enter the supplier invoice reference.",
          );
        await this.bills.create(
          userId,
          businessId,
          {
            ...payload,
            date: data.date,
            vendorId: data.partyId,
            kind: "purchase",
            paymentMode: "payable",
            paymentAccountId: data.controlId,
            supplierReference,
            taxTreatment: data.taxTreatment || "nonrecoverable",
          },
          link,
        );
      }
      return await read();
    } catch (error) {
      const latest = await read();
      if (latest?.state === next && latest.version === d.version + 1)
        return latest;
      throw error;
    }
  }
}

@Controller("commercial-orders/businesses/:businessId")
@UseGuards(JwtAuthGuard)
export class CommercialOrdersController {
  constructor(private readonly service: CommercialOrdersService) {}
  @Get() list(@CurrentUser() u: RequestUser, @Param("businessId") b: string) {
    return this.service.list(u.sub, b);
  }
  @Get(":id/history") history(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("id") id: string,
  ) {
    return this.service.history(u.sub, b, id);
  }
  @Post() save(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Body() data: OrderInput,
  ) {
    return this.service.save(u.sub, b, data);
  }
  @Post(":id/revise/:version") revise(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("id") id: string,
    @Param("version") version: string,
    @Body() data: OrderInput,
  ) {
    return this.service.save(u.sub, b, data, id, Number(version));
  }
  @Post(":id/decision") decide(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("id") id: string,
    @Body() data: Decision,
  ) {
    return this.service.decide(u.sub, b, id, data);
  }
}
