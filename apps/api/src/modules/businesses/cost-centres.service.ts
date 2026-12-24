import { defaultTemplate, importCentres, parseSelection, planImport, selectedRows, templatesFor, validateTemplateRows } from './cost-centre-templates.util';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lockDimensions } from '../../common/accounting-dimensions.util';
import { PrismaService } from '../../prisma/prisma.service';
import { BusinessesService } from './businesses.service';

import { clientCanEdit } from './directory-access';
function allowed(access: Awaited<ReturnType<BusinessesService['getUserAccessForBusiness']>>) {
  return Boolean(access.firmMembership || clientCanEdit(access.clientMembership, 'CENTRE_EDIT'));
}
function parse(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid cost centre details.');
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some(k => !['code','name','description','parentId','isActive','expectedUpdatedAt'].includes(k))) throw new BadRequestException('Unsupported cost centre field.');
  if (typeof b.code !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(b.code.trim())) throw new BadRequestException('Enter a 1–40 character cost centre code using letters, digits, hyphens or underscores.');
  if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 200) throw new BadRequestException('Enter a cost centre name of 1–200 characters.');
  if (b.description != null && (typeof b.description !== 'string' || b.description.trim().length > 1000)) throw new BadRequestException('Description must contain at most 1000 characters.');
  if (b.parentId != null && (typeof b.parentId !== 'string' || !b.parentId.trim())) throw new BadRequestException('Invalid parent cost centre.');
  if (typeof b.isActive !== 'boolean') throw new BadRequestException('Specify active status.');
  return { code: b.code.trim().toUpperCase(), name: b.name.trim(), description: typeof b.description === 'string' ? b.description.trim() || null : null, parentId: (b.parentId as string | null | undefined) ?? null, isActive: b.isActive };
}
@Injectable()
export class CostCentresService {
  constructor(private readonly prisma: PrismaService, private readonly businesses: BusinessesService) {}
  async list(userId: string, businessId: string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const rows = await this.prisma.costCentre.findMany({ where: { businessId }, orderBy: { code: 'asc' } });
    return { businessId, canManage: allowed(access), rows };
  }
  async library(userId: string) {
    const member = await this.businesses.ensureFirmUser(userId);
    return { templates: await templatesFor(this.prisma, member.organizationId), canManage: ['FIRM_OWNER','FIRM_PARTNER','FIRM_MANAGER','OWNER','SUPER_ADMIN'].includes(member.role) || member.extraAccess?.includes('TEMPLATES') };
  }
  async saveTemplate(userId: string, templateId: string, body: unknown) {
    const member = await this.businesses.ensureFirmUser(userId);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid template details.');
    const input=body as Record<string,unknown>;
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${member.organizationId} FOR UPDATE`;
      const currentMember=await tx.organizationMember.findFirst({where:{organizationId:member.organizationId,userId,status:'active',OR:[{role:{in:['FIRM_OWNER','FIRM_PARTNER','FIRM_MANAGER','OWNER','SUPER_ADMIN']}},{extraAccess:{has:'TEMPLATES'}}]}});
      if(!currentMember)throw new ForbiddenException('Firm partner or manager access required.');
      const prior=(await templatesFor(tx,member.organizationId)).find(t=>t.id===templateId);
      if(!prior)throw new BadRequestException('Unknown cost centre template.');
      if(input.revision!==prior.revision)throw new ConflictException('Template changed elsewhere. Refresh and retry.');
      const rows=input.restore===true?defaultTemplate(templateId):validateTemplateRows(input.rows);
      await tx.costCentreTemplateConfig.upsert({where:{organizationId_templateId:{organizationId:member.organizationId,templateId}},create:{organizationId:member.organizationId,templateId,rows:rows as Prisma.InputJsonValue},update:{rows:rows as Prisma.InputJsonValue}});
      await tx.auditLog.create({data:{organizationId:member.organizationId,userId,entityType:'CostCentreTemplate',entityId:templateId,action:'COST_CENTRE_TEMPLATE_UPDATED',beforeJson:prior.rows as Prisma.InputJsonValue,afterJson:rows as Prisma.InputJsonValue}});
      return {templates:await templatesFor(tx,member.organizationId),canManage:true};
    });
  }
  async clientTemplates(userId:string,businessId:string) {
    const access=await this.businesses.getUserAccessForBusiness(userId,businessId);
    if(!allowed(access))throw new ForbiddenException('Cost centre management access is required.');
    return {templates:await templatesFor(this.prisma,access.business.organizationId)};
  }
  async previewImport(userId:string,businessId:string,body:unknown) {
    const access=await this.businesses.getUserAccessForBusiness(userId,businessId);
    if(!allowed(access))throw new ForbiddenException('Cost centre management access is required.');
    const rows=selectedRows(await templatesFor(this.prisma,access.business.organizationId),parseSelection(body));
    return {plan:planImport(rows,await this.prisma.costCentre.findMany({where:{businessId}}))};
  }
  async applyImport(userId:string,businessId:string,body:unknown) {
    const access=await this.businesses.getUserAccessForBusiness(userId,businessId);
    if(!allowed(access))throw new ForbiddenException('Cost centre management access is required.');
    const selection=parseSelection(body);
    return this.prisma.$transaction(async tx=>{
      await lockDimensions(tx,businessId);
      const business=await tx.business.findFirst({where:{id:businessId,status:'active'},select:{organizationId:true}});
      if(!business)throw new ForbiddenException('Business is not accessible.');
      const firm=access.firmMembership&&await tx.organizationMember.findFirst({where:{userId,organizationId:business.organizationId,status:'active'}});
      const client=await tx.businessMember.findFirst({where:{businessId,userId,status:'active'}});
      if (!firm && !clientCanEdit(client, 'CENTRE_EDIT')) throw new ForbiddenException('Cost centre management access is required.');
      return importCentres(tx,business.organizationId,businessId,userId,selection);
    },{maxWait:5000,timeout:20000});
  }
  async save(userId: string, businessId: string, body: unknown, id?: string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    if (!allowed(access)) throw new ForbiddenException('Cost centre management access is required.');
    const data = parse(body);
    const input = body as Record<string, unknown>;
    if (id && ['code','name','description','parentId','isActive','expectedUpdatedAt'].some(k => !Object.prototype.hasOwnProperty.call(input,k))) throw new BadRequestException('Refresh and submit the complete editable profile.');
    return this.prisma.$transaction(async tx => {
      await lockDimensions(tx, businessId);
      const business = await tx.business.findFirst({ where: { id: businessId, status: 'active' }, select: { organizationId: true } });
      if (!business) throw new ForbiddenException('Business is not accessible.');
      const firm = access.firmMembership && await tx.organizationMember.findFirst({ where: { userId, organizationId: business.organizationId, status: 'active' } });
      const client = await tx.businessMember.findFirst({ where: { businessId, userId, status: 'active' } });
      if (!firm && !clientCanEdit(client, 'CENTRE_EDIT')) throw new ForbiddenException('Cost centre management access is required.');
      const rows = await tx.costCentre.findMany({ where: { businessId } });
      const previous = id ? rows.find(row => row.id === id) : undefined;
      if (id && !previous) throw new NotFoundException('Cost centre not found in this company.');
      if (previous && (typeof input.expectedUpdatedAt !== 'string' || previous.updatedAt.toISOString() !== input.expectedUpdatedAt)) throw new ConflictException('Cost centre changed elsewhere. Refresh and retry.');
      if (previous && previous.code !== data.code) throw new BadRequestException('Existing cost centre codes are permanent.');
      if (rows.some(row => row.id !== id && row.code.toUpperCase() === data.code)) throw new ConflictException('Cost centre code already exists.');
      const seen = new Set<string>(id ? [id] : []);
      let cursor = data.parentId;
      while (cursor) {
        if (seen.has(cursor)) throw new BadRequestException('Circular cost centre hierarchy is not permitted.');
        seen.add(cursor);
        const parent = rows.find(row => row.id === cursor);
        if (!parent || (data.isActive && !parent.isActive)) throw new BadRequestException('Select a parent in this company; active centres require active ancestors.');
        cursor = parent.parentId;
      }
      if (previous) {
        const descendants = new Set([previous.id]);
        let changed = true;
        while (changed) { changed = false; for (const row of rows) if (row.parentId && descendants.has(row.parentId) && !descendants.has(row.id)) { descendants.add(row.id); changed = true; } }
        if (!data.isActive && rows.some(row => row.id !== previous.id && descendants.has(row.id) && row.isActive)) throw new BadRequestException('Deactivate active child cost centres first.');
        if (previous.parentId !== data.parentId && await tx.journalLine.count({ where: { costCentreId: { in: [...descendants] } } })) throw new BadRequestException('A used cost centre hierarchy cannot be moved; preserve historical allocations.');
      }
      const saved = previous ? await tx.costCentre.update({ where: { id: previous.id }, data }) : await tx.costCentre.create({ data: { businessId, ...data } });
      const snapshot = (row: typeof saved) => ({ code: row.code, name: row.name, parentId: row.parentId, description: row.description, isActive: row.isActive }) as Prisma.InputJsonObject;
      await tx.auditLog.create({ data: { businessId, organizationId: business.organizationId, userId, entityType: 'CostCentre', entityId: saved.id, action: previous ? previous.isActive !== saved.isActive ? saved.isActive ? 'COST_CENTRE_REACTIVATED' : 'COST_CENTRE_DEACTIVATED' : 'COST_CENTRE_UPDATED' : 'COST_CENTRE_CREATED', ...(previous ? { beforeJson: snapshot(previous) } : {}), afterJson: snapshot(saved) } });
      return saved;
    });
  }
}
