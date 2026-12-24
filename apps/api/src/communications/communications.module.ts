import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { Permissions } from '@ivy/permissions';
import { nextSequenceNumber } from '@ivy/database';

@Injectable()
export class CommunicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  getIntegrationStatus() {
    const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
    const whatsappConfigured = Boolean(
      process.env.WHATSAPP_API_URL && process.env.WHATSAPP_API_TOKEN,
    );
    const telephonyConfigured = Boolean(
      process.env.TELEPHONY_PROVIDER_URL && process.env.TELEPHONY_API_KEY,
    );
    return {
      email: { configured: smtpConfigured, mode: smtpConfigured ? 'SMTP_LIVE' : 'NOT_CONFIGURED' },
      whatsapp: {
        configured: whatsappConfigured,
        mode: whatsappConfigured ? 'WHATSAPP_API_LIVE' : 'NOT_CONFIGURED',
      },
      telephony: {
        configured: telephonyConfigured,
        mode: telephonyConfigured ? 'TELEPHONY_LIVE' : 'MANUAL_CALL_LOG_ONLY',
      },
    };
  }

  async listTemplates() {
    return this.prisma.communicationTemplate.findMany({ orderBy: { code: 'asc' } });
  }

  async createTemplate(body: any) {
    if (!body.code || !body.channel || !body.name || !body.bodyTemplate) {
      throw new BadRequestException('code, channel, name, and bodyTemplate are required');
    }
    return this.prisma.communicationTemplate.create({
      data: {
        code: String(body.code).toUpperCase(),
        channel: String(body.channel).toUpperCase(),
        name: body.name,
        subject: body.subject || null,
        bodyTemplate: body.bodyTemplate,
        variables: body.variables || [],
      },
    });
  }

  async listLogs(user: AuthUser, channel?: string) {
    return this.prisma.communicationLog.findMany({
      where: {
        channel: channel || undefined,
        OR: [
          { customer: { organizationId: user.organizationId } },
          { customerId: null },
        ],
      },
      include: {
        customer: { select: { id: true, customerCode: true, fullName: true } },
        template: { select: { code: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async sendMessage(
    user: AuthUser,
    body: {
      customerId?: string;
      leadId?: string;
      channel: 'EMAIL' | 'WHATSAPP' | 'SMS' | 'MANUAL_CALL';
      recipient: string;
      templateCode?: string;
      subject?: string;
      messageBody: string;
    },
    correlationId?: string,
  ) {
    if (body.customerId) {
      const cust = await this.prisma.customer.findUnique({ where: { id: body.customerId } });
      if (cust && !cust.consentMessaging && body.channel !== 'MANUAL_CALL') {
        throw new BadRequestException(
          'Customer has opted out of automated/external messaging. Use internal task or manual phone follow-up.',
        );
      }
    }

    const statusObj = this.getIntegrationStatus();
    let deliveryStatus = 'LOGGED_MANUAL';
    let errorMessage: string | null = null;

    if (body.channel === 'EMAIL' && !statusObj.email.configured) {
      deliveryStatus = 'NOT_CONFIGURED';
      errorMessage = 'SMTP credentials are not configured; message not transmitted externally.';
    } else if (body.channel === 'WHATSAPP' && !statusObj.whatsapp.configured) {
      deliveryStatus = 'NOT_CONFIGURED';
      errorMessage = 'WhatsApp Business API credentials are not configured; message not transmitted.';
    } else if (body.channel === 'SMS' && !process.env.SMS_API_URL) {
      deliveryStatus = 'NOT_CONFIGURED';
      errorMessage = 'SMS gateway is not configured.';
    } else if (['EMAIL', 'WHATSAPP', 'SMS'].includes(body.channel)) {
      deliveryStatus = 'QUEUED';
    }

    const template = body.templateCode
      ? await this.prisma.communicationTemplate.findUnique({ where: { code: body.templateCode } })
      : null;

    const log = await this.prisma.$transaction(async (tx) => {
      const created = await tx.communicationLog.create({
        data: {
          customerId: body.customerId ?? null,
          leadId: body.leadId ?? null,
          channel: body.channel,
          recipient: body.recipient,
          templateId: template?.id ?? null,
          subject: body.subject ?? template?.subject ?? null,
          bodyRendered: body.messageBody,
          status: deliveryStatus,
          errorMessage,
          sentById: user.userId,
        },
      });
      if (deliveryStatus === 'QUEUED') {
        await tx.outboxEvent.create({
          data: {
            eventType: 'SEND_COMMUNICATION',
            aggregateType: 'CommunicationLog',
            aggregateId: created.id,
            idempotencyKey: `SEND_COMM:${created.id}`,
            payload: {
              communicationLogId: created.id,
              organizationId: user.organizationId,
              channel: body.channel,
              recipient: body.recipient,
              subject: created.subject,
              bodyRendered: created.bodyRendered,
            },
          },
        });
      }
      return created;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'COMMUNICATION_DISPATCH_ATTEMPT',
      entityType: 'CommunicationLog',
      entityId: log.id,
      newValues: { channel: body.channel, status: deliveryStatus },
      correlationId,
    });

    return log;
  }

  async listNotifications(user: AuthUser, query?: { filter?: string; category?: string }) {
    const where: any = { userId: user.userId };
    if (query?.filter === 'unread') where.isRead = false;
    if (query?.filter === 'read') where.isRead = true;
    if (query?.category) where.category = query.category;
    return this.prisma.notification.findMany({
      where,
      orderBy: [{ isRead: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    });
  }

  async markNotificationRead(user: AuthUser, id: string) {
    return this.prisma.notification.updateMany({
      where: { id, userId: user.userId },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async markNotificationUnread(user: AuthUser, id: string) {
    return this.prisma.notification.updateMany({
      where: { id, userId: user.userId },
      data: { isRead: false, readAt: null },
    });
  }

  async markAllNotificationsRead(user: AuthUser) {
    return this.prisma.notification.updateMany({
      where: { userId: user.userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async deleteNotification(user: AuthUser, id: string) {
    return this.prisma.notification.deleteMany({
      where: { id, userId: user.userId },
    });
  }

  async listTasks(user: AuthUser, query: { status?: string; scope?: string }) {
    const isManager = user.roles.some((r) =>
      ['SUPER_ADMIN', 'COMPANY_OWNER', 'BRANCH_MANAGER', 'SALES_MANAGER'].includes(r),
    );
    const where: any = {
      assignedTo: { organizationId: user.organizationId },
    };
    if (query.status) where.status = query.status;
    if (!isManager || query.scope === 'mine') {
      where.assignedToId = user.userId;
    }

    return this.prisma.workTask.findMany({
      where,
      include: {
        assignedTo: { select: { id: true, fullName: true } },
        customer: { select: { id: true, customerCode: true, fullName: true } },
        lead: { select: { id: true, leadNumber: true, prospectName: true } },
        policy: { select: { id: true, policyNumber: true } },
        renewalCase: { select: { id: true, renewalNumber: true } },
        claim: { select: { id: true, claimNumber: true } },
      },
      orderBy: [{ status: 'asc' }, { dueAt: 'asc' }, { createdAt: 'desc' }],
      take: 200,
    });
  }

  async createTask(user: AuthUser, body: any) {
    const taskNumber = await nextSequenceNumber(this.prisma, user.organizationId, 'IVY-TSK');
    return this.prisma.workTask.create({
      data: {
        taskNumber,
        branchId: user.branchId ?? null,
        assignedToId: body.assignedToId ?? user.userId,
        title: body.title,
        description: body.description ?? null,
        taskType: body.taskType || 'GENERAL',
        priority: body.priority || 'MEDIUM',
        dueAt: body.dueAt ? new Date(body.dueAt) : null,
        leadId: body.leadId ?? null,
        customerId: body.customerId ?? null,
        policyId: body.policyId ?? null,
      },
    });
  }

  async updateTask(user: AuthUser, id: string, body: any) {
    const task = await this.prisma.workTask.findFirst({
      where: {
        id,
        assignedTo: { organizationId: user.organizationId },
      },
    });
    if (!task) throw new NotFoundException('Task not found');
    return this.prisma.workTask.update({
      where: { id },
      data: {
        status: body.status ?? undefined,
        assignedToId: body.assignedToId ?? undefined,
        priority: body.priority ?? undefined,
        completedAt: body.status === 'COMPLETED' ? new Date() : undefined,
      },
    });
  }
}

@Controller()
export class CommunicationsController {
  constructor(private readonly commService: CommunicationsService) {}

  @RequirePermissions(Permissions.COMMUNICATION_READ)
  @Get('communications/integrations')
  getIntegrationStatus() {
    return { success: true, data: this.commService.getIntegrationStatus() };
  }

  @RequirePermissions(Permissions.COMMUNICATION_READ)
  @Get('communications/templates')
  async listTemplates() {
    return { success: true, data: await this.commService.listTemplates() };
  }

  @RequirePermissions(Permissions.ADMIN_SETTINGS)
  @Post('communications/templates')
  async createTemplate(@Body() body: any) {
    return { success: true, data: await this.commService.createTemplate(body) };
  }

  @RequirePermissions(Permissions.COMMUNICATION_READ)
  @Get('communications/logs')
  async listLogs(@CurrentUser() user: AuthUser, @Query('channel') channel?: string) {
    return { success: true, data: await this.commService.listLogs(user, channel) };
  }

  @RequirePermissions(Permissions.COMMUNICATION_SEND)
  @Post('communications/send')
  async send(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    return {
      success: true,
      data: await this.commService.sendMessage(user, body, req.correlationId),
    };
  }

  @Get('notifications')
  async notifications(
    @CurrentUser() user: AuthUser,
    @Query('filter') filter?: string,
    @Query('category') category?: string,
  ) {
    return {
      success: true,
      data: await this.commService.listNotifications(user, { filter, category }),
    };
  }

  @Patch('notifications/read-all')
  async markAllRead(@CurrentUser() user: AuthUser) {
    return { success: true, data: await this.commService.markAllNotificationsRead(user) };
  }

  @Patch('notifications/:id/read')
  async markRead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, data: await this.commService.markNotificationRead(user, id) };
  }

  @Patch('notifications/:id/unread')
  async markUnread(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, data: await this.commService.markNotificationUnread(user, id) };
  }

  @Delete('notifications/:id')
  async deleteNotification(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, data: await this.commService.deleteNotification(user, id) };
  }

  @RequirePermissions(Permissions.WORK_QUEUE_READ)
  @Get('tasks')
  async listTasks(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('scope') scope?: string,
  ) {
    return { success: true, data: await this.commService.listTasks(user, { status, scope }) };
  }

  @RequirePermissions(Permissions.WORK_QUEUE_READ)
  @Post('tasks')
  async createTask(@CurrentUser() user: AuthUser, @Body() body: any) {
    return { success: true, data: await this.commService.createTask(user, body) };
  }

  @RequirePermissions(Permissions.WORK_QUEUE_READ)
  @Patch('tasks/:id')
  async updateTask(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: any) {
    return { success: true, data: await this.commService.updateTask(user, id, body) };
  }
}

@Module({
  controllers: [CommunicationsController],
  providers: [CommunicationsService],
  exports: [CommunicationsService],
})
export class CommunicationsModule {}
