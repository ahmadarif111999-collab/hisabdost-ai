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
import { IsUUID, IsIn } from "class-validator";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { documentPdf, Paper } from "../../common/document-pdf";
import { readCommercialContact } from "../../common/commercial-contact";
import { PrismaService } from "../../prisma/prisma.service";
import { BusinessesService } from "../businesses/businesses.service";
import { BillingService } from "./firm-billing";

class CopyRequest {
  @IsIn(["pdf", "sandbox"]) format!: "pdf" | "sandbox";
  @IsUUID() operationId!: string;
}
const day = (d: Date) => d.toISOString().slice(0, 10);
const archive = (reference: string, id: string, pdf: Buffer) => {
  const sep = "hd-" + id;
  return Buffer.from(
    [
      "From: HisabDost <sender@example.invalid>",
      "To: Sandbox <preview@example.invalid>",
      "Subject: Accounting copy " + reference,
      "Message-ID: <" + id + "@example.invalid>",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="' + sep + '"',
      "",
      "--" + sep,
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Sandbox only. Attached is the accounting copy for " + reference + ".",
      "",
      "--" + sep,
      "Content-Type: application/pdf",
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: attachment; filename="' + reference + '.pdf"',
      "",
      ...(pdf.toString("base64").match(/.{1,76}/g) || []),
      "--" + sep + "--",
      "",
    ].join("\r\n"),
  );
};
@Injectable()
export class CopiesService {
  constructor(
    private db: PrismaService,
    private businesses: BusinessesService,
    private billing: BillingService,
  ) {}
  private async resolve(userId: string, scope: string, reference: string) {
    const member = await this.billing.access(userId);
    const organizationId = member.organizationId;
    if (scope === "firm") {
      const entry = await this.db.firmBillingEntry.findFirst({
        where: {
          firmId: organizationId,
          reference,
          client: { organizationId },
        },
        include: { invoice: { select: { reference: true } } },
      });
      if (!entry) throw new NotFoundException("Firm reference unavailable.");
      const paper: Paper = {
        title: entry.invoice ? "Firm fee receipt" : "Professional fee invoice",
        reference,
        issuer: entry.firmName,
        party: "Client  /  " + entry.clientName,
        details: [
          "Issued  /  " + day(entry.issued),
          entry.due
            ? "Due  /  " + day(entry.due)
            : "Invoice  /  " + entry.invoice!.reference,
        ],
        rows: [{ label: entry.description, value: entry.amount.toFixed(2) }],
        total: entry.currency + " " + entry.amount.toFixed(2),
      };
      return {
        where: {
          organizationId,
          businessId: null,
          entityType: "FeeCopy",
          entityId: entry.id,
        },
        paper,
        created: entry.createdAt,
      };
    }
    const access = await this.businesses.getVoucherAccess(userId, scope);
    if (
      access.business.organizationId !== organizationId ||
      !access.firmMembership
    )
      throw new ForbiddenException("Firm access required.");
    const link = await this.db.businessReference.findFirst({
      where: {
        businessId: scope,
        referenceNo: reference,
        entityType: "invoice",
      },
    });
    if (!link) throw new NotFoundException("Invoice unavailable.");
    const inv = await this.db.invoice.findFirst({
      where: {
        businessId: scope,
        id: link.entityId,
        status: { in: ["SENT", "OVERDUE", "PAID"] },
      },
      include: { items: { orderBy: { id: "asc" } } },
    });
    if (!inv) throw new NotFoundException("Posted invoice unavailable.");
    const audit = await this.db.auditLog.findFirst({
      where: {
        businessId: scope,
        entityType: "Invoice",
        entityId: inv.id,
        action: "SALES_INVOICE_POSTED",
      },
    });
    const contact = readCommercialContact(audit?.afterJson, inv.customerId);
    if (!contact?.party)
      throw new ConflictException(
        "A posting-time billing contact is required. Review this historical invoice manually.",
      );
    const paper: Paper = {
      title: "Sales invoice",
      reference,
      issuer: contact.company.name,
      party: "Bill to  /  " + contact.party.name,
      details: [
        contact.party.address || "",
        contact.party.email || "",
        "Issued  /  " + day(inv.invoiceDate),
        inv.dueDate ? "Due  /  " + day(inv.dueDate) : "",
        inv.notes || "",
      ].filter(Boolean),
      rows: [
        ...inv.items.map((i) => ({
          label:
            i.description +
            "  /  " +
            i.quantity.toString() +
            " x " +
            i.unitPrice.toFixed(2),
          value: i.lineTotal.toFixed(2),
        })),
        { label: "Before discounts", value: inv.subtotal.toFixed(2) },
        { label: "Discount", value: inv.discountAmount.toFixed(2) },
        { label: "Sales tax", value: inv.taxAmount.toFixed(2) },
      ],
      total: contact.company.currency + " " + inv.totalAmount.toFixed(2),
    };
    return {
      where: {
        organizationId,
        businessId: scope,
        entityType: "SalesInvoiceCopy",
        entityId: inv.id,
      },
      paper,
      created: inv.createdAt,
    };
  }
  async history(userId: string, scope: string, ref: string) {
    const { where } = await this.resolve(userId, scope, ref);
    return this.db.auditLog.findMany({
      where,
      select: {
        createdAt: true,
        action: true,
        user: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }
  async create(userId: string, scope: string, ref: string, d: CopyRequest) {
    const { where, paper, created } = await this.resolve(userId, scope, ref);
    const pdf = await documentPdf(paper, created);
    const mail = d.format === "sandbox";
    const output = mail ? archive(ref, d.operationId, pdf) : pdf;
    if (output.length > 2800000)
      throw new BadRequestException(
        "Copy is too large. Use the browser print view.",
      );
    const action = mail ? "SANDBOX_EMAIL_PREPARED" : "PDF_GENERATED";
    // No network delivery. A captured message is never marked sent.
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${where.organizationId}),hashtext(${d.operationId}))`;
      const prior = await tx.auditLog.findFirst({
        where: {
          organizationId: where.organizationId,
          userId,
          entityType: { in: ["FeeCopy", "SalesInvoiceCopy"] },
          afterJson: { path: ["operationId"], equals: d.operationId },
        },
      });
      if (prior) {
        if (
          prior.action !== action ||
          prior.entityId !== where.entityId ||
          prior.entityType !== where.entityType ||
          prior.businessId !== where.businessId
        )
          throw new ConflictException(
            "This request was used for a different copy.",
          );
        return;
      }
      await tx.auditLog.create({
        data: {
          ...where,
          userId,
          action,
          afterJson: {
            operationId: d.operationId,
            reference: ref,
            destination: mail ? "preview@example.invalid" : null,
          },
        },
      });
    });
    return {
      filename: ref + (mail ? ".eml" : ".pdf"),
      mimeType: mail ? "message/rfc822" : "application/pdf",
      contentBase64: output.toString("base64"),
    };
  }
}
@Controller("copies/:scope/:ref")
@UseGuards(JwtAuthGuard)
export class CopiesController {
  constructor(private service: CopiesService) {}
  @Get() history(
    @CurrentUser() u: RequestUser,
    @Param("scope") s: string,
    @Param("ref") ref: string,
  ) {
    return this.service.history(u.sub, s, ref);
  }
  @Post() create(
    @CurrentUser() u: RequestUser,
    @Param("scope") s: string,
    @Param("ref") ref: string,
    @Body() d: CopyRequest,
  ) {
    return this.service.create(u.sub, s, ref, d);
  }
}
