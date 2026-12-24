import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { BusinessesService } from '../businesses/businesses.service';
import { PrismaService } from '../../prisma/prisma.service';
import { InviteAccountantDto } from './dto/invite-accountant.dto';

@Injectable()
export class AccountantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  async list(userId: string, businessId: string) {
    const admin = await this.businesses.ensureFirmAdministrator(userId);
    const business = await this.businesses.getAccessibleBusiness(userId, businessId);
    if (business.organizationId !== admin.organizationId) throw new ForbiddenException();
    return this.prisma.organizationMember.findMany({
      where: { organizationId: business.organizationId, role: 'ACCOUNTANT', status: 'active' },
      include: { user: { select: { id: true, name: true, email: true, phone: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async invite(userId: string, businessId: string, dto: InviteAccountantDto) {
    await this.businesses.ensureFirmAdministrator(userId);
    throw new BadRequestException('Send an invitation from Users & access.');
  }
}
