import { cleanTaxIdentifier, taxIdentifierErrors } from '@pakbooks/shared/tax-identifiers.cjs';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BusinessesService } from './businesses.service';
import { clientCanEdit, partyGrant } from './directory-access';
import { cleanPartyName, lockPartyMaster, partyKey, partyKind, partyRows, PartyKind } from '../../common/party-master.util';

const textFields = ['code', 'contactPerson', 'phone', 'email', 'ntn', 'strn', 'address', 'defaultAccountId'] as const;
type Profile = { name: string; isActive: boolean; isSalesTaxRegistered: boolean | null; paymentTermsDays: number | null } & Record<typeof textFields[number], string | null>;
function profile(body: unknown): Profile {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid party details.');
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some(k => !['name','isActive','isSalesTaxRegistered','paymentTermsDays','expectedUpdatedAt',...textFields].includes(k))) throw new BadRequestException('Unsupported party field.');
  const data = { name: cleanPartyName(input.name as string) } as Profile;
  for (const key of textFields) {
    const value = input[key];
    if (value != null && typeof value !== 'string') throw new BadRequestException(`Invalid ${key}.`);
    const clean = typeof value === 'string' ? value.trim() : '';
    const limit = key === 'address' ? 1000 : key === 'email' ? 254 : key === 'code' || key === 'ntn' || key === 'strn' || key === 'phone' ? 60 : 200;
    if (key !== 'ntn' && key !== 'strn' && clean.length > limit) throw new BadRequestException(`${key} is too long.`);
    data[key] = clean || null;
  }
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw new BadRequestException('Invalid email address.');
  if (input.isActive !== undefined && typeof input.isActive !== 'boolean') throw new BadRequestException('Invalid active status.');
  data.isActive = input.isActive !== false;
  if (input.isSalesTaxRegistered != null && typeof input.isSalesTaxRegistered !== 'boolean') throw new BadRequestException('Invalid sales tax registration status.');
  data.isSalesTaxRegistered = (input.isSalesTaxRegistered as boolean | null | undefined) ?? null;
  const terms = input.paymentTermsDays;
  if (terms != null && (typeof terms !== 'number' || !Number.isInteger(terms) || terms < 0 || terms > 365)) throw new BadRequestException('Payment terms must be a whole number from 0 to 365 days.');
  data.paymentTermsDays = (terms as number | null | undefined) ?? null;
  return data;
}
function canManage(access: Awaited<ReturnType<BusinessesService['getUserAccessForBusiness']>>, kind: PartyKind) {
  return Boolean(access.firmMembership || clientCanEdit(access.clientMembership, partyGrant(kind)));
}
// The current ledger identifies receivables/payables through the existing control codes.
// Include active, approved descendants only; do not offer cash, bank, inventory or unrelated liabilities.
async function eligibleAccounts(tx: Prisma.TransactionClient, businessId: string, kind: PartyKind) {
  const accounts = await tx.account.findMany({ where: { businessId, isActive: true, requiresReview: false, type: kind === 'customer' ? 'ASSET' : 'LIABILITY' }, select: { id: true, code: true, name: true, parentAccountId: true }, orderBy: { code: 'asc' } });
  const rootCode = kind === 'customer' ? '1100' : '2000';
  const ids = new Set(accounts.filter(a => a.code === rootCode).map(a => a.id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const account of accounts) if (account.parentAccountId && ids.has(account.parentAccountId) && !ids.has(account.id)) { ids.add(account.id); changed = true; }
  }
  return accounts.filter(a => ids.has(a.id)).map(({ id, code, name }) => ({ id, code, name }));
}
@Injectable()
export class PartyMastersService {
  constructor(private readonly prisma: PrismaService, private readonly businesses: BusinessesService) {}

  async list(userId: string, businessId: string, rawKind: string) {
    const kind = partyKind(rawKind);
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const [rows, accounts] = await Promise.all([
      partyRows(this.prisma, businessId, kind),
      eligibleAccounts(this.prisma, businessId, kind),
    ]);
    return { businessId, kind, canManage: canManage(access, kind), rows, accounts };
  }

