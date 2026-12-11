import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { PartySubledgersService } from './party-subledgers.service';
@Controller('accounting/businesses/:businessId/party-subledgers/:kind')
@UseGuards(JwtAuthGuard)
export class PartySubledgersController {
  constructor(private readonly subledgers:PartySubledgersService) {}
  @Get()
  summary(@CurrentUser() user:RequestUser,@Param('businessId') businessId:string,@Param('kind') kind:string,@Query('asOf') asOf?:string) {return this.subledgers.read(user.sub,businessId,kind,undefined,asOf);}
  @Get(':partyId')
  detail(@CurrentUser() user:RequestUser,@Param('businessId') businessId:string,@Param('kind') kind:string,@Param('partyId') partyId:string,@Query('asOf') asOf?:string) {return this.subledgers.read(user.sub,businessId,kind,partyId,asOf);}
  @Post(':partyId')
  change(@CurrentUser() user:RequestUser,@Param('businessId') businessId:string,@Param('kind') kind:string,@Param('partyId') partyId:string,@Body() body:unknown) {return this.subledgers.change(user.sub,businessId,kind,partyId,body);}
}
