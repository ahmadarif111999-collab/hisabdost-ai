import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CommercialPurchasesService } from './commercial-purchases.service';
import { CommercialPurchaseDto } from './dto/commercial-purchase.dto';

@Controller('accounting/businesses/:businessId/commercial-purchases')
@UseGuards(JwtAuthGuard)
export class CommercialPurchasesController {
  constructor(private readonly service: CommercialPurchasesService) {}
  @Get('options')
  options(@CurrentUser() user: RequestUser,@Param('businessId') businessId:string, @Query('scope') scope?: string) {
    if (scope === 'permission') return this.service.postingPermission(user.sub, businessId);
    return this.service.options(user.sub,businessId);
  }
  @Get('recent/:kind')
  recent(@CurrentUser() user:RequestUser,@Param('businessId') businessId:string,@Param('kind') kind:string) {
    return this.service.recent(user.sub,businessId,kind);
  }
  @Get(':kind/:referenceNo')
  detail(@CurrentUser() user: RequestUser,@Param('businessId') businessId:string,@Param('kind') kind:string,@Param('referenceNo') referenceNo:string) {
    return this.service.detail(user.sub,businessId,kind,referenceNo);
  }
  @Post()
  create(@CurrentUser() user: RequestUser,@Param('businessId') businessId:string,@Body() dto:CommercialPurchaseDto) {
    return this.service.create(user.sub,businessId,dto);
  }
}
