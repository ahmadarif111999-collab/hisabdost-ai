import {
  Body,
  Controller,
  ForbiddenException,
  Post,
  UseGuards,
} from "@nestjs/common";
import { IsString, Length } from "class-validator";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { PrismaService } from "../../prisma/prisma.service";
import { AccountingService } from "./accounting.service";
class Search {
  @IsString() @Length(1, 100) businessId!: string;
  @IsString() @Length(2, 72) term!: string;
}
const targets = new Map([
  ["journal", "/journals/reference/"],
  ["invoice", "/invoices/reference/"],
  ["purchase", "/purchases/reference/"],
  ["expense", "/expenses/reference/"],
  ["payment", "/cash-bank?reference="],
  ["receipt", "/cash-bank?reference="],
  ["sales_order", "/orders"],
  ["purchase_order", "/orders"],
  ["purchase_draft", "/orders"],
  ["sales_draft", "/orders"],
]);
@Controller("workspace")
@UseGuards(JwtAuthGuard)
export class WorkspaceSearch {
  constructor(
    private db: PrismaService,
    private accounting: AccountingService,
  ) {}
  @Post("search")
  async search(@CurrentUser() user: RequestUser, @Body() dto: Search) {
    const { businessId } = dto;
    const term = dto.term.trim();
    if (
      !(await this.accounting.journalPermission(user.sub, businessId)).canPost
    )
      throw new ForbiddenException(
        "Use the authorized registers for this company.",
      );
    if (term.length < 2) return [];
    const match = {
      contains: term.replace(/[\\%_]/g, "\\$&"),
      mode: "insensitive" as const,
    };
    const query = {
      where: {
        businessId,
        isActive: true,
        OR: [{ name: match }, { code: match }],
      },
      take: 6,
      orderBy: { name: "asc" as const },
      select: { id: true, name: true, code: true },
    };
    const [customers, vendors, accounts, centres, refs] = await Promise.all([
      this.db.customer.findMany(query),
      this.db.vendor.findMany(query),
      this.db.account.findMany(query),
      this.db.costCentre.findMany(query),
      this.db.businessReference.findMany({
        where: {
          businessId,
          referenceNo: match,
          entityType: { in: [...targets.keys()] },
        },
        select: { entityType: true, referenceNo: true },
        orderBy: { referenceDate: "desc" },
        take: 12,
      }),
    ]);
    function links(rows: typeof customers, type: string, url: string) {
      return rows.map((r) => ({
        label: [type, r.code, r.name].filter(Boolean).join(" · "),
        href: url + (url.endsWith("=") ? encodeURIComponent(r.id) : ""),
      }));
    }
    return [
      ...refs.map((r) => {
        const url = targets.get(r.entityType)!;
        return {
          label: r.referenceNo,
          href:
            url +
            (url === "/orders" ? "" : encodeURIComponent(r.referenceNo)) +
            (["invoice", "purchase", "expense"].includes(r.entityType)
              ? "?company=" + encodeURIComponent(businessId)
              : ""),
        };
      }),
      ...links(customers, "Customer", "/customers/subledger?party="),
      ...links(vendors, "Vendor", "/vendors/subledger?party="),
      ...links(accounts, "Ledger", "/ledgers?account="),
      ...links(centres, "Centre", "/cost-centres"),
    ];
  }
}
