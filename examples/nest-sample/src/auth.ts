import { type CanActivate, type ExecutionContext, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const IS_PUBLIC = 'isPublic';
export const Open = () => SetMetadata(IS_PUBLIC, true);

/** Accepts one fixed token. For demonstration only. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride(IS_PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const { authorization } = context.switchToHttp().getRequest().headers;
    if (authorization !== 'Bearer sample-token') throw new UnauthorizedException();
    return true;
  }
}
