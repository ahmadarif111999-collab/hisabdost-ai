import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { partnerHome } from '../firm/partner-home';
import { companyPicker } from '../businesses/company-picker';
import { PrismaService } from '../../prisma/prisma.service';
import { matchingIdentities } from './identity';
import { waitUntil } from '@vercel/functions';
import { partnerMailbox, sendPartnerRecovery } from './partner-mail';
import { eligiblePartner, consumePartner } from './partner-recovery';
import { validRecoveryCode } from './recovery';
import { RecoverDto, LoginDto, RegisterDto } from './dto/auth.dto';

const PROBIZ_FIRM = {
  name: 'ProBiz Consultants',
  type: 'ACCOUNTANT_FIRM' as const,
  planName: 'Partner Beta',
  clientSlotLimit: 10,
  firmUserLimit: 5,
};

function normalizeEmail(email: string) {
  return email.toLowerCase().trim();
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const email = normalizeEmail(dto.email);
    const [existing] = await matchingIdentities(this.prisma, email);

    if (existing) {
      throw new BadRequestException('Email is already registered. Please login instead.');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    const user = await this.prisma.user.create({
      data: {
        name: dto.name,
        email,
        phone: dto.phone,
        passwordHash,
        preferredLanguage: 'roman_urdu',
      },
    });

    return this.authPayload(user.id, passwordHash);
  }

  async login(dto: LoginDto, onTiming?: (value: string) => void) {
    const started = performance.now();
    const email = normalizeEmail(dto.email);
    if (process.env.CLIENT_DEMO_ONLY === '1' && !/^client[1-5]@demo\.hisabdost\.invalid$/.test(email)) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const [user, duplicate] = await matchingIdentities(this.prisma, email);
    if (!user || duplicate) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const found = performance.now();
    if (!(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const verified = performance.now();
    const session = await this.authPayload(user.id, user.passwordHash, true, dto.includePartnerHome === true);
    const assembled = performance.now();
    if (session.firm?.role === 'FIRM_PARTNER') {
      // Record credential acceptance separately from recovery or resuming a session.
      // Never include the request, response, email, IP or a bearer credential.
      await this.prisma.auditLog.create({data: {
        organizationId: session.firm.id, userId: user.id, action: 'PARTNER_LOGIN',
        entityType: 'User', entityId: user.id,
      }});
    }
    if (onTiming) {
      const ms = (begin: number, end: number) => Math.round(end - begin);
      onTiming(`lookup;dur=${ms(started,found)}, verify;dur=${ms(found,verified)}, workspace;dur=${ms(verified,assembled)}, audit;dur=${ms(assembled,performance.now())}`);
    }
    return session;
  }

  partnerMailAvailable() {
    return {enabled: Boolean(partnerMailbox())};
  }

  requestPartnerMail(email: string) {
    const mailbox = partnerMailbox();
    if (mailbox) {
      // Return before resolving the identity. Same response and timing for
      // unknown, non-partner, throttled and eligible addresses.
      waitUntil(sendPartnerRecovery(this.prisma,email,mailbox).catch(() => {
        console.warn('Partner recovery could not be processed.');
      }));
    }
    return {enabled: Boolean(mailbox)};
  }

  async recover(dto: RecoverDto) {
    if (dto.password.length < 12 || Buffer.byteLength(dto.password) > 72) {
      throw new BadRequestException('Use at least 12 characters and at most 72 bytes.');
    }
    const [user, duplicate] = await matchingIdentities(this.prisma, normalizeEmail(dto.email));
    const invalid = () => new UnauthorizedException('Invalid or expired recovery code.');
    if (!user || duplicate) throw invalid();
    const code = dto.code.trim();
    const mailed = code.startsWith('HDM-');
    const stored = mailed || code.startsWith('HD1-');
    const firmId = mailed ? partnerMailbox()?.firmId : undefined;
    if (stored ? !(await eligiblePartner(this.prisma,user.id,code,false,firmId)) : !validRecoveryCode(user,code)) throw invalid();
    if (await bcrypt.compare(dto.password, user.passwordHash)) {
      throw new BadRequestException('Choose a different password.');
    }
    const passwordHash = await bcrypt.hash(dto.password, 12);
    // Compare the original hash in the update so simultaneous requests cannot both succeed.
    await this.prisma.$transaction(async tx => {
      if (stored ? !(await consumePartner(tx,user.id,code,firmId)) : !validRecoveryCode(user,code)) throw invalid();
      const result = await tx.user.updateMany({
        where: {id:user.id, email:user.email, passwordHash:user.passwordHash}, data: {passwordHash},
      });
      if (result.count !== 1) throw invalid();
      await tx.auditLog.create({ data: {
        userId: user.id, action: 'INDIVIDUAL_ACCOUNT_RECOVERY', entityType: 'User', entityId: user.id,
      } });
    });
    return {ok:true};
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          where: {
            status: 'active',
          },
          include: {
            organization: true,
          },
        },
        businessMemberships: {
          where: {
            status: 'active',
          },
          include: {
            business: true,
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException();
    }

    const { passwordHash: _, ...safeUser } = user;
    return safeUser;
  }

  private async authPayload(userId: string, verifiedHash: string, includeWorkspace = false, withHome = false) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true, email: true, name: true, passwordHash: true, updatedAt: true,
        memberships: {
          where: { status: 'active' }, orderBy: { createdAt: 'asc' },
          select: {
            role: true, organizationId: true,
            organization: { select: {
              id: true, name: true, type: true, planName: true, clientSlotLimit: true, firmUserLimit: true,
            } },
          },
        },
      },
    });

    if (!user || user.passwordHash !== verifiedHash) throw new UnauthorizedException();

    if (process.env.CLIENT_DEMO_ONLY === '1') {
      const clients = await this.prisma.businessMember.findMany({
        where: {userId, status: 'active'}, select: {role: true, extraAccess: true}, take: 2,
      });
      if (user.memberships.length || clients.length !== 1 || clients[0].extraAccess.length ||
          !/^CLIENT_(OWNER|MANAGER|STAFF|VIEWER)$/.test(clients[0].role)) {
        throw new UnauthorizedException('Invalid email or password');
      }
    } else if (!user.memberships.length) {
      const active = await this.prisma.businessMember.findFirst({
        where: {userId, status: 'active'}, select: {id: true},
      });
      if (!active) {
        const revoked = await Promise.all([
          this.prisma.organizationMember.findFirst({where:{userId,status:'revoked'},select:{id:true}}),
          this.prisma.businessMember.findFirst({where:{userId,status:'revoked'},select:{id:true}}),
        ]);
        if (revoked.some(Boolean)) throw new UnauthorizedException('Invalid email or password');
      }
    }
    const token = await this.jwt.signAsync({
      sub: user.id,
      version: user.updatedAt.getTime(),
      email: user.email,
      name: user.name,
    });

    const firmMembership = user.memberships.find(
      (membership) =>
        membership.organization.name === PROBIZ_FIRM.name &&
        membership.organization.type === PROBIZ_FIRM.type,
    );

    const [list, home] = await Promise.all([
      includeWorkspace ? companyPicker(this.prisma, user.id, firmMembership?.organizationId) : [],
      includeWorkspace && withHome && firmMembership?.role === 'FIRM_PARTNER'
        ? partnerHome(this.prisma, user.id, user.updatedAt, firmMembership.organizationId)
        : undefined,
    ]);
    const workspace = includeWorkspace ? {
      identity: {
        id: user.id, name: user.name,
        memberships: user.memberships.map(({role, organizationId, organization}) => ({
          role, organizationId, organization: { name: organization.name, type: organization.type },
        })),
      },
      list,
    } : undefined;

    return {
      ...(workspace && {workspace}),
      ...(home && {partnerHome: home}),
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
      },
      firm: firmMembership
        ? {
            id: firmMembership.organization.id,
            name: firmMembership.organization.name,
            type: firmMembership.organization.type,
            planName: firmMembership.organization.planName,
            clientSlotLimit: firmMembership.organization.clientSlotLimit,
            firmUserLimit: firmMembership.organization.firmUserLimit,
            role: firmMembership.role,
          }
        : null,
    };
  }
}
