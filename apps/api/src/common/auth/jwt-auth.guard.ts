import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header = request.headers.authorization || '';
    const [type, token] = header.split(' ');

    if (type !== 'Bearer' || !token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    try {
      request.user = await this.jwt.verifyAsync(token, { algorithms: ['HS256'] });
      if (!request.user?.sub || typeof request.user.sub !== "string") throw new UnauthorizedException();
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    const user = await this.prisma.user.findUnique({
      where: {id: request.user.sub}, select: {updatedAt: true},
    });
    const { version, iat } = request.user;
    // Existing signed sessions remain valid unless the account changed since issuance.
    if (!user || (version == null
      ? !Number.isInteger(iat) || iat < Math.floor(user.updatedAt.getTime() / 1000)
      : version !== user.updatedAt.getTime())) {
      throw new UnauthorizedException('Sign in again.');
    }
    return true;
  }
}
