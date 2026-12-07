import { BadRequestException } from '@nestjs/common';
import { AccountType, Prisma } from '@prisma/client';

export async function lockDimensions(tx: Prisma.TransactionClient, businessId: string) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${businessId}), hashtext('accounting-dimensions'))`;
}

// Walk the entire ancestry: no foreign, inactive, incompatible or cyclic ancestors.
export async function validateAccountParent(tx: Prisma.TransactionClient, businessId: string, type: AccountType, parentId?: string | null, childId?: string) {
  if (!parentId) return;
  const seen = new Set<string>(childId ? [childId] : []);
  let cursor: string | null = parentId;
  while (cursor) {
    if (seen.has(cursor)) throw new BadRequestException('Circular account hierarchy is not permitted.');
    seen.add(cursor);
    const parent: { parentAccountId: string | null } | null = await tx.account.findFirst({ where: { id: cursor, businessId, type, isActive: true, requiresReview: false }, select: { parentAccountId: true } });
    if (!parent) throw new BadRequestException('Select an active, approved parent account of the same classification in this company.');
    cursor = parent.parentAccountId;
  }
}

export async function validateJournalDimensions(tx: Prisma.TransactionClient, businessId: string, lines: Array<{costCentreId?: string | null}>) {
  const ids = [...new Set(lines.map(l => l.costCentreId).filter((id): id is string => id != null))];
  if (!ids.length) return;
  if (ids.some(id => typeof id !== 'string' || !id.trim())) throw new BadRequestException('Invalid cost centre.');
  await lockDimensions(tx, businessId);
  const count = await tx.costCentre.count({ where: { id: { in: ids }, businessId, isActive: true } });
  if (count !== ids.length) throw new BadRequestException('Journal contains an inactive or foreign cost centre.');
}
