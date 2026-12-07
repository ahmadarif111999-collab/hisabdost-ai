import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { PartyMastersService } from './party-masters.service';

@Controller('businesses/:businessId/parties/:kind')
@UseGuards(JwtAuthGuard)
export class PartyMastersController {
  constructor(private readonly parties: PartyMastersService) {}
  @Get()
  list(@CurrentUser() user: RequestUser, @Param('businessId') businessId: string, @Param('kind') kind: string) {
    return this.parties.list(user.sub, businessId, kind);
  }
  @Post()
  create(@CurrentUser() user: RequestUser, @Param('businessId') businessId: string, @Param('kind') kind: string, @Body() body: unknown) {
    return this.parties.save(user.sub, businessId, kind, body);
  }
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('businessId') businessId: string, @Param('kind') kind: string, @Param('id') id: string, @Body() body: unknown) {
    return this.parties.save(user.sub, businessId, kind, body, id);
  }
}
