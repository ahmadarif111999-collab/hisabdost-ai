import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { BusinessesService } from '../businesses/businesses.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateComplianceEventDto } from './dto/create-compliance-event.dto';

@Injectable()
export class ComplianceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  async list(userId: string, businessId: string) {
    await this.businesses.getAccessibleBusiness(userId, businessId);
    return this.prisma.businessComplianceEvent.findMany({
      where: { businessId },
      orderBy: { dueDate: 'asc' },
    });
  }

  async choices(userId:string,businessId:string){
    const {business:b,firmMembership,clientMembership}=await this.businesses.getUserAccessForBusiness(userId,businessId);
    if(!firmMembership&&!['CLIENT_MANAGER','CLIENT_OWNER'].includes(clientMembership?.role||''))return [];
    return ['Income tax review',...(b.isSalesTaxRegistered?['Sales tax return']:[]),...(b.isWithholdingAgent?['Withholding statement']:[]),...(b.isSecpRegistered?['SECP annual return']:[])];
  }

  async schedule(userId:string,businessId:string,body:any){
    const choices=await this.choices(userId,businessId);
    if(!choices.includes(body?.title))throw new ForbiddenException('Choose an applicable reminder.');
    const start=new Date(body.date);
    if(!Number.isFinite(+start)||start.toISOString().slice(0,10)!==body.date||![1,3,12].includes(body.interval)||body.confirmed!==true)throw new BadRequestException('Confirm the first due date and interval.');
    const dates=Array.from({length:12/body.interval},(_,i)=>{
      const m=start.getUTCMonth()+i*body.interval;
      return new Date(Date.UTC(start.getUTCFullYear(),m,Math.min(start.getUTCDate(),new Date(Date.UTC(start.getUTCFullYear(),m+1,0)).getUTCDate())));
    });
    return this.prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${businessId} FOR UPDATE`;
      let created=0;
      for(const dueDate of dates){
        const where={businessId,dueDate,title:body.title};
        if(await tx.businessComplianceEvent.findFirst({where}))continue;
        await tx.businessComplianceEvent.create({data:{...where,authority:body.title.startsWith('SECP')?'SECP':'FBR',notes:'User-confirmed planning reminder. Verify the applicable filing deadline.'}});created++;
      }
      return {created};
    });
  }
  async create(userId: string, businessId: string, dto: CreateComplianceEventDto) {
    if(!(await this.choices(userId,businessId)).length)throw new ForbiddenException();
    return this.prisma.businessComplianceEvent.create({
      data: {
        businessId,
        title: dto.title,
        authority: dto.authority,
        dueDate: new Date(dto.dueDate),
        notes: dto.notes,
      },
    });
  }
}
