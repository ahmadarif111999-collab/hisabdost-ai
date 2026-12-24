import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto, RegisterDto } from './dto/auth.dto';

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
    const existing = await this.prisma.user.findUnique({
      where: { email },
    });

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

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.authPayload(user.id, user.passwordHash);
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
