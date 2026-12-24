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
  Res,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import type { Response } from "express";
import { Matches } from "class-validator";
import { basename, resolve } from "node:path";
import { readFile, realpath } from "node:fs/promises";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { PrismaService } from "../../prisma/prisma.service";
import { BusinessesService } from "../businesses/businesses.service";
import { OcrService } from "../ocr/ocr.service";
type Tx = Prisma.TransactionClient;
class LinkFile {
  @Matches(/^DOC-\d{4}-\d{6,}$/) document!: string;
}
const resolution = "application/x-hisabdost-manual-resolution";
const missing = () =>
  new NotFoundException("Reference unavailable in this company.");
const types = [
  "journal",
  "receipt",
  "payment",
  "invoice",
  "purchase",
  "expense",
  "sales_order",
  "purchase_order",
  "sales_draft",
  "purchase_draft",
  "credit_note",
  "debit_note",
];
@Injectable()
export class EvidenceService {
  constructor(
    private db: PrismaService,
    private businesses: BusinessesService,
    private config: ConfigService,
    private ocr: OcrService,
  ) {}
  private async access(userId: string, businessId: string) {
    const a = await this.businesses.getVoucherAccess(userId, businessId);
    if (
      !["CLIENT_OWNER", "CLIENT_MANAGER"].includes(
        a.clientMembership?.role || "",
      ) &&
      ![
        "OWNER",
        "ADMIN",
        "ACCOUNTANT",
        "FIRM_OWNER",
        "FIRM_PARTNER",
        "FIRM_MANAGER",
        "FIRM_ACCOUNTANT",
        "SUPER_ADMIN",
      ].includes(a.firmMembership?.role || "")
    )
      throw new ForbiddenException(
        "Accounting access required for supporting files.",
      );
    return a.business;
  }
  private async target(tx: Tx, businessId: string, referenceNo: string) {
    let r = await tx.businessReference.findFirst({
      where: { businessId, referenceNo, entityType: { in: types } },
    });
    if (!r) throw missing();
    if (r.entityType === "journal") {
      const j = await tx.journalEntry.findFirst({
        where: { businessId, id: r.entityId, status: "POSTED" },
      });
      if (!j) throw missing();
      const source =
        j.sourceType === "customer_payment"
          ? "receipt"
          : j.sourceType === "supplier_payment"
            ? "payment"
            : j.sourceType;
      const sourceKey = ["credit_note", "debit_note"].includes(source)
        ? j.id
        : j.sourceId;
      if (
        sourceKey &&
        [
          "invoice",
          "purchase",
          "expense",
          "receipt",
          "payment",
          "credit_note",
          "debit_note",
        ].includes(source)
      ) {
        const original = await tx.businessReference.findFirst({
          where: { businessId, entityType: source, entityId: sourceKey },
        });
        if (original) r = original;
      }
    }
    const where = { businessId, id: r.entityId },
      type = r.entityType;
    const exists =
      type === "journal"
        ? true
        : type === "invoice"
          ? await tx.invoice.count({ where })
          : ["purchase", "expense"].includes(type)
            ? await tx.expense.count({ where: { ...where, kind: type } })
            : ["receipt", "payment"].includes(type)
              ? await tx.payment.count({ where })
              : ["credit_note", "debit_note"].includes(type)
                ? await tx.journalEntry.count({
                    where: { ...where, sourceType: type, status: "POSTED" },
                  })
                : await tx.commercialOrder.count({
                    where: { ...where, kind: type },
                  });
    if (!exists) throw missing();
    return r;
  }
  async list(userId: string, businessId: string, reference: string) {
    await this.access(userId, businessId);
    return this.db.$transaction(
      async (tx) => {
        const r = await this.target(tx, businessId, reference);
        const free = { linkedEntityId: null, linkedEntityType: null };
        const docs = await tx.document.findMany({
          where: {
            businessId,
            NOT: { fileType: resolution },
            OR: [
              free,
              { linkedEntityType: r.entityType, linkedEntityId: r.entityId },
            ],
          },
          select: { id: true, originalFilename: true, linkedEntityId: true },
          orderBy: { createdAt: "desc" },
        });
        const refs = await tx.businessReference.findMany({
          where: {
            businessId,
            entityType: "document",
            entityId: { in: docs.map((d) => d.id) },
          },
        });
        const byId = new Map(
          refs.map((item) => [item.entityId, item.referenceNo]),
        );
        return {
          businessId,
          target: r.referenceNo,
          files: docs.flatMap((d) =>
            byId.has(d.id)
              ? [
                  {
                    reference: byId.get(d.id)!,
                    filename: d.originalFilename,
                    linked: !!d.linkedEntityId,
                  },
                ]
              : [],
          ),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
  private async file(tx: Tx, businessId: string, referenceNo: string) {
    const r = await tx.businessReference.findFirst({
      where: { businessId, referenceNo, entityType: "document" },
    });
    if (!r) throw missing();
    const file = await tx.document.findFirst({
      where: { businessId, id: r.entityId },
    });
    if (!file || file.fileType === resolution) throw missing();
    return file;
  }
  async link(
    userId: string,
    businessId: string,
    reference: string,
    docNo: string,
  ) {
    const b = await this.access(userId, businessId);
    return this.db.$transaction(async (tx) => {
      const r = await this.target(tx, businessId, reference),
        file = await this.file(tx, businessId, docNo);
      const data = {
        linkedEntityId: r.entityId,
        linkedEntityType: r.entityType,
      };
      const result = await tx.document.updateMany({
        where: {
          id: file.id,
          businessId,
          linkedEntityId: null,
          linkedEntityType: null,
        },
        data,
      });
      if (!result.count) {
        const prior = await tx.document.count({
          where: { businessId, id: file.id, ...data },
        });
        if (prior) return { reference: r.referenceNo, document: docNo };
        throw new ConflictException(
          "This file has already been linked. Refresh the list.",
        );
      }
      if (["purchase", "expense"].includes(r.entityType)) {
        const changed = await tx.expense.updateMany({
          where: { businessId, id: r.entityId, documentId: null },
          data: { documentId: file.id },
        });
        if (!changed.count)
          throw new ConflictException(
            "This voucher already has a document or a manual resolution.",
          );
      }
      await tx.auditLog.create({
        data: {
          businessId,
          userId,
          organizationId: b.organizationId,
          entityType: "Document",
          entityId: file.id,
          action: "SUPPORTING_FILE_LINKED",
          afterJson: { document: docNo, reference: r.referenceNo, ...data },
        },
      });
      return { reference: r.referenceNo, document: docNo };
    });
  }
  async download(
    userId: string,
    businessId: string,
    reference: string,
    mode: string,
    res: Response,
  ) {
    if (!["preview", "download"].includes(mode)) throw missing();
    const b = await this.access(userId, businessId);
    const doc = await this.file(this.db, businessId, reference);
    const url = doc.fileUrl;
    let data: Buffer;
    try {
      if (url.startsWith("blob-private://")) {
        const key = url.slice("blob-private://".length);
        if (!key.startsWith("documents/" + businessId + "/")) throw missing();
        data = await this.ocr.readPrivateBlob(key);
      } else {
        if (
          process.env.VERCEL === "1" ||
          !/^([a-f0-9-]{36})(\.[a-z0-9]{1,10})?$/.test(basename(url))
        )
          throw missing();
        const expected = resolve(
          this.config.get<string>("UPLOAD_DIR") || "uploads",
          basename(url),
        );
        if (expected !== url || (await realpath(url)) !== expected)
          throw missing();
        data = await readFile(expected);
      }
    } catch {
      throw new ServiceUnavailableException(
        "The private file is unavailable. Check storage or the original upload.",
      );
    }
    let mime = "application/octet-stream";
    if (data.subarray(0, 5).toString() === "%PDF-") mime = "application/pdf";
    else if (data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
      mime = "image/png";
    else if (data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")))
      mime = "image/jpeg";
    else if (doc.fileType === "text/plain") mime = "text/plain";
    if (mode === "preview" && mime === "application/octet-stream")
      throw new BadRequestException(
        "Only PDF, PNG, JPEG and text previews are supported.",
      );
    await this.db.auditLog.create({
      data: {
        businessId,
        userId,
        organizationId: b.organizationId,
        entityType: "Document",
        entityId: doc.id,
        action: mode === "preview" ? "DOCUMENT_PREVIEW" : "DOCUMENT_DOWNLOAD",
        afterJson: { reference },
      },
    });
    res.set({
      "Content-Type": mime,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Disposition":
        'attachment; filename="' +
        reference.replace(/[^A-Za-z0-9_-]/g, "") +
        '"',
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    res.send(data);
  }
}
@Controller("evidence/businesses/:businessId/:ref")
@UseGuards(JwtAuthGuard)
export class EvidenceController {
  constructor(private files: EvidenceService) {}
  @Get() list(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("ref") ref: string,
  ) {
    return this.files.list(u.sub, b, ref);
  }
  @Post() link(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("ref") ref: string,
    @Body() d: LinkFile,
  ) {
    return this.files.link(u.sub, b, ref, d.document);
  }
  @Get(":mode") download(
    @CurrentUser() u: RequestUser,
    @Param("businessId") b: string,
    @Param("ref") ref: string,
    @Param("mode") mode: string,
    @Res() res: Response,
  ) {
    return this.files.download(u.sub, b, ref, mode, res);
  }
}
