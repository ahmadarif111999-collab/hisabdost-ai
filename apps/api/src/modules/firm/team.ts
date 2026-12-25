import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Injectable,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
} from "class-validator";
import { MemberRole, Prisma } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import * as bcrypt from "bcryptjs";
import {
  CurrentUser,
  RequestUser,
} from "../../common/auth/current-user.decorator";
import { JwtAuthGuard } from "../../common/auth/jwt-auth.guard";
import { PrismaService } from "../../prisma/prisma.service";
import { BusinessesService } from "../businesses/businesses.service";
import { matchingIdentities } from "../auth/identity";
import { invitationMailbox } from "./team-mail";
import { directoryGrants } from "../businesses/directory-access";

type Tx = Prisma.TransactionClient;
import {grants,limitsFor,restrictions} from '../../common/auth/action-access';
const roleDefinitions = [
  {
    id: "FIRM_PARTNER",
    label: "Firm partner",
    defaults:
      "All clients, accounting, firm billing, period close, user and invitation management.",
    extras: [],
  },
  {
    id: "FIRM_MANAGER",
    label: "Firm manager",
    defaults:
      "All clients, accounting, reports, billing and cost centre templates.",
    extras: ["BANK_MATCH"],
  },
  {
    id: "FIRM_ACCOUNTANT",
    label: "Firm accountant",
    defaults: "All clients, accounting, reports and firm billing.",
    extras: ["TEMPLATES", "BANK_MATCH"],
  },
  {
    id: "FIRM_STAFF",
    label: "Firm staff",
    defaults:
      "Firm workspace, all client books and reports. No journal voucher posting.",
    extras: ["FIRM_BILLING", "TEMPLATES", "BANK_MATCH"],
  },
  {
    id: "CLIENT_OWNER",
    label: "Client owner",
    defaults:
      "One company, voucher posting, party records and company report policy.",
    extras: ["ANALYSIS", "ANALYSIS_EXPORT", "BANK_MATCH"],
  },
  {
    id: "CLIENT_MANAGER",
    label: "Client manager",
    defaults:
      "One company, voucher posting, party records and company report policy.",
    extras: ["ANALYSIS", "ANALYSIS_EXPORT", "BANK_MATCH"],
  },
  {
    id: "CLIENT_STAFF",
    label: "Client staff",
    defaults:
      "One company and its dashboard. No journal voucher posting. Company report policy applies.",
    extras: [...Object.keys(directoryGrants), "ANALYSIS", "ANALYSIS_EXPORT",...Object.keys(grants)],
  },
  {
    id:'CLIENT_ASSIGNED', label:'Assigned staff · company only',
    defaults:'Company workspace only. Select directories, posting rights, matching and analysis below. No firm access.',
    extras:[...Object.keys(directoryGrants),...Object.keys(grants),'ANALYSIS','ANALYSIS_EXPORT'],
  },{
    id:'CLIENT_REVIEWER',label:'Assigned reviewer · read only',
    defaults:'Review the selected company. Cannot post vouchers or change records.',
    extras:['ANALYSIS','ANALYSIS_EXPORT'],
  },
];
const roles=roleDefinitions.map(r=>({...r,extras:[...r.extras,...limitsFor(r.id)]}));
const capabilities: Record<string, string> = {
  ...grants,...Object.fromEntries(Object.entries(restrictions).map(([id,name])=>[id,'Restrict · '+name])),
  ...directoryGrants,
  FIRM_BILLING: "Manage firm billing and receipts",
  TEMPLATES: "Edit firm cost centre templates",
  ANALYSIS: "View comparative, ageing, ledger and cost centre reports",
  ANALYSIS_EXPORT:
    "View and download those reports without a separate approval",
};
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const invalid = () =>
  new BadRequestException(
    "This invitation is unavailable. Check the email and code or ask for a new invitation.",
  );
