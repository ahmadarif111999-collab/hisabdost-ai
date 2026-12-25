import { Body, Controller, Get, Header, Query, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { BusinessesService } from './businesses.service';
import { CreateBusinessDto } from './dto/create-business.dto';

@Controller('businesses')
@UseGuards(JwtAuthGuard)
export class BusinessesController {
  constructor(private readonly businesses: BusinessesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: RequestUser, @Query('workspace') workspace?: string) {
    if (workspace === '1') return this.businesses.workspace(user.sub);
    return this.businesses.list(user.sub);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateBusinessDto) {
    return this.businesses.create(user.sub, dto);
  }

  @Patch(':businessId/dashboard-preferences')
  dashboardPreferences(@CurrentUser() user: RequestUser, @Param('businessId') businessId: string, @Body() body: unknown) {
    return this.businesses.updateDashboardPreferences(user.sub, businessId, body);
  }

  @Get(':businessId')
  get(@CurrentUser() user: RequestUser, @Param('businessId') businessId: string) {
    return this.businesses.getAccessibleBusiness(user.sub, businessId);
  }
}
