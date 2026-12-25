import { UnauthorizedException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';

// Only invoked after a password check. Verify the selected firm, current session
// revision and active partner role in the read that gates all of its children.
export async function partnerHome(
  db: PrismaService, userId: string, revision: Date, organizationId: string,
) {
  const result = await db.organization.findFirst({
    where: {
      id: organizationId, name: 'ProBiz Consultants', type: 'ACCOUNTANT_FIRM',
      members: { some: {
        userId, status: 'active', role: 'FIRM_PARTNER', user: { updatedAt: revision },
      } },
    },
    select: {
      id: true, name: true, planName: true, clientSlotLimit: true, firmUserLimit: true,
      _count: { select: { reportRequests: { where: { status: 'pending' } } } },
      members: {
        where: { status: 'active' },
        select: { id: true, role: true, user: { select: { name: true, email: true } } },
      },
      businesses: {
        where: { status: 'active' }, orderBy: { createdAt: 'desc' },
        select: {
          id: true, name: true, city: true, businessType: true,
          _count: { select: {
            aiActions: { where: { status: 'pending' } },
            expenses: { where: { documentId: null } },
            accountHeadRequests: { where: { status: 'pending' } },
            invoices: { where: { status: { in: ['DRAFT','SENT','OVERDUE'] } } },
          } },
        },
      },
    },
  });
  if (!result) throw new UnauthorizedException('Sign in again.');
  const { members, businesses, _count, ...firm } = result;
  const total = (key: keyof (typeof businesses)[number]['_count']) =>
    businesses.reduce((sum, client) => sum + client._count[key], 0);
  return {
    firm, members, canManageTeam: true,
    clientSlotLimit: firm.clientSlotLimit, clientSlotsUsed: businesses.length,
    clients: businesses.map(({ _count: ignored, ...client }) => client),
    pendingAiActions: total('aiActions'), missingDocuments: total('expenses'),
    pendingAccountHeadRequests: total('accountHeadRequests'),
    pendingReportRequests: _count.reportRequests, clientPendingInvoices: total('invoices'),
  };
}
