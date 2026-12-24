import crypto from 'node:crypto';
import {
  BadRequestException,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  Req,
  Res,
  UnauthorizedException,
  Body,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { AuthUser, CurrentUser, Public } from '../common/auth.guards.js';
import { parseWithZod } from '../common/http-helpers.js';
import { loginSchema } from '@ivy/validation';
import { sha256Text } from '@ivy/utilities';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private signAccessToken(payload: AuthUser): string {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) throw new Error('JWT_ACCESS_SECRET not configured');
    return jwt.sign(payload, secret, {
      algorithm: 'HS256',
      expiresIn: '2h',
      issuer: 'ivy-api',
      audience: 'ivy-web',
    });
  }

  private async buildAuthUser(userId: string, sessionId: string): Promise<AuthUser> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        employee: true,
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });
    const roles = user.userRoles.map((ur) => ur.role.code);
    const permSet = new Set<string>();
    for (const ur of user.userRoles) {
      for (const rp of ur.role.rolePermissions) {
        permSet.add(rp.permission.code);
      }
    }
    return {
      userId: user.id,
      organizationId: user.organizationId,
      email: user.email,
      fullName: user.fullName,
      roles,
      permissions: Array.from(permSet),
      sessionId,
      branchId: user.employee?.branchId ?? null,
    };
  }

  async login(
    input: { email: string; password: string; mfaCode?: string },
    ipAddress?: string,
    userAgent?: string,
    correlationId?: string,
  ) {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user || !user.isActive) {
      await this.prisma.loginHistory.create({
        data: { email, success: false, reason: 'USER_NOT_FOUND_OR_INACTIVE', ipAddress, userAgent },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.prisma.loginHistory.create({
        data: { userId: user.id, email, success: false, reason: 'ACCOUNT_LOCKED', ipAddress, userAgent },
      });
      throw new UnauthorizedException('Account temporarily locked due to repeated failed attempts');
    }

    const valid = await argon2.verify(user.passwordHash, input.password);
    if (!valid) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id: user.id },
          data: { failedLoginCount: { increment: 1 } },
          select: { failedLoginCount: true },
        });
        if (updated.failedLoginCount >= MAX_FAILED_ATTEMPTS) {
          await tx.user.update({
            where: { id: user.id },
            data: { lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000) },
          });
        }
      });
      await this.prisma.loginHistory.create({
        data: { userId: user.id, email, success: false, reason: 'INVALID_PASSWORD', ipAddress, userAgent },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    const rawRefresh = crypto.randomBytes(48).toString('hex');
    const refreshHash = sha256Text(rawRefresh);
    const session = await this.prisma.userSession.create({
      data: {
        userId: user.id,
        refreshTokenHash: refreshHash,
        userAgent,
        ipAddress,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    await this.prisma.loginHistory.create({
      data: { userId: user.id, email, success: true, ipAddress, userAgent },
    });

    const authUser = await this.buildAuthUser(user.id, session.id);
    const accessToken = this.signAccessToken(authUser);

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: 'AUTH_LOGIN',
      entityType: 'UserSession',
      entityId: session.id,
      correlationId,
      ipAddress,
    });

    const org = await this.prisma.organization.findUnique({ where: { id: user.organizationId } });

    return { accessToken, refreshToken: rawRefresh, user: authUser, organization: org };
  }

  async refresh(rawRefresh: string | undefined, ipAddress?: string, userAgent?: string) {
    if (!rawRefresh) throw new UnauthorizedException('Missing refresh token');
    const hash = sha256Text(rawRefresh);
    const existing = await this.prisma.userSession.findUnique({ where: { refreshTokenHash: hash } });
    if (!existing) {
      throw new UnauthorizedException('Refresh session expired or revoked');
    }
    if (existing.revokedAt) {
      // Refresh token reuse detected: revoke all active sessions for this user
      await this.prisma.userSession.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token reuse detected; all sessions revoked');
    }
    if (existing.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh session expired or revoked');
    }
    const nextRawRefresh = crypto.randomBytes(48).toString('hex');
    const nextHash = sha256Text(nextRawRefresh);

    const newSession = await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.userSession.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count !== 1) {
        throw new UnauthorizedException('Refresh session already rotated');
      }
      return tx.userSession.create({
        data: {
          userId: existing.userId,
          refreshTokenHash: nextHash,
          ipAddress,
          userAgent,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      });
    });
    const authUser = await this.buildAuthUser(existing.userId, newSession.id);
    const accessToken = this.signAccessToken(authUser);
    return { accessToken, refreshToken: nextRawRefresh, user: authUser };
  }

  async logout(sessionId: string, authUser?: AuthUser, correlationId?: string) {
    await this.prisma.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (authUser) {
      await this.audit.log({
        organizationId: authUser.organizationId,
        actorUserId: authUser.userId,
        action: 'AUTH_LOGOUT',
        entityType: 'UserSession',
        entityId: sessionId,
        correlationId,
      });
    }
  }

  async verifyPasswordReauth(userId: string, password: string): Promise<boolean> {
    if (!password) throw new BadRequestException('Password is required for re-authentication');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const ok = await argon2.verify(user.passwordHash, password);
    if (!ok) {
      throw new UnauthorizedException('Re-authentication failed: incorrect password');
    }
    return true;
  }

  async getMe(authUser: AuthUser) {
    const fresh = await this.buildAuthUser(authUser.userId, authUser.sessionId);
    const org = await this.prisma.organization.findUnique({ where: { id: fresh.organizationId } });
    return { user: fresh, organization: org };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private isSecureCookie(req?: any): boolean {
    if (process.env.COOKIE_SECURE === 'true') return true;
    if (process.env.COOKIE_SECURE === 'false') return false;
    if (!req) return false;
    const forwardedProto = String(req.headers?.['x-forwarded-proto'] || '').toLowerCase();
    return Boolean(req.secure || forwardedProto === 'https');
  }

  private cookieOptions(maxAgeMs: number, req?: any) {
    return {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: this.isSecureCookie(req),
      path: '/',
      maxAge: maxAgeMs,
    };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('login')
  async login(@Body() body: unknown, @Req() req: any, @Res({ passthrough: true }) res: any) {
    const parsed = parseWithZod(loginSchema, body);
    const result = await this.authService.login(
      parsed,
      req.ip,
      req.headers['user-agent'],
      req.correlationId,
    );
    res.cookie('ivy_access', result.accessToken, this.cookieOptions(2 * 60 * 60 * 1000, req));
    res.cookie('ivy_refresh', result.refreshToken, this.cookieOptions(7 * 24 * 60 * 60 * 1000, req));
    return {
      success: true,
      data: {
        user: result.user,
        organization: result.organization,
      },
    };
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('refresh')
  async refresh(@Req() req: any, @Res({ passthrough: true }) res: any) {
    const rawRefresh = req.cookies?.ivy_refresh;
    const result = await this.authService.refresh(rawRefresh, req.ip, req.headers['user-agent']);
    res.cookie('ivy_access', result.accessToken, this.cookieOptions(2 * 60 * 60 * 1000, req));
    res.cookie('ivy_refresh', result.refreshToken, this.cookieOptions(7 * 24 * 60 * 60 * 1000, req));
    return { success: true, data: { user: result.user } };
  }

  @Post('logout')
  async logout(@CurrentUser() user: AuthUser, @Req() req: any, @Res({ passthrough: true }) res: any) {
    await this.authService.logout(user.sessionId, user, req.correlationId);
    const clearOpts = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: this.isSecureCookie(req),
      path: '/',
    };
    res.clearCookie('ivy_access', clearOpts);
    res.clearCookie('ivy_refresh', clearOpts);
    return { success: true, data: { loggedOut: true } };
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const data = await this.authService.getMe(user);
    return { success: true, data };
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('reauth')
  async reauth(@CurrentUser() user: AuthUser, @Body() body: { password?: string }) {
    await this.authService.verifyPasswordReauth(user.userId, body?.password || '');
    return { success: true, data: { verified: true } };
  }
}

@Module({
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
