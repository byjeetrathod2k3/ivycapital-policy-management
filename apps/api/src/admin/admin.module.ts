import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import argon2 from 'argon2';
import { nextSequenceNumber } from '@ivy/database';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { CacheService } from '../common/cache.service.js';
import { AuthUser, CurrentUser, Public, RequirePermissions } from '../common/auth.guards.js';
import {
  PERMISSION_REGISTRY,
  Permissions,
  resolveWithDependencies,
} from '@ivy/permissions';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly cache: CacheService,
  ) {}

  async getHealth() {
    await this.prisma.$queryRaw`SELECT 1`;
    const [pendingOutbox, pendingJobs, failedOutbox] = await Promise.all([
      this.prisma.outboxEvent.count({ where: { status: 'PENDING' } }),
      this.prisma.scheduledJob.count({ where: { status: 'PENDING' } }),
      this.prisma.outboxEvent.count({ where: { status: 'DEAD_LETTER' } }),
    ]);
    return {
      status: 'ok',
      database: 'postgresql_connected',
      timestamp: new Date().toISOString(),
      queues: { pendingOutbox, pendingJobs, failedOutbox },
    };
  }

  async listUsers(user: AuthUser) {
    return this.prisma.user.findMany({
      where: { organizationId: user.organizationId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        isActive: true,
        mfaEnabled: true,
        lastLoginAt: true,
        createdAt: true,
        employee: { include: { branch: true } },
        userRoles: { include: { role: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createUser(
    user: AuthUser,
    body: {
      email: string;
      fullName: string;
      password: string;
      phone?: string;
      roleCode?: string;
      roleCodes?: string[];
      department?: string;
      designation?: string;
      branchId?: string;
    },
    correlationId?: string,
  ) {
    if (!body.email || !body.fullName || !body.password || body.password.length < 8) {
      throw new BadRequestException('Valid email, fullName, and password (min 8 chars) required');
    }
    const roleCodes = body.roleCodes?.length
      ? body.roleCodes
      : body.roleCode
      ? [body.roleCode]
      : [];
    if (roleCodes.length === 0) {
      throw new BadRequestException('At least one roleCode is required');
    }
    if (roleCodes.includes('SUPER_ADMIN') && !user.roles.includes('SUPER_ADMIN')) {
      throw new ForbiddenException('Only SUPER_ADMIN can assign the SUPER_ADMIN role');
    }

    const roles = await this.prisma.role.findMany({ where: { code: { in: roleCodes } } });
    if (roles.length !== roleCodes.length) {
      throw new BadRequestException(`One or more unknown role codes: ${roleCodes.join(', ')}`);
    }

    const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id });
    const primaryRole = roles[0];

    const created = await this.prisma.$transaction(async (tx) => {
      const employeeCode =
        !roleCodes.includes('CUSTOMER') && !roleCodes.includes('REFERRAL_AGENT')
          ? await nextSequenceNumber(tx, user.organizationId, 'IVY-EMP')
          : undefined;
      return tx.user.create({
        data: {
          organizationId: user.organizationId,
          email: body.email.trim().toLowerCase(),
          fullName: body.fullName.trim(),
          phone: body.phone || null,
          passwordHash,
          isActive: true,
          userRoles: { create: roles.map((r) => ({ roleId: r.id })) },
          employee: employeeCode
            ? {
                create: {
                  branchId: body.branchId || null,
                  employeeCode,
                  department: body.department || 'Operations',
                  designation: body.designation || primaryRole.name,
                },
              }
            : undefined,
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          isActive: true,
          userRoles: { include: { role: true } },
          employee: true,
        },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'ADMIN_USER_CREATE',
      entityType: 'User',
      entityId: created.id,
      newValues: { email: created.email, roleCodes },
      correlationId,
    });

    return created;
  }

  async updateUser(user: AuthUser, id: string, body: any, correlationId?: string) {
    const target = await this.prisma.user.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { userRoles: { include: { role: true } } },
    });
    if (!target) throw new NotFoundException('User not found');

    // Guard against deactivating the last active SUPER_ADMIN
    if (body.isActive === false && target.userRoles.some((ur) => ur.role.code === 'SUPER_ADMIN')) {
      const activeAdmins = await this.prisma.user.count({
        where: {
          organizationId: user.organizationId,
          isActive: true,
          userRoles: { some: { role: { code: 'SUPER_ADMIN' } } },
        },
      });
      if (activeAdmins <= 1) {
        throw new BadRequestException('Cannot deactivate the last active Super Administrator');
      }
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        fullName: body.fullName ?? undefined,
        phone: body.phone ?? undefined,
        isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
      },
      select: { id: true, email: true, fullName: true, isActive: true },
    });

    const roleCodes: string[] | undefined = body.roleCodes
      ? body.roleCodes
      : body.roleCode
      ? [body.roleCode]
      : undefined;

    if (roleCodes && roleCodes.length > 0) {
      if (roleCodes.includes('SUPER_ADMIN') && !user.roles.includes('SUPER_ADMIN')) {
        throw new ForbiddenException('Only SUPER_ADMIN can assign the SUPER_ADMIN role');
      }
      const roles = await this.prisma.role.findMany({ where: { code: { in: roleCodes } } });
      if (roles.length !== roleCodes.length) {
        throw new BadRequestException('One or more unknown role codes');
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({
          data: roles.map((r) => ({ userId: id, roleId: r.id })),
        });
        await tx.organization.update({
          where: { id: user.organizationId },
          data: { permissionsVersion: { increment: 1 } },
        });
      });
    }

    if (body.branchId !== undefined) {
      await this.prisma.employee.updateMany({
        where: { userId: id },
        data: { branchId: body.branchId || null },
      });
    }

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'ADMIN_USER_UPDATE',
      entityType: 'User',
      entityId: id,
      newValues: body,
      correlationId,
    });
    return updated;
  }

  async revokeUserSessions(user: AuthUser, targetUserId: string, correlationId?: string) {
    const targetUser = await this.prisma.user.findFirst({
      where: { id: targetUserId, organizationId: user.organizationId },
      select: { id: true },
    });
    if (!targetUser) throw new NotFoundException('User not found');
    const res = await this.prisma.userSession.updateMany({
      where: { userId: targetUserId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'ADMIN_SESSIONS_REVOKE',
      entityType: 'User',
      entityId: targetUserId,
      newValues: { revokedCount: res.count },
      correlationId,
    });
    return { revokedCount: res.count };
  }

  async getEffectivePermissions(user: AuthUser, targetUserId: string) {
    const target = await this.prisma.user.findFirst({
      where: { id: targetUserId, organizationId: user.organizationId },
      include: {
        userRoles: {
          where: { role: { isActive: true } },
          include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
        },
      },
    });
    if (!target) throw new NotFoundException('User not found');
    const perms = new Set<string>();
    for (const ur of target.userRoles) {
      for (const rp of ur.role.rolePermissions) {
        perms.add(rp.permission.code);
      }
    }
    return {
      userId: target.id,
      roles: target.userRoles.map((ur) => ({
        code: ur.role.code,
        name: ur.role.name,
        recordScope: ur.role.recordScope,
      })),
      effectivePermissions: Array.from(perms).sort(),
    };
  }

  getPermissionRegistry() {
    return PERMISSION_REGISTRY;
  }

  async listRoles() {
    return this.prisma.role.findMany({
      include: {
        rolePermissions: { include: { permission: true } },
        _count: { select: { userRoles: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  async createRole(
    user: AuthUser,
    body: {
      code: string;
      name: string;
      description?: string;
      recordScope?: string;
      permissionCodes?: string[];
      cloneFromRoleId?: string;
    },
    correlationId?: string,
  ) {
    if (!body.code || !body.name) {
      throw new BadRequestException('Role code and name are required');
    }
    const cleanCode = body.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const existing = await this.prisma.role.findUnique({ where: { code: cleanCode } });
    if (existing) {
      throw new BadRequestException(`Role with code ${cleanCode} already exists`);
    }

    let seedPerms: string[] = body.permissionCodes || [];
    if (body.cloneFromRoleId && seedPerms.length === 0) {
      const source = await this.prisma.role.findUnique({
        where: { id: body.cloneFromRoleId },
        include: { rolePermissions: { include: { permission: true } } },
      });
      if (!source) throw new NotFoundException('Source role to clone not found');
      seedPerms = source.rolePermissions.map((rp) => rp.permission.code);
    }

    const resolvedCodes = resolveWithDependencies(seedPerms);
    const dbPerms = await this.prisma.permission.findMany({
      where: { code: { in: resolvedCodes } },
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const role = await tx.role.create({
        data: {
          code: cleanCode,
          name: body.name.trim(),
          description: body.description || null,
          recordScope: body.recordScope || 'ORG',
          isSystem: false,
          isActive: true,
          isProtected: false,
          rolePermissions: {
            create: dbPerms.map((p) => ({ permissionId: p.id })),
          },
        },
        include: {
          rolePermissions: { include: { permission: true } },
          _count: { select: { userRoles: true } },
        },
      });
      await tx.organization.update({
        where: { id: user.organizationId },
        data: { permissionsVersion: { increment: 1 } },
      });
      return role;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'ROLE_CREATE',
      entityType: 'Role',
      entityId: created.id,
      newValues: { code: created.code, permissionCount: dbPerms.length },
      correlationId,
    });

    return created;
  }

  async updateRolePermissions(
    user: AuthUser,
    roleId: string,
    body: {
      name?: string;
      description?: string;
      recordScope?: string;
      isActive?: boolean;
      permissionCodes?: string[];
    },
    correlationId?: string,
  ) {
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      include: { rolePermissions: { include: { permission: true } } },
    });
    if (!role) throw new NotFoundException('Role not found');

    if (role.code === 'SUPER_ADMIN' && body.isActive === false) {
      throw new BadRequestException('Cannot deactivate the Super Administrator role');
    }

    const prevPerms = role.rolePermissions.map((rp) => rp.permission.code);
    let nextCodes = body.permissionCodes !== undefined ? resolveWithDependencies(body.permissionCodes) : undefined;

    // Protect critical Super Admin governance permissions from accidental removal
    if (role.code === 'SUPER_ADMIN' && nextCodes) {
      const protectedSet = new Set(nextCodes);
      protectedSet.add(Permissions.ADMIN_USERS);
      protectedSet.add(Permissions.ADMIN_ROLES);
      protectedSet.add(Permissions.ADMIN_SETTINGS);
      nextCodes = Array.from(protectedSet);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (nextCodes !== undefined) {
        const dbPerms = await tx.permission.findMany({
          where: { code: { in: nextCodes } },
        });
        await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
        if (dbPerms.length > 0) {
          await tx.rolePermission.createMany({
            data: dbPerms.map((p) => ({ roleId: role.id, permissionId: p.id })),
          });
        }
      }

      const r = await tx.role.update({
        where: { id: role.id },
        data: {
          name: body.name ?? undefined,
          description: body.description !== undefined ? body.description : undefined,
          recordScope: body.recordScope ?? undefined,
          isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
        },
        include: {
          rolePermissions: { include: { permission: true } },
          _count: { select: { userRoles: true } },
        },
      });

      await tx.organization.update({
        where: { id: user.organizationId },
        data: { permissionsVersion: { increment: 1 } },
      });

      return r;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'ROLE_PERMISSIONS_UPDATE',
      entityType: 'Role',
      entityId: role.id,
      previousValues: { permissionCount: prevPerms.length },
      newValues: {
        roleCode: role.code,
        permissionCount: updated.rolePermissions.length,
        recordScope: updated.recordScope,
      },
      correlationId,
    });

    return updated;
  }

  async listAuditLogs(user: AuthUser, entityType?: string) {
    return this.prisma.auditEvent.findMany({
      where: {
        organizationId: user.organizationId,
        entityType: entityType || undefined,
      },
      include: { actor: { select: { id: true, email: true, fullName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 250,
    });
  }

  async getOrganization(user: AuthUser) {
    const [organization, branches, settings] = await Promise.all([
      this.prisma.organization.findUnique({ where: { id: user.organizationId } }),
      this.prisma.branch.findMany({ where: { organizationId: user.organizationId } }),
      this.prisma.organizationSetting.findMany({ where: { organizationId: user.organizationId } }),
    ]);
    return { organization, branches, settings };
  }

  async updateOrganization(user: AuthUser, body: any, correlationId?: string) {
    const updated = await this.prisma.organization.update({
      where: { id: user.organizationId },
      data: {
        name: body.name ?? undefined,
        tagline: body.tagline ?? undefined,
        gstin: body.gstin ?? undefined,
        address: body.address ?? undefined,
        phone: body.phone ?? undefined,
        email: body.email ?? undefined,
        primaryColor: body.primaryColor ?? undefined,
        accentColor: body.accentColor ?? undefined,
        invoiceHeaderNote: body.invoiceHeaderNote ?? undefined,
        invoiceFooterNote: body.invoiceFooterNote ?? undefined,
      },
    });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'ORGANIZATION_SETTINGS_UPDATE',
      entityType: 'Organization',
      entityId: user.organizationId,
      newValues: body,
      correlationId,
    });
    return updated;
  }

  async createBranch(user: AuthUser, body: { code: string; name: string; city?: string; state?: string }) {
    if (!body.code || !body.name) throw new BadRequestException('Branch code and name required');
    return this.prisma.branch.create({
      data: {
        organizationId: user.organizationId,
        code: body.code.trim().toUpperCase(),
        name: body.name.trim(),
        city: body.city || null,
        state: body.state || null,
      },
    });
  }

  async listOperationalConfigs(user: AuthUser, configGroup?: string) {
    const cacheKey = `opconfig:${user.organizationId}:${configGroup || 'ALL'}`;
    const cached = this.cache.get<any[]>(cacheKey);
    if (cached) return cached;
    const rows = await this.prisma.operationalConfig.findMany({
      where: {
        organizationId: user.organizationId,
        configGroup: configGroup || undefined,
      },
      orderBy: [{ configGroup: 'asc' }, { displayOrder: 'asc' }, { label: 'asc' }],
    });
    return this.cache.set(cacheKey, rows, 120_000);
  }

  async createOperationalConfig(
    user: AuthUser,
    body: { configGroup: string; code: string; label: string; displayOrder?: number },
  ) {
    if (!body.configGroup || !body.code || !body.label) {
      throw new BadRequestException('configGroup, code, and label are required');
    }
    const created = await this.prisma.operationalConfig.create({
      data: {
        organizationId: user.organizationId,
        configGroup: body.configGroup.trim().toUpperCase(),
        code: body.code.trim().toUpperCase(),
        label: body.label.trim(),
        displayOrder: body.displayOrder ?? 0,
      },
    });
    this.cache.invalidatePrefix(`opconfig:${user.organizationId}:`);
    return created;
  }

  async toggleOperationalConfig(user: AuthUser, id: string, isActive: boolean) {
    const existing = await this.prisma.operationalConfig.findFirst({
      where: { id, organizationId: user.organizationId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Operational config not found');
    const updated = await this.prisma.operationalConfig.update({
      where: { id },
      data: { isActive },
    });
    this.cache.invalidatePrefix(`opconfig:${user.organizationId}:`);
    return updated;
  }

  async listAutomationRules(user: AuthUser) {
    const orgUsers = await this.prisma.user.findMany({
      where: { organizationId: user.organizationId },
      select: { id: true },
    });
    const orgUserIds = orgUsers.map((u) => u.id);
    return this.prisma.automationRule.findMany({
      where: {
        OR: [{ createdById: { in: orgUserIds } }, { createdById: null }],
      },
      include: { executions: { orderBy: { executedAt: 'desc' }, take: 5 } },
      orderBy: { priority: 'asc' },
    });
  }

  async createAutomationRule(user: AuthUser, body: any) {
    return this.prisma.automationRule.create({
      data: {
        name: body.name,
        triggerEvent: body.triggerEvent,
        conditions: body.conditions || {},
        actions: body.actions || [],
        isActive: body.isActive ?? true,
        priority: body.priority ?? 100,
        createdById: user.userId,
      },
    });
  }

  async toggleAutomationRule(user: AuthUser, id: string, isActive: boolean) {
    const orgUsers = await this.prisma.user.findMany({
      where: { organizationId: user.organizationId },
      select: { id: true },
    });
    const orgUserIds = orgUsers.map((u) => u.id);
    const existing = await this.prisma.automationRule.findFirst({
      where: {
        id,
        OR: [{ createdById: { in: orgUserIds } }, { createdById: null }],
      },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Automation rule not found');
    return this.prisma.automationRule.update({
      where: { id },
      data: { isActive },
    });
  }
}

@Controller()
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Public()
  @Get('health')
  async health() {
    return { success: true, data: await this.adminService.getHealth() };
  }

  @RequirePermissions(Permissions.ADMIN_USERS)
  @Get('admin/users')
  async listUsers(@CurrentUser() user: AuthUser) {
    return { success: true, data: await this.adminService.listUsers(user) };
  }

  @RequirePermissions(Permissions.ADMIN_USERS)
  @Post('admin/users')
  async createUser(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    return {
      success: true,
      data: await this.adminService.createUser(user, body, req.correlationId),
    };
  }

  @RequirePermissions(Permissions.ADMIN_USERS)
  @Patch('admin/users/:id')
  async updateUser(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    return {
      success: true,
      data: await this.adminService.updateUser(user, id, body, req.correlationId),
    };
  }

  @RequirePermissions(Permissions.ADMIN_USERS)
  @Post('admin/users/:id/revoke-sessions')
  async revokeSessions(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: any) {
    return {
      success: true,
      data: await this.adminService.revokeUserSessions(user, id, req.correlationId),
    };
  }

  @RequirePermissions(Permissions.ADMIN_ROLES)
  @Get('admin/users/:id/effective-permissions')
  async effectivePermissions(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return {
      success: true,
      data: await this.adminService.getEffectivePermissions(user, id),
    };
  }

  @RequirePermissions(Permissions.ADMIN_ROLES)
  @Get('admin/permissions')
  getPermissionRegistry() {
    return { success: true, data: this.adminService.getPermissionRegistry() };
  }

  @RequirePermissions(Permissions.ADMIN_ROLES)
  @Get('admin/roles')
  async listRoles() {
    return { success: true, data: await this.adminService.listRoles() };
  }

  @RequirePermissions(Permissions.ADMIN_ROLES)
  @Post('admin/roles')
  async createRole(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    return {
      success: true,
      data: await this.adminService.createRole(user, body, req.correlationId),
    };
  }

  @RequirePermissions(Permissions.ADMIN_ROLES)
  @Patch('admin/roles/:id')
  async updateRole(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    return {
      success: true,
      data: await this.adminService.updateRolePermissions(user, id, body, req.correlationId),
    };
  }

  @RequirePermissions(Permissions.ADMIN_AUDIT_READ)
  @Get('admin/audit-logs')
  async listAuditLogs(@CurrentUser() user: AuthUser, @Query('entityType') entityType?: string) {
    return { success: true, data: await this.adminService.listAuditLogs(user, entityType) };
  }

  @RequirePermissions(Permissions.DASHBOARD_READ)
  @Get('admin/organization')
  async getOrganization(@CurrentUser() user: AuthUser) {
    return { success: true, data: await this.adminService.getOrganization(user) };
  }

  @RequirePermissions(Permissions.ADMIN_SETTINGS)
  @Patch('admin/organization')
  async updateOrganization(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    return {
      success: true,
      data: await this.adminService.updateOrganization(user, body, req.correlationId),
    };
  }

  @RequirePermissions(Permissions.ADMIN_SETTINGS)
  @Post('admin/branches')
  async createBranch(@CurrentUser() user: AuthUser, @Body() body: any) {
    return { success: true, data: await this.adminService.createBranch(user, body) };
  }

  @RequirePermissions(Permissions.DASHBOARD_READ)
  @Get('admin/operational-configs')
  async listOpConfigs(@CurrentUser() user: AuthUser, @Query('group') group?: string) {
    return { success: true, data: await this.adminService.listOperationalConfigs(user, group) };
  }

  @RequirePermissions(Permissions.ADMIN_SETTINGS)
  @Post('admin/operational-configs')
  async createOpConfig(@CurrentUser() user: AuthUser, @Body() body: any) {
    return { success: true, data: await this.adminService.createOperationalConfig(user, body) };
  }

  @RequirePermissions(Permissions.ADMIN_SETTINGS)
  @Patch('admin/operational-configs/:id')
  async toggleOpConfig(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { isActive: boolean }) {
    return {
      success: true,
      data: await this.adminService.toggleOperationalConfig(user, id, Boolean(body.isActive)),
    };
  }

  @RequirePermissions(Permissions.ADMIN_AUTOMATION)
  @Get('admin/automation-rules')
  async listRules(@CurrentUser() user: AuthUser) {
    return { success: true, data: await this.adminService.listAutomationRules(user) };
  }

  @RequirePermissions(Permissions.ADMIN_AUTOMATION)
  @Post('admin/automation-rules')
  async createRule(@CurrentUser() user: AuthUser, @Body() body: any) {
    return { success: true, data: await this.adminService.createAutomationRule(user, body) };
  }

  @RequirePermissions(Permissions.ADMIN_AUTOMATION)
  @Patch('admin/automation-rules/:id')
  async toggleRule(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { isActive: boolean }) {
    return {
      success: true,
      data: await this.adminService.toggleAutomationRule(user, id, Boolean(body.isActive)),
    };
  }
}

@Module({
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
