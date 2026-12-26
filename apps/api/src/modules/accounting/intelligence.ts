import { createHmac } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Body,
  Controller,
  Header,
  Injectable,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { insights } from "./advisory";
import { GuideSetting, GuideQuery, provider, askGuide } from "./free-guide";
import { cashScenario, trend } from "./intelligence-metrics";
import {
  IsBoolean,
  IsOptional,
  IsIn,
  IsString,
  Matches,
} from "class-validator";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import {
  reviewDates,
  Dates,
  movements,
  Evidence,
  evidence,
  closing,
} from "./intelligence-metrics";
export {
  reviewDates,
  explainMovements,
  repeatCandidates,
} from "./intelligence-metrics";
import { PrismaService } from "../../prisma/prisma.service";
import { ManagementReports } from "./management-reports";
import {
  PartySubledgersService,
  pakistanToday,
} from "./party-subledgers.service";

type Tx = Prisma.TransactionClient;

const topics = [
  "profit",
  "income",
  "expenses",
  "controls",
  "close",
  "trend",
  "liquidity",
] as const;
class Review {
  @IsOptional() @IsBoolean() requestRanking?: boolean;
  @IsIn([...topics]) topic!: (typeof topics)[number];
  @IsString() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month!: string;
}
@Injectable()
export class IntelligenceService {
  constructor(
    private db: PrismaService,
    private reports: ManagementReports,
    private parties: PartySubledgersService,
  ) {}
  private async reconcile(tx: Tx, businessId: string, d: Dates) {
    const side = async (kind: "customer" | "vendor") => {
      const {
        rows,
        totals,
        reconciliation: r,
      } = await this.parties.snapshot(tx, businessId, kind, new Date(d.to));
      return {
        kind,
        control: r.glBalance,
        assigned: r.partyBalance,
        unassigned: r.unassignedBalance,
        unassignedCount: r.unassignedCount,
        gap: r.unexplainedDifference,
        issues: r.issues.length,
        configured: r.controlAccounts.length > 0,
        outstanding: totals.outstanding,
        late: rows
          .map((x) => ({
            name: x.name,
            amount: new Prisma.Decimal(x.ageing["61-90"]).plus(x.ageing["90+"]),
          }))
          .filter((x) => x.amount.gt(0))
          .sort((a, b) => b.amount.cmp(a.amount))
          .map((x) => ({ name: x.name, amount: x.amount.toFixed(2) })),
        overdue: totals.overdue,
        advances: totals.unallocated,
      };
    };
    return [await side("customer"), await side("vendor")];
  }

  async run(userId: string, businessId: string, query: Review | Evidence) {
    const d = reviewDates(query.month);
    const access = await this.reports.access(userId, businessId);
    const topic = "topic" in query ? query.topic : "evidence";
    const view = await this.db.$transaction(
      async (tx) => {
        const result =
          "period" in query
            ? { evidence: await evidence(tx, businessId, d, query) }
            : query.topic === "controls"
              ? { controls: await this.reconcile(tx, businessId, d) }
              : query.topic === "liquidity"
                ? { liquidity: await cashScenario(tx, businessId, d) }
                : query.topic === "trend"
                  ? { trend: await trend(tx, businessId, d) }
                  : query.topic === "close"
                    ? { close: await closing(tx, businessId, d) }
                    : { performance: await movements(tx, businessId, d) };
        await tx.auditLog.create({
          data: {
            businessId,
            userId,
            organizationId: access.organizationId,
            action: "FINANCIAL_INTELLIGENCE_VIEW",
            entityType: "MonthlyReview",
            afterJson: { topic, month: query.month, version: 1 },
          },
        });
        return {
          businessId,
          topic,
          currency: access.baseCurrency,
          dates: d,
          ...result,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 20000,
        maxWait: 5000,
      },
    );
    if (!("performance" in view) || !view.performance) return view;
    const context = insights(view.performance);
    return {
      ...view,
      advice: { ...context, available: false, source: "local" },
    };
  }
  // Local encrypted preferences only. Never receive notes, selections or prompts here.
  async deviceKey(userId: string, businessId: string) {
    const { organizationId } = await this.reports.access(userId, businessId);
    const partner = await this.db.organizationMember.findFirst({
      where: { organizationId, userId, role: "FIRM_PARTNER", status: "active" },
      select: { id: true },
    });
    const secret = process.env.JWT_SECRET;
    if (!partner || !secret)
      throw new ForbiddenException("Partner access required.");
    const derive = (purpose: string) =>
      createHmac("sha256", secret)
        .update(
          JSON.stringify([
            "hisabdost/device-preference/v1",
            purpose,
            organizationId,
            businessId,
            userId,
            partner.id,
          ]),
        )
        .digest("base64");
    return { businessId, slot: derive("slot"), material: derive("key") };
  }
  async guide(
    userId: string,
    businessId: string,
    q?: GuideQuery | GuideSetting,
  ) {
    const { organizationId } = await this.reports.access(userId, businessId);
    const s = { userId, businessId, organizationId };
    return q && "subject" in q
      ? askGuide(this.db, s, q)
      : provider(this.db, s, q?.mode);
  }
}
@Controller("intelligence/businesses/:businessId")
@UseGuards(JwtAuthGuard)
export class IntelligenceController {
  constructor(private service: IntelligenceService) {}
  @Post("device-key")
  @Header("Cache-Control", "private, no-store")
  deviceKey(@CurrentUser() user: RequestUser, @Param("businessId") id: string) {
    return this.service.deviceKey(user.sub, id);
  }
  @Post("provider")
  @Header("Cache-Control", "private, no-store")
  provider(@CurrentUser() user: RequestUser, @Param("businessId") id: string) {
    return this.service.guide(user.sub, id);
  }
  @Post("configure")
  @Header("Cache-Control", "private, no-store")
  configure(
    @CurrentUser() user: RequestUser,
    @Param("businessId") id: string,
    @Body() q: GuideSetting,
  ) {
    return this.service.guide(user.sub, id, q);
  }
  @Post("guide")
  @Header("Cache-Control", "private, no-store")
  guide(
    @CurrentUser() user: RequestUser,
    @Param("businessId") id: string,
    @Body() q: GuideQuery,
  ) {
    return this.service.guide(user.sub, id, q);
  }
  @Post("review")
  @Header("Cache-Control", "private, no-store")
  review(
    @CurrentUser() user: RequestUser,
    @Param("businessId") businessId: string,
    @Body() query: Review,
  ) {
    return this.service.run(user.sub, businessId, query);
  }
  @Post("evidence")
  @Header("Cache-Control", "private, no-store")
  evidence(
    @CurrentUser() user: RequestUser,
    @Param("businessId") businessId: string,
    @Body() query: Evidence,
  ) {
    return this.service.run(user.sub, businessId, query);
  }
}