const select = {
  id: true,
  businessId: true,
  email: true,
  role: true,
  designation: true,
  extraAccess: true,
  expiresAt: true,
};
class Authorize {
  @IsString() @MaxLength(256) password!: string;
}
class Invite extends Authorize {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MaxLength(80) businessId!: string;
  @IsIn(roles.map((r) => r.id)) role!: string;
  @IsString()
  @MaxLength(60)
  @Matches(/^[^\r\n\x00-\x1f]+$/)
  designation!: string;
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(120)
  @IsString({ each: true })
  extraAccess!: string[];
}
class Manage extends Authorize {
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(20) @IsString({each:true})
  addCompanies?:string[];
  @IsString() @MaxLength(80) id!: string;
  @IsIn(["cancel", "firm", "client", "edit-firm", "edit-client"])
  action!: "cancel" | "firm" | "client" | "edit-firm" | "edit-client";
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(120)
  @IsString({ each: true })
  extraAccess?: string[];
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Matches(/^[^\r\n\x00-\x1f]+$/)
  designation?: string;
  @IsOptional()
  @IsString()
  @MaxLength(80)
  revision?: string;
}
class Check {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MaxLength(64) code!: string;
}
class Accept extends Check {
  @IsString() @MaxLength(256) password!: string;
  @IsString() @MaxLength(80) name!: string;
  @IsIn(["existing", "enroll"]) mode!: "existing" | "enroll";
}
function checkRole(role: string, businessId: string | null, extras: string[]) {
  const definition = roles.find((r) => r.id === role);
  if (
    !definition ||
    !!businessId !== role.startsWith("CLIENT_") ||
    extras.some((e) => !definition.extras.includes(e))
  )
    throw new BadRequestException(
      "Choose a valid scope, role and set of permissions.",
    );
  return definition;
}
async function lockFirm(tx: Tx, organizationId: string, actor: string) {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR UPDATE`;
  const member = await tx.organizationMember.findFirst({
    where: {
      organizationId,
      userId: actor,
      status: "active",
      role: "FIRM_PARTNER",
      organization: { name: "ProBiz Consultants", type: "ACCOUNTANT_FIRM" },
    },
    include: { organization: true, user: { select: { updatedAt: true } } },
  });
  if (!member)
    throw new ForbiddenException("An active firm partner is required.");
  return member;
}
async function scope(
  tx: Tx,
  organizationId: string,
  businessId: string | null,
) {
  if (!businessId) return null;
  const business = await tx.business.findFirst({
    where: { id: businessId, organizationId, status: "active" },
    select: { name: true },
  });
  if (!business)
    throw new ForbiddenException("Select an active company in this firm.");
  return business;
}
async function audit(
  tx: Tx,
  organizationId: string,
  userId: string,
  action: string,
  entityId: string,
  businessId: string | null = null,
  entityType = "TeamInvitation",
) {
  await tx.auditLog.create({
    data: { organizationId, userId, action, entityType, entityId, businessId },
  });
}

@Injectable()
export class TeamService {
  constructor(
    private db: PrismaService,
    private businesses: BusinessesService,
  ) {}
  async list(userId: string) {
    const { organizationId, organization } =
      await this.businesses.ensureFirmAdministrator(userId);
    const fields = {
      id: true,
      userId: true,
      role: true,
      designation: true,
      extraAccess: true,
      user: { select: { email: true, name: true } },
    };
    const [firm, clients, companies, invitations] = await this.db.$transaction([
      this.db.organizationMember.findMany({
        where: { organizationId, status: "active" },
        select: fields,
      }),
      this.db.businessMember.findMany({
        where: {
          business: { organizationId, status: "active" },
          status: "active",
        },
        select: { ...fields, businessId: true },
      }),
      this.db.business.findMany({
        where: { organizationId, status: "active" },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      this.db.teamInvitation.findMany({
        where: {
          organizationId,
          status: "pending",
          expiresAt: { gt: new Date() },
        },
        select,
        orderBy: { createdAt: "desc" },
      }),
    ]);
    const versioned = <
      T extends {
        role: string;
        designation: string | null;
        extraAccess: string[];
      },
    >(
      m: T,
    ) => ({
      ...m,
      revision: digest(JSON.stringify([m.role, m.designation, m.extraAccess])),
    });
    return {
      roles,
      capabilities,
      firm: firm.map(versioned),
      clients: clients.map(versioned),
      companies,
      invitations,
      limit: organization.firmUserLimit,
      mailEnabled: !!invitationMailbox(organizationId),
    };
  }
  private async authorize(userId: string, password: string) {
    const member = await this.businesses.ensureFirmAdministrator(userId);
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true, updatedAt: true },
    });
    if (!password || !(await bcrypt.compare(password, user.passwordHash)))
      throw new ForbiddenException("Verify your current password.");
    return {
      organizationId: member.organizationId,
      version: user.updatedAt.getTime(),
    };
  }
  async invite(userId: string, d: Invite) {
    const { organizationId, version } = await this.authorize(
      userId,
      d.password,
    );
    const email = d.email.trim().toLowerCase(),
      businessId = d.businessId || null,
      designation = d.designation.trim();
    const role = checkRole(d.role, businessId, d.extraAccess);
    if (!designation) throw new BadRequestException("Enter the designation.");
    const mail = invitationMailbox(organizationId);
    if (!mail)
      throw new ServiceUnavailableException(
        "Invitation email is not connected. No access was granted.",
      );
    const code = "HDI-" + randomBytes(32).toString("base64url");
    const { id, name } = await this.db.$transaction(async (tx) => {
      const actor = await lockFirm(tx, organizationId, userId);
      if (actor.user.updatedAt.getTime() !== version)
        throw new ForbiddenException("Sign in again.");
      const company = await scope(tx, organizationId, businessId);
      const [existing, duplicate] = await matchingIdentities(tx, email);
      if (duplicate || existing?.id === userId)
        throw new ConflictException("Use a unique address for another person.");
      if (
        existing &&
        ((await tx.organizationMember.findFirst({
          where: { organizationId, userId: existing.id, status: "active" },
        })) ||
          (await tx.businessMember.findFirst({
            where: {
              business: { organizationId },
              userId: existing.id,
              status: "active",
              ...(businessId ? { businessId } : {}),
            },
          })))
      )
        throw new ConflictException(
          "This person already has access. Review the existing membership first.",
        );
      const pending = {
        organizationId,
        status: "pending",
        expiresAt: { gt: new Date() },
      };
      if (await tx.teamInvitation.count({ where: { ...pending, email } }))
        throw new ConflictException(
          "An invitation is pending for this address. Cancel it before resending.",
        );
      if (
        (await tx.teamInvitation.count({
          where: {
            organizationId,
            createdAt: { gte: new Date(Date.now() - 3600000) },
          },
        })) >= 30
      )
        throw new ConflictException("Hourly invitation limit reached.");
      if (!businessId) {
        const active = await tx.organizationMember.count({
          where: { organizationId, status: "active" },
        });
        const held = await tx.teamInvitation.count({
          where: { ...pending, businessId: null },
        });
        if (active + held >= actor.organization.firmUserLimit)
          throw new ConflictException("All firm seats are in use or reserved.");
      }
      const createdAt = new Date();
      const record = await tx.teamInvitation.create({
        data: {
          email,
          businessId,
          organizationId,
          issuedBy: userId,
          designation,
          role: d.role,
          extraAccess: d.extraAccess,
          digest: digest(code),
          createdAt,
          expiresAt: new Date(+createdAt + 86400000),
        },
        select: { id: true },
      });
      await audit(
        tx,
        organizationId,
        userId,
        "INVITATION_CREATED",
        record.id,
        businessId,
      );
      return { id: record.id, name: company?.name };
    });
    try {
      await mail(email, code, role.label, name);
    } catch {
      await this.db.$transaction(async (tx) => {
        const result = await tx.teamInvitation.updateMany({
          where: { id, status: "pending" },
          data: { status: "failed" },
        });
        if (result.count)
          await audit(
            tx,
            organizationId,
            userId,
            "INVITATION_DELIVERY_FAILED",
            id,
            businessId,
          );
      });
      throw new ServiceUnavailableException(
        "Delivery could not be confirmed. Refresh the invitation list before retrying.",
      );
    }
    return { ok: true };
  }
  async manage(userId: string, d: Manage) {
    const { organizationId, version } = await this.authorize(
      userId,
      d.password,
    );
    return this.db.$transaction(async (tx) => {
      const actor = await lockFirm(tx, organizationId, userId);
      if (actor.user.updatedAt.getTime() !== version)
        throw new ForbiddenException();
      if (d.action === "cancel") {
        const result = await tx.teamInvitation.updateMany({
          where: { id: d.id, organizationId, status: "pending" },
          data: { status: "cancelled" },
        });
        if (!result.count) throw invalid();
        await audit(tx, organizationId, userId, "INVITATION_CANCELLED", d.id);
        return { ok: true };
      }
      const firm = d.action === "firm" || d.action === "edit-firm";
      const target = firm
        ? await tx.organizationMember.findFirst({
            where: { id: d.id, organizationId, status: "active" },
          })
        : await tx.businessMember.findFirst({
            where: {
              id: d.id,
              business: { organizationId, status: "active" },
              status: "active",
            },
          });
      // The actor must be a current partner and cannot remove their own seat.
      if (!target || target.userId === userId)
        throw new ForbiddenException("Cannot revoke this membership.");
      if (d.action === "edit-firm" || d.action === "edit-client") {
        const businessId = "businessId" in target ? target.businessId : null;
        if (!Array.isArray(d.extraAccess) || !d.designation?.trim())
          throw new BadRequestException(
            "Provide the designation and additional permissions.",
          );
        checkRole(target.role, businessId, d.extraAccess);
        if (
          d.revision !==
          digest(
            JSON.stringify([
              target.role,
              target.designation,
              target.extraAccess,
            ]),
          )
        )
          throw new ConflictException(
            "Access changed. Refresh before editing.",
          );
        const fields = {
          designation: d.designation.trim(),
          extraAccess: d.extraAccess,
        };
        if(d.addCompanies?.length){
          if(firm||!businessId||!['CLIENT_ASSIGNED','CLIENT_REVIEWER'].includes(target.role))
            throw new ForbiddenException('Only assigned roles can be extended to other companies.');
          for(const id of d.addCompanies){
            if(!id||id===businessId)throw new BadRequestException('Choose another active company.');
            await scope(tx,organizationId,id);
            const key={businessId:id,userId:target.userId};
            if(await tx.businessMember.findFirst({where:{...key,status:'active'}}))throw new ConflictException('Already assigned. Refresh and edit that company separately.');
            const changes={...fields,status:'active',role:target.role};
            const grant=await tx.businessMember.upsert({where:{businessId_userId:key},create:{...key,...changes},update:changes});
            await tx.auditLog.create({data:{organizationId,businessId:id,userId,action:'COMPANY_ACCESS_ASSIGNED',entityType:'BusinessMember',entityId:grant.id,afterJson:changes}});
          }
        }
        if (firm)
          await tx.organizationMember.update({
            where: { id: d.id },
            data: fields,
          });
        else
          await tx.businessMember.update({ where: { id: d.id }, data: fields });
        await tx.user.update({
          where: { id: target.userId },
          data: { updatedAt: new Date() },
        });
        await tx.auditLog.create({
          data: {
            organizationId,
            businessId,
            userId,
            action: "ADDITIONAL_ACCESS_UPDATED",
            entityId: d.id,
            entityType: firm ? "OrganizationMember" : "BusinessMember",
            beforeJson: {
              designation: target.designation,
              extraAccess: target.extraAccess,
            },
            afterJson: fields,
          },
        });
        return { ok: true };
      }
      if (firm) {
        await tx.organizationMember.update({
          where: { id: d.id },
          data: { status: "revoked", extraAccess: [] },
        });
        await tx.teamInvitation.updateMany({
          where: { organizationId, issuedBy: target.userId, status: "pending" },
          data: { status: "cancelled" },
        });
        await tx.accountantClientLink.updateMany({
          where: {
            accountantUserId: target.userId,
            business: { organizationId },
          },
          data: { status: "revoked" },
        });
      } else
        await tx.businessMember.update({
          where: { id: d.id },
          data: { status: "revoked", extraAccess: [] },
        });
      await tx.user.update({
        where: { id: target.userId },
        data: { updatedAt: new Date() },
      });
      await audit(
        tx,
        organizationId,
        userId,
        "MEMBERSHIP_REVOKED",
        d.id,
        "businessId" in target ? target.businessId : null,
        firm ? "OrganizationMember" : "BusinessMember",
      );
      return { ok: true };
    });
  }

  private async lookup(tx: Tx, d: Check) {
    if (!/^HDI-[A-Za-z0-9_-]{43}$/.test(d.code)) throw invalid();
    const row = await tx.teamInvitation.findUnique({
      where: { digest: digest(d.code) },
    });
    if (
      !row ||
      row.email !== d.email.trim().toLowerCase() ||
      row.status !== "pending" ||
      +row.expiresAt <= Date.now()
    )
      throw invalid();
    if (!invitationMailbox(row.organizationId)) throw invalid();
    const [existing, duplicate] = await matchingIdentities(tx, row.email);
    if (duplicate || existing?.id === row.issuedBy) throw invalid();
    const firm =
      existing &&
      (await tx.organizationMember.findFirst({
        where: { userId: existing.id, status: "active" },
      }));
    const client =
      existing &&
      (await tx.businessMember.findFirst({
        where: { userId: existing.id, status: "active" },
      }));
    if (
      existing &&
      ((await tx.organizationMember.findFirst({
        where: {
          userId: existing.id,
          organizationId: row.organizationId,
          status: "active",
        },
      })) ||
        (await tx.businessMember.findFirst({
          where: {
            business: { organizationId: row.organizationId },
            userId: existing.id,
            status: "active",
            ...(row.businessId ? { businessId: row.businessId } : {}),
          },
        })))
    )
      throw invalid();
    const company = await scope(tx, row.organizationId, row.businessId);
    const role = checkRole(row.role, row.businessId, row.extraAccess);
    // A person who already has access elsewhere must prove their existing password.
    const mode = firm || client ? "existing" : "enroll";
    return {
      row,
      existing,
      info: {
        mode,
        company: company?.name || "ProBiz Consultants",
        role: role.label,
        defaults: role.defaults,
        designation: row.designation,
        extras: row.extraAccess.map((e) => capabilities[e]),
      },
    };
  }
  async preview(d: Check) {
    return (await this.lookup(this.db, d)).info;
  }
  async accept(d: Accept) {
    const { row, existing, info } = await this.lookup(this.db, d);
    if (info.mode !== d.mode) throw invalid();
    if (d.mode === "existing") {
      if (
        !existing ||
        !(await bcrypt.compare(d.password, existing.passwordHash))
      )
        throw invalid();
    } else if (
      !d.name.trim() ||
      d.password.length < 12 ||
      Buffer.byteLength(d.password) > 72
    ) {
      throw new BadRequestException(
        "Provide your name and a password of at least 12 characters and at most 72 bytes.",
      );
    }
    const passwordHash =
      d.mode === "enroll" ? await bcrypt.hash(d.password, 12) : undefined;
    return this.db.$transaction(async (tx) => {
      const issuer = await lockFirm(tx, row.organizationId, row.issuedBy);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${row.email})) IS NULL AS locked`;
      const current = await this.lookup(tx, d);
      if (
        current.existing?.id !== existing?.id ||
        current.existing?.passwordHash !== existing?.passwordHash ||
        current.info.mode !== d.mode
      )
        throw invalid();
      if (
        !row.businessId &&
        (await tx.organizationMember.count({
          where: { organizationId: row.organizationId, status: "active" },
        })) >= issuer.organization.firmUserLimit
      )
        throw new ConflictException("No firm seat is available.");
      const claimed = await tx.teamInvitation.updateMany({
        where: { id: row.id, status: "pending", expiresAt: { gt: new Date() } },
        data: { status: "accepted", acceptedAt: new Date() },
      });
      if (claimed.count !== 1) throw invalid();
      let userId = existing?.id;
      if (existing) {
        const changed = await tx.user.updateMany({
          where: {
            id: existing.id,
            email: existing.email,
            passwordHash: existing.passwordHash,
          },
          data: {
            updatedAt: new Date(),
            ...(passwordHash ? { passwordHash } : {}),
          },
        });
        if (changed.count !== 1) throw invalid();
      } else {
        if (!passwordHash) throw invalid();
        userId = (
          await tx.user.create({
            data: { email: row.email, name: d.name.trim(), passwordHash },
          })
        ).id;
      }
      if (!userId) throw invalid();
      const fields = {
        status: "active",
        designation: row.designation,
        extraAccess: row.extraAccess,
        role: row.role,
      };
      if (row.businessId) {
        const key = { businessId: row.businessId, userId };
        await tx.businessMember.upsert({
          where: { businessId_userId: key },
          create: { ...key, ...fields },
          update: fields,
        });
      } else {
        const key = { organizationId: row.organizationId, userId };
        const grant = { ...fields, role: row.role as MemberRole };
        await tx.organizationMember.upsert({
          where: { organizationId_userId: key },
          create: { ...key, ...grant },
          update: grant,
        });
      }
      await audit(
        tx,
        row.organizationId,
        userId,
        "INVITATION_ACCEPTED",
        row.id,
        row.businessId,
      );
      return { ok: true };
    });
  }
}

@Controller("team")
export class TeamController {
  constructor(private team: TeamService) {}
  @Header("Cache-Control", "no-store")
  @Get()
  @UseGuards(JwtAuthGuard)
  list(@CurrentUser() u: RequestUser) {
    return this.team.list(u.sub);
  }
  @Header("Cache-Control", "no-store")
  @Post("invite")
  @UseGuards(JwtAuthGuard)
  invite(@CurrentUser() u: RequestUser, @Body() d: Invite) {
    return this.team.invite(u.sub, d);
  }
  @Header("Cache-Control", "no-store")
  @Post("manage")
  @UseGuards(JwtAuthGuard)
  manage(@CurrentUser() u: RequestUser, @Body() d: Manage) {
    return this.team.manage(u.sub, d);
  }
  @Header("Cache-Control", "no-store")
  @Post("check")
  check(@Body() d: Check) {
    return this.team.preview(d);
  }
  @Header("Cache-Control", "no-store")
  @Post("accept")
  accept(@Body() d: Accept) {
    return this.team.accept(d);
  }
}
