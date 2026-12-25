import type { PrismaService } from '../../prisma/prisma.service';

// The login response and refresh endpoint must use exactly the same scope.
export function companyPicker(prisma: PrismaService, userId: string, firmId?: string) {
  return prisma.business.findMany({
    where: {
      status: 'active',
      OR: [
        ...(firmId ? [{ organizationId: firmId }] : []),
        { members: { some: { userId, status: 'active' } } },
      ],
    },
    select: { id: true, name: true, fiscalYearStartMonth: true, fiscalYearStartDay: true },
    orderBy: { createdAt: 'desc' },
  });
}
