import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import { PermissionCode, hasPermission } from '@ivy/permissions';
import { PrismaService } from '../prisma/prisma.module.js';

export interface AuthUser {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
  sessionId: string;
  branchId?: string | null;
  recordScope?: string;
}

export const PERMISSIONS_KEY = 'required_permissions';
export const RequirePermissions = (...permissions: PermissionCode[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const IS_PUBLIC_KEY = 'is_public';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const req = ctx.switchToHttp().getRequest();
    return req.user as AuthUser;
  },
);

const SCOPE_RANK: Record<string, number> = {
  OWN: 1,
  ASSIGNED: 2,
  TEAM: 3,
  BRANCH: 4,
  ORG: 5,
  PLATFORM: 6,
};

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const cookieToken = req.cookies?.ivy_access;
    const authHeader = req.headers?.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7)
        : undefined;
    const token = cookieToken || bearerToken;

    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }

    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      throw new UnauthorizedException('Auth secret unavailable');
    }

    let payload: AuthUser;
    try {
      payload = jwt.verify(token, secret, {
        algorithms: ['HS256'],
        issuer: 'ivy-api',
        audience: 'ivy-web',
      }) as AuthUser;
    } catch {
      throw new UnauthorizedException('Invalid or expired session token');
    }

    // Live PostgreSQL check: ensures revoked permissions, deactivated users, or revoked sessions take effect immediately
    const [session, userRecord] = await Promise.all([
      payload.sessionId
        ? this.prisma.userSession.findUnique({
            where: { id: payload.sessionId },
            select: { revokedAt: true, expiresAt: true },
          })
        : Promise.resolve(null),
      this.prisma.user.findUnique({
        where: { id: payload.userId },
        select: {
          id: true,
          isActive: true,
          organizationId: true,
          email: true,
          fullName: true,
          employee: { select: { branchId: true } },
          userRoles: {
            where: { role: { isActive: true } },
            select: {
              role: {
                select: {
                  code: true,
                  recordScope: true,
                  rolePermissions: {
                    select: { permission: { select: { code: true } } },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    if (!userRecord || !userRecord.isActive) {
      throw new UnauthorizedException('Account is inactive or unavailable');
    }
    if (session && (session.revokedAt || session.expiresAt < new Date())) {
      throw new UnauthorizedException('Session has been revoked or expired');
    }

    const roles = userRecord.userRoles.map((ur) => ur.role.code);
    const permSet = new Set<string>();
    let highestScope = 'OWN';
    for (const ur of userRecord.userRoles) {
      if ((SCOPE_RANK[ur.role.recordScope] || 0) > (SCOPE_RANK[highestScope] || 0)) {
        highestScope = ur.role.recordScope;
      }
      for (const rp of ur.role.rolePermissions) {
        permSet.add(rp.permission.code);
      }
    }

    req.user = {
      userId: userRecord.id,
      organizationId: userRecord.organizationId,
      email: userRecord.email,
      fullName: userRecord.fullName,
      roles,
      permissions: Array.from(permSet),
      sessionId: payload.sessionId,
      branchId: userRecord.employee?.branchId ?? null,
      recordScope: highestScope,
    } satisfies AuthUser;

    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<PermissionCode[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    if (!user) {
      throw new UnauthorizedException('Authentication required');
    }
    if (!hasPermission(user.permissions, required)) {
      throw new ForbiddenException('Insufficient permissions for this operation');
    }
    return true;
  }
}
