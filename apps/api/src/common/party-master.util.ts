import { BadRequestException, ConflictException } from '@nestjs/common';
import { Customer, Vendor, Prisma } from '@prisma/client';

export type PartyKind = 'customer' | 'vendor';
export type PartyRow = Customer | Vendor;
export function partyKind(value: string): PartyKind {
  if (value !== 'customer' && value !== 'vendor') throw new BadRequestException('Invalid party type.');
  return value;
}
export function cleanPartyName(value: string) {
  if (typeof value !== 'string') throw new BadRequestException('Party name is required.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 200) throw new BadRequestException('Party name must contain 1 to 200 characters.');
  return name;
}
export function partyKey(value: string) { return value.trim().replace(/\s+/g, ' ').toLowerCase(); }
// All new party writers, including legacy name-based posting, take the same transaction-scoped lock.
// No period or Business row lock is acquired by the master-data service.
export async function lockPartyMaster(tx: Prisma.TransactionClient, businessId: string, kind: PartyKind) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${businessId}), hashtext(${`party-master:${kind}`}))`;
}
export function partyRows(tx: Prisma.TransactionClient, businessId: string, kind: PartyKind): Promise<PartyRow[]> {
  const args = { where: { businessId }, orderBy: { name: 'asc' as const } };
  return kind === 'customer' ? tx.customer.findMany(args) : tx.vendor.findMany(args);
}
export async function findOrCreatePostingParty(tx: Prisma.TransactionClient, businessId: string, userId: string, kind: PartyKind, rawName: string, allowInactive = false) {
  const name = cleanPartyName(rawName);
  await lockPartyMaster(tx, businessId, kind);
  const args = { where: { businessId }, select: { id: true, name: true, isActive: true } };
  const rows = kind === 'customer' ? await tx.customer.findMany(args) : await tx.vendor.findMany(args);
  const matches = rows.filter(row => partyKey(row.name) === partyKey(name));
  if (matches.length > 1) throw new ConflictException('Multiple existing parties have this name. Ask an authorized user to give them distinct names before posting by name.');
  if (matches.length === 1) {
    if (!matches[0].isActive && !allowInactive) throw new BadRequestException('This party is inactive. Reactivate it before recording new sales or purchases.');
    return matches[0];
  }
  const data = { businessId, name };
  const row = kind === 'customer' ? await tx.customer.create({ data }) : await tx.vendor.create({ data });
  const business = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { organizationId: true } });
  await tx.auditLog.create({ data: { businessId, organizationId: business.organizationId, userId, action: 'PARTY_CREATED_FROM_POSTING', entityType: kind === 'customer' ? 'Customer' : 'Vendor', entityId: row.id, afterJson: { name } } });
  return row;
}