  async save(userId: string, businessId: string, rawKind: string, body: unknown, id?: string) {
    const kind = partyKind(rawKind);
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    if (!canManage(access, kind)) throw new ForbiddenException('You need permission to manage this directory.');
    const data = profile(body);
    if (data.phone && (!/^\+?[0-9() .-]+$/.test(data.phone) || !/^\d{7,15}$/.test(data.phone.replace(/\D/g,'')))) {
      const old = id && await (kind==='customer'?this.prisma.customer.findFirst({where:{id,businessId}}):this.prisma.vendor.findFirst({where:{id,businessId}}));
      if (!old || old.phone !== data.phone) throw new BadRequestException('Phone must contain 7 to 15 digits, with optional + and separators.');
    }
    const input = body as Record<string, unknown>;
    // PATCH replaces the editable profile, not accounting or identity fields. Reject incomplete updates.
    if (id && ['name','isActive','isSalesTaxRegistered','paymentTermsDays',...textFields].some(key => !Object.prototype.hasOwnProperty.call(input,key))) throw new BadRequestException('Refresh and submit the complete editable profile.');
    const expected = input.expectedUpdatedAt;
    if (id && (typeof expected !== 'string' || Number.isNaN(new Date(expected).getTime()))) throw new BadRequestException('Refresh this party before editing.');
    return this.prisma.$transaction(async tx => {
      await lockPartyMaster(tx, businessId, kind);
      const business = await tx.business.findFirst({ where: { id: businessId, status: 'active' }, select: { organizationId: true } });
      if (!business) throw new ForbiddenException('Business is not accessible.');
      const firm = access.firmMembership && await tx.organizationMember.findFirst({ where: { userId, organizationId: business.organizationId, status: 'active' } });
      const client = await tx.businessMember.findFirst({ where: { businessId, userId, status: 'active' } });
      if (!firm && !clientCanEdit(client, partyGrant(kind))) throw new ForbiddenException('Party management access is required.');
      const rows = await partyRows(tx, businessId, kind);
      const previous = id ? rows.find(row => row.id === id) : undefined;
      if (id && !previous) throw new NotFoundException('Party not found in this company.');
      if (previous && previous.updatedAt.toISOString() !== new Date(expected as string).toISOString()) throw new ConflictException('Party was updated elsewhere. Refresh and try again.');
      const taxInput = { ntn: input.ntn, strn: input.strn, isSalesTaxRegistered: data.isSalesTaxRegistered };
      const taxErrors = taxIdentifierErrors(taxInput, previous);
      const taxError = Object.values(taxErrors)[0];
      if (taxError) throw new BadRequestException(taxError);
      // Preserve an exact unchanged historical identifier, even if it predates these rules.
      for (const key of ['ntn', 'strn'] as const) data[key] = previous && input[key] === previous[key] ? previous[key] : cleanTaxIdentifier(input[key]);
      if ((!previous || partyKey(previous.name) !== partyKey(data.name)) && rows.some(row => row.id !== id && partyKey(row.name) === partyKey(data.name))) throw new ConflictException('A party with this name already exists, including inactive records. Open that record instead.');
      if (data.code && (!previous?.code || partyKey(previous.code) !== partyKey(data.code)) && rows.some(row => row.id !== id && row.code && partyKey(row.code) === partyKey(data.code!))) throw new ConflictException('This party code already exists.');
      if (data.defaultAccountId && !(await eligibleAccounts(tx, businessId, kind)).some(a => a.id === data.defaultAccountId)) throw new BadRequestException('Select an active, approved account of the correct type belonging to this company.');
      // This metadata never creates a journal or edits a party opening balance.
      const saved = kind === 'customer'
        ? id ? await tx.customer.update({ where: { id }, data }) : await tx.customer.create({ data: { businessId, ...data } })
        : id ? await tx.vendor.update({ where: { id }, data }) : await tx.vendor.create({ data: { businessId, ...data } });
      const snapshot = (row: typeof saved) => ({ ...Object.fromEntries(textFields.map(key => [key, row[key]])), name: row.name, isActive: row.isActive, isSalesTaxRegistered: row.isSalesTaxRegistered, paymentTermsDays: row.paymentTermsDays }) as Prisma.InputJsonObject;
      await tx.auditLog.create({ data: { businessId, organizationId: business.organizationId, userId, entityType: kind === 'customer' ? 'Customer' : 'Vendor', entityId: saved.id, action: previous ? previous.isActive !== saved.isActive ? saved.isActive ? 'PARTY_REACTIVATED' : 'PARTY_DEACTIVATED' : 'PARTY_UPDATED' : 'PARTY_CREATED', ...(previous ? { beforeJson: snapshot(previous) } : {}), afterJson: snapshot(saved) } });
      return saved;
    }, { maxWait: 5000, timeout: 20000 });
  }
}
