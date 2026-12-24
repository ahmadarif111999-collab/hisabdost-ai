import { Body, Controller, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { AuthService } from './auth.service';
import { RecoverDto, LoginDto, RegisterDto, RecoveryRequestDto } from './dto/auth.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Header('Cache-Control', 'no-store')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Post('login')
  @Header('Cache-Control', 'no-store')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Get('partner-mail')
  @Header('Cache-Control', 'no-store')
  partnerMailAvailable() {
    return this.auth.partnerMailAvailable();
  }

  @Post('partner-mail')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  requestPartnerMail(@Body() dto: RecoveryRequestDto) {
    return this.auth.requestPartnerMail(dto.email);
  }

  @Post('recover')
  @Header('Cache-Control', 'no-store')
  recover(@Body() dto: RecoverDto) {
    return this.auth.recover(dto);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: RequestUser) {
    return this.auth.me(user.sub);
  }
}
