import {
  BadRequestException,
  Body,
  Controller,
  Header,
  Injectable,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  advisoryConfig,
  insights,
  rankFocus,
  reserveAdvisory,
} from "./advisory";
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

const topics = ["profit", "income", "expenses", "controls", "close"] as const;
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
      const { totals, reconciliation: r } = await this.parties.snapshot(
        tx,
        businessId,
        kind,
        new Date(d.to),
      );
      return {
        kind,
        control: r.glBalance,
        assigned: r.partyBalance,
        unassigned: r.unassignedBalance,
        unassignedCount: r.unassignedCount,
        gap: r.unexplainedDifference,
        issues: r.issues.length,
        configured: r.controlAccounts.length > 0,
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
    let available = false,
      source = "local";
    if (
      process.env.FI_PROCESSING === "directions-v1" &&
      context.risks.length > 1 &&
      access.firm
    ) {
      const partner = await this.db.organizationMember.findFirst({
        where: {
          userId,
          organizationId: access.organizationId,
          status: "active",
          role: "FIRM_PARTNER",
        },
        select: { id: true },
      });
      const config = advisoryConfig(businessId, userId, !!partner);
      available = !!config;
      if (
        config &&
        "requestRanking" in query &&
        query.requestRanking === true
      ) {
        source = "fallback";
        if (
          await reserveAdvisory(
            this.db,
            businessId,
            userId,
            access.organizationId,
            config.limit,
          )
        ) {
          const focus = await rankFocus(context, config.key);
          if (focus) {
            context.focus = focus;
            source = "model";
          }
        }
      }
    }
    return { ...view, advice: { ...context, available, source } };
  }
}
@Controller("intelligence/businesses/:businessId")
@UseGuards(JwtAuthGuard)
export class IntelligenceController {
  constructor(private service: IntelligenceService) {}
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
