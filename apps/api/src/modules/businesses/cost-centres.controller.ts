import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CostCentresService } from './cost-centres.service';
@Controller('businesses/:businessId/cost-centres')
@UseGuards(JwtAuthGuard)
export class CostCentresController {
  constructor(private readonly centres: CostCentresService) {}
  @Get()
  list(@CurrentUser() user: RequestUser, @Param('businessId') businessId: string) { return this.centres.list(user.sub, businessId); }
  @Post()
  create(@CurrentUser() user: RequestUser, @Param('businessId') businessId: string, @Body() body: unknown) { return this.centres.save(user.sub, businessId, body); }
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('businessId') businessId: string, @Param('id') id: string, @Body() body: unknown) { return this.centres.save(user.sub, businessId, body, id); }
}
