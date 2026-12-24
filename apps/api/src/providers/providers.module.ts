import {
  BadRequestException,
  Body,
  Controller,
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
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { EncryptionService } from '../common/encryption.service.js';
import { AuthService, AuthModule } from '../auth/auth.module.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { Permissions } from '@ivy/permissions';
import { nextSequenceNumber } from '@ivy/database';

@Injectable()
export class ProvidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    private readonly authService: AuthService,
  ) {}

  async listProviders(user: AuthUser) {
    return this.prisma.insuranceProvider.findMany({
      where: { organizationId: user.organizationId },
      include: {
        credentials: {
          select: {
            id: true,
            label: true,
            usernameMasked: true,
            keyVersion: true,
            status: true,
            lastRotatedAt: true,
            revokedAt: true,
          },
        },
        _count: { select: { submissions: true, quotations: true, policies: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  async createProvider(user: AuthUser, body: any, correlationId?: string) {
    if (!body.providerCode || !body.name) {
      throw new BadRequestException('providerCode and name are required');
    }
    const provider = await this.prisma.insuranceProvider.create({
      data: {
        organizationId: user.organizationId,
        providerCode: String(body.providerCode).trim().toUpperCase(),
        name: String(body.name).trim(),
        integrationMode: body.integrationMode || 'MANUAL',
        portalUrl: body.portalUrl || null,
        contactName: body.contactName || null,
        contactEmail: body.contactEmail || null,
        contactPhone: body.contactPhone || null,
        supportedCategories: body.supportedCategories || ['CAR'],
        submissionInstructions: body.submissionInstructions || null,
        healthStatus: body.integrationMode === 'OFFICIAL_API' ? 'API_PENDING_CONFIG' : 'MANUAL_READY',
      },
    });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'PROVIDER_CREATE',
      entityType: 'InsuranceProvider',
      entityId: provider.id,
      newValues: { providerCode: provider.providerCode, integrationMode: provider.integrationMode },
      correlationId,
    });
    return provider;
  }

  async updateProvider(user: AuthUser, id: string, body: any, correlationId?: string) {
    const existing = await this.prisma.insuranceProvider.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!existing) throw new NotFoundException('Provider not found');

    const updated = await this.prisma.insuranceProvider.update({
      where: { id },
      data: {
        name: body.name ?? undefined,
        integrationMode: body.integrationMode ?? undefined,
        portalUrl: body.portalUrl ?? undefined,
        contactName: body.contactName ?? undefined,
        contactEmail: body.contactEmail ?? undefined,
        contactPhone: body.contactPhone ?? undefined,
        supportedCategories: body.supportedCategories ?? undefined,
        submissionInstructions: body.submissionInstructions ?? undefined,
        isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
      },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'PROVIDER_UPDATE',
      entityType: 'InsuranceProvider',
      entityId: id,
      correlationId,
    });
    return updated;
  }

  async storeCredential(
    user: AuthUser,
    providerId: string,
    body: {
      label: string;
      username: string;
      passwordOrKey: string;
      portalUrl?: string;
      codeOwner?: string;
      agencyCode?: string;
      secondarySecret?: string;
      notes?: string;
    },
    correlationId?: string,
  ) {
    if (!body.label || !body.username || !body.passwordOrKey) {
      throw new BadRequestException('label, username, and passwordOrKey are required');
    }
    const provider = await this.prisma.insuranceProvider.findFirst({
      where: { id: providerId, organizationId: user.organizationId },
    });
    if (!provider) throw new NotFoundException('Provider not found');

    const maskedUser =
      body.username.length > 4
        ? `${body.username.slice(0, 2)}***${body.username.slice(-2)}`
        : '****';
    const encryptedPayload = this.encryption.encrypt(
      JSON.stringify({
        username: body.username,
        secret: body.passwordOrKey,
        portalUrl: body.portalUrl || null,
        codeOwner: body.codeOwner || null,
        agencyCode: body.agencyCode || null,
        secondarySecret: body.secondarySecret || null,
        notes: body.notes || null,
      }),
    );

    const cred = await this.prisma.providerCredential.create({
      data: {
        providerId,
        label: body.label.trim(),
        usernameMasked: maskedUser,
        secretEncrypted: encryptedPayload as any,
        keyVersion: encryptedPayload.keyVersion,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        label: true,
        usernameMasked: true,
        keyVersion: true,
        status: true,
        lastRotatedAt: true,
      },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'PROVIDER_CREDENTIAL_STORE',
      entityType: 'ProviderCredential',
      entityId: cred.id,
      newValues: { providerId, label: cred.label, keyVersion: cred.keyVersion },
      correlationId,
    });

    return cred;
  }

  async revealCredential(
    user: AuthUser,
    credId: string,
    password: string,
    correlationId?: string,
    ipAddress?: string,
  ) {
    await this.authService.verifyPasswordReauth(user.userId, password);
    const cred = await this.prisma.providerCredential.findFirst({
      where: { id: credId, provider: { organizationId: user.organizationId } },
    });
    if (!cred) throw new NotFoundException('Credential not found');
    if (cred.status !== 'ACTIVE') throw new BadRequestException('Credential is revoked');

    const decrypted = JSON.parse(this.encryption.decrypt(cred.secretEncrypted));

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'PROVIDER_CREDENTIAL_REVEAL',
      entityType: 'ProviderCredential',
      entityId: cred.id,
      newValues: { providerId: cred.providerId, label: cred.label },
      correlationId,
      ipAddress,
    });

    return {
      id: cred.id,
      label: cred.label,
      username: decrypted.username,
      secret: decrypted.secret,
      portalUrl: decrypted.portalUrl || null,
      codeOwner: decrypted.codeOwner || null,
      agencyCode: decrypted.agencyCode || null,
      secondarySecret: decrypted.secondarySecret || null,
      notes: decrypted.notes || null,
    };
  }

  async listSubmissions(user: AuthUser, insuranceRequestId?: string) {
    return this.prisma.providerSubmission.findMany({
      where: {
        provider: { organizationId: user.organizationId },
        insuranceRequestId: insuranceRequestId || undefined,
      },
      include: {
        provider: true,
        insuranceRequest: {
          include: {
            customer: { select: { id: true, customerCode: true, fullName: true } },
            category: true,
          },
        },
        _count: { select: { quotations: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createSubmission(user: AuthUser, body: any, correlationId?: string) {
    const provider = await this.prisma.insuranceProvider.findFirst({
      where: { id: body.providerId, organizationId: user.organizationId },
    });
    if (!provider) throw new NotFoundException('Provider not found');

    const submission = await this.prisma.$transaction(async (tx) => {
      const submissionNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-SUB');
      return tx.providerSubmission.create({
        data: {
          submissionNumber,
          insuranceRequestId: body.insuranceRequestId,
          providerId: body.providerId,
          assignedToId: body.assignedToId ?? user.userId,
          mode: body.mode || provider.integrationMode,
          status: body.status || 'SUBMITTED',
          providerReference: body.providerReference || null,
          submittedAt: body.status === 'DRAFT' ? null : new Date(),
          checklistState: body.checklistState ?? undefined,
          remarks: body.remarks || null,
        },
        include: { provider: true },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'SUBMISSION_CREATE',
      entityType: 'ProviderSubmission',
      entityId: submission.id,
      newValues: { submissionNumber: submission.submissionNumber, providerId: provider.id },
      correlationId,
    });
    return submission;
  }

  async updateSubmission(user: AuthUser, id: string, body: any, correlationId?: string) {
    const existing = await this.prisma.providerSubmission.findFirst({
      where: { id, provider: { organizationId: user.organizationId } },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Submission not found');
    const updated = await this.prisma.providerSubmission.update({
      where: { id },
      data: {
        status: body.status ?? undefined,
        providerReference: body.providerReference ?? undefined,
        checklistState: body.checklistState ?? undefined,
        remarks: body.remarks ?? undefined,
        submittedAt: body.status === 'SUBMITTED' ? new Date() : undefined,
        lastSyncedAt: new Date(),
      },
    });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'SUBMISSION_UPDATE',
      entityType: 'ProviderSubmission',
      entityId: id,
      newValues: { status: updated.status },
      correlationId,
    });
    return updated;
  }
}

@Controller()
export class ProvidersController {
  constructor(private readonly providersService: ProvidersService) {}

  @RequirePermissions(Permissions.PROVIDERS_READ)
  @Get('providers')
  async list(@CurrentUser() user: AuthUser) {
    const data = await this.providersService.listProviders(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.PROVIDERS_MANAGE)
  @Post('providers')
  async create(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    const data = await this.providersService.createProvider(user, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.PROVIDERS_MANAGE)
  @Patch('providers/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.providersService.updateProvider(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.PROVIDERS_MANAGE)
  @Post('providers/:id/credentials')
  async storeCredential(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      label: string;
      username: string;
      passwordOrKey: string;
      portalUrl?: string;
      codeOwner?: string;
      agencyCode?: string;
      secondarySecret?: string;
      notes?: string;
    },
    @Req() req: any,
  ) {
    const data = await this.providersService.storeCredential(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.PROVIDERS_CREDENTIALS_REVEAL)
  @Post('providers/credentials/:credId/reveal')
  async revealCredential(
    @CurrentUser() user: AuthUser,
    @Param('credId') credId: string,
    @Body() body: { password: string },
    @Req() req: any,
  ) {
    const data = await this.providersService.revealCredential(
      user,
      credId,
      body?.password || '',
      req.correlationId,
      req.ip,
    );
    return { success: true, data };
  }

  @RequirePermissions(Permissions.SUBMISSIONS_MANAGE)
  @Get('submissions')
  async listSubmissions(@CurrentUser() user: AuthUser, @Query('requestId') requestId?: string) {
    const data = await this.providersService.listSubmissions(user, requestId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.SUBMISSIONS_MANAGE)
  @Post('submissions')
  async createSubmission(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    const data = await this.providersService.createSubmission(user, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.SUBMISSIONS_MANAGE)
  @Patch('submissions/:id')
  async updateSubmission(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.providersService.updateSubmission(user, id, body, req.correlationId);
    return { success: true, data };
  }
}

@Module({
  imports: [AuthModule],
  controllers: [ProvidersController],
  providers: [ProvidersService],
  exports: [ProvidersService],
})
export class ProvidersModule {}
