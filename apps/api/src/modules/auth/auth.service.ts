import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { matchingIdentities } from './identity';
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

  async login(dto: LoginDto) {
    const email = normalizeEmail(dto.email);

    const [user, duplicate] = await matchingIdentities(this.prisma, email);
    if (!user || duplicate) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.authPayload(user.id, user.passwordHash);
  }

  async recover(dto: RecoverDto) {
    if (dto.password.length < 12 || Buffer.byteLength(dto.password) > 72) {
      throw new BadRequestException('Use at least 12 characters and at most 72 bytes.');
    }
    const [user, duplicate] = await matchingIdentities(this.prisma, normalizeEmail(dto.email));
    const invalid = () => new UnauthorizedException('Invalid or expired recovery code.');
    if (!user || duplicate) throw invalid();
    const code = dto.code.trim();
    const operator = code.startsWith('HD1-');
    if (operator ? !(await eligiblePartner(this.prisma,user.id,code)) : !validRecoveryCode(user,code)) throw invalid();
    if (await bcrypt.compare(dto.password, user.passwordHash)) {
      throw new BadRequestException('Choose a different password.');
    }
    const passwordHash = await bcrypt.hash(dto.password, 12);
    // Compare the original hash in the update so simultaneous requests cannot both succeed.
    await this.prisma.$transaction(async tx => {
      if (operator ? !(await consumePartner(tx,user.id,code)) : !validRecoveryCode(user,code)) throw invalid();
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

  private async authPayload(userId: string, verifiedHash: string) {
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
      },
    });

    if (!user || user.passwordHash !== verifiedHash) throw new UnauthorizedException();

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

    return {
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
