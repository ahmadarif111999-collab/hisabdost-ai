import {
  ForbiddenException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { assertCompanyReportView, isCompanyReport } from "./report-access";
import { enforceAction } from "./action-access";
import { JwtService } from "@nestjs/jwt";

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header = request.headers.authorization || "";
    const [type, token] = header.split(" ");

    if (type !== "Bearer" || !token) {
      throw new UnauthorizedException("Missing bearer token");
    }

    try {
      request.user = await this.jwt.verifyAsync(token, {
        algorithms: ["HS256"],
      });
      if (!request.user?.sub || typeof request.user.sub !== "string")
        throw new UnauthorizedException();
    } catch {
      throw new UnauthorizedException("Invalid or expired token");
    }
    const handler =
      context.getClass().name.replace(/Controller$/, "") +
      "." +
      context.getHandler().name;
    const b =
      request.params?.businessId ||
      (handler.startsWith("Copies.")
        ? request.params?.scope
        : handler === "WorkspaceSearch.search"
          ? request.body?.businessId
          : undefined);
    const user = await this.prisma.user.findUnique({
      where: { id: request.user.sub },
      select: {
        updatedAt: true,
        memberships: {
          where: {
            status: "active",
            organization: { type: "ACCOUNTANT_FIRM" },
          },
          select: { extraAccess: true, role: true, organizationId: true },
        },
        ...(typeof b === "string"
          ? {
              businessMemberships: {
                where: { businessId: b, status: "active" },
                select: { extraAccess: true, role: true },
              },
            }
          : {}),
      },
    });
    const { version, iat } = request.user;
    // Existing signed sessions remain valid unless the account changed since issuance.
    if (
      !user ||
      (version == null
        ? !Number.isInteger(iat) ||
          iat < Math.floor(user.updatedAt.getTime() / 1000)
        : version !== user.updatedAt.getTime())
    ) {
      throw new UnauthorizedException("Sign in again.");
    }
    const memberships = [
      ...(user.memberships || []),
      ...(user.businessMemberships || []),
    ];
    for (const m of memberships) {
      if (
        m.role === "CLIENT_REVIEWER" &&
        !["GET", "HEAD"].includes(request.method) &&
        ![
          "AccountingReporting.preview",
          "Accounting.previewReport",
          "AccountingReporting.export",
          "Accounting.exportReport",
          "Accounting.requestReportExport",
          "AccountingReporting.requestExport",
          "Reports.view",
          "Intelligence.review",
          "Intelligence.evidence",
          "Reports.request",
          "Reports.download",
          "XlsxExport.exportFinancialStatements",
          "XlsxExport.exportReport",
          "XlsxExport.exportApprovedRequest",
          "WorkspaceSearch.search",
        ].includes(handler)
      )
        throw new ForbiddenException(
          "Assigned reviewers have read-only access.",
        );
      if (m.role !== "FIRM_PARTNER")
        enforceAction(handler, request, m.extraAccess || []);
    }
    // Resolve the policy against the requested company, even for an already
    // approved export. A firm membership elsewhere cannot override this policy.
    if (isCompanyReport(handler) && typeof b === "string" && user.businessMemberships?.length) {
      const company = await this.prisma.business.findFirst({
        where: { id: b, status: "active" },
        select: {
          organizationId: true,
          reportPermission: { select: {
            allowClientOwnerViewReports: true, allowClientManagerViewReports: true,
            allowClientStaffViewReports: true,
          } },
        },
      });
      if (!company) throw new ForbiddenException("Business not accessible");
      if (!user.memberships.some(m => m.organizationId === company.organizationId)) {
        assertCompanyReportView(user.businessMemberships[0].role, company.reportPermission);
      }
    }
    return true;
  }
}
