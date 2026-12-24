import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { sanitizeCustomer } from '../common/http-helpers.js';
import { Permissions } from '@ivy/permissions';
import { getBusinessDateUtc } from '@ivy/utilities';
import { buildPhoneContactOr, extractSearchVariants } from '../common/search-utils.js';
import { nextSequenceNumber } from '@ivy/database';

export interface RenewalListQuery {
  status?: string;
  window?: string;
  categoryId?: string;
  providerId?: string;
  search?: string;
  fromDate?: string;
  toDate?: string;
  asOfDate?: string;
  sortBy?: string;
  page?: number;
  pageSize?: number;
}

@Injectable()
export class RenewalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, query: RenewalListQuery = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));

    const today = getBusinessDateUtc(query.asOfDate, 'Asia/Kolkata');
    const addDays = (d: number) => {
      const dt = new Date(today);
      dt.setUTCDate(dt.getUTCDate() + d);
      return dt;
    };

    const andConditions: any[] = [{ policy: { organizationId: user.organizationId } }];

    const activeRenewalFilter = {
      status: { notIn: ['CONVERTED', 'CANCELLED', 'LOST', 'NON_RENEWABLE'] },
      pendingVerificationType: null,
      policy: {
        isEligibleForRenewal: true,
        renewalOutcome: { notIn: ['RENEWED', 'REPLACED', 'LOST', 'DECLINED', 'NON_RENEWABLE', 'PENDING_VERIFICATION'] },
      },
    };

    if (query.status === 'EXPIRING') {
      andConditions.push({ expiryDate: { gte: today } });
      andConditions.push(activeRenewalFilter);
    } else if (query.status) {
      andConditions.push({ status: query.status });
    }
    if (query.categoryId) {
      andConditions.push({ policy: { categoryId: query.categoryId } });
    }
    if (query.providerId) {
      andConditions.push({ policy: { providerId: query.providerId } });
    }

    const q = (query.search || '').trim();
    if (q) {
      const { alnum } = extractSearchVariants(q);
      const contactOr = buildPhoneContactOr(q);
      andConditions.push({
        OR: [
          { renewalNumber: { contains: q, mode: 'insensitive' } },
          { policy: { policyNumber: { contains: q, mode: 'insensitive' } } },
          { customer: { fullName: { contains: q, mode: 'insensitive' } } },
          { customer: { customerCode: { contains: q, mode: 'insensitive' } } },
          { customer: { contacts: { some: { OR: contactOr } } } },
          { policy: { asset: { registrationNumber: { contains: q, mode: 'insensitive' } } } },
          ...(alnum.length >= 4
            ? [{ policy: { asset: { registrationNumber: { contains: alnum, mode: 'insensitive' as const } } } }]
            : []),
        ],
      });
    }

    const win = (query.window || '').toUpperCase();
    if (win === 'PENDING_VERIFICATION') {
      andConditions.push({
        status: { notIn: ['CONVERTED', 'CANCELLED'] },
        OR: [
          { pendingVerificationType: { not: null } },
          { policy: { renewalOutcome: 'PENDING_VERIFICATION' } },
        ],
      });
    } else if (win === 'OVERDUE') {
      andConditions.push({ expiryDate: { lt: today } });
      if (!query.status) {
        andConditions.push(activeRenewalFilter);
      }
    } else if (win === 'DUE_7') {
      andConditions.push({ expiryDate: { gte: today, lte: addDays(7) } });
      if (!query.status) andConditions.push(activeRenewalFilter);
    } else if (win === 'DUE_15') {
      andConditions.push({ expiryDate: { gte: today, lte: addDays(15) } });
      if (!query.status) andConditions.push(activeRenewalFilter);
    } else if (win === 'DUE_30') {
      andConditions.push({ expiryDate: { gte: today, lte: addDays(30) } });
      if (!query.status) andConditions.push(activeRenewalFilter);
    } else if (win === 'DUE_60') {
      andConditions.push({ expiryDate: { gte: today, lte: addDays(60) } });
      if (!query.status) andConditions.push(activeRenewalFilter);
    } else if (win === 'DUE_90') {
      andConditions.push({ expiryDate: { gte: today, lte: addDays(90) } });
      if (!query.status) andConditions.push(activeRenewalFilter);
    } else if (win === 'UPCOMING') {
      andConditions.push({ expiryDate: { gte: today } });
      if (!query.status) andConditions.push(activeRenewalFilter);
    } else if (win === 'LOST') {
      andConditions.push({
        OR: [{ status: 'LOST' }, { policy: { renewalOutcome: 'LOST' } }],
      });
    } else if (win === 'HISTORICAL') {
      andConditions.push({
        OR: [
          { status: { in: ['CONVERTED', 'CANCELLED', 'LOST', 'NON_RENEWABLE'] } },
          { policy: { renewalOutcome: { in: ['RENEWED', 'REPLACED', 'LOST', 'DECLINED', 'NON_RENEWABLE'] } } },
        ],
      });
    } else if (win === 'CUSTOM') {
      if (query.fromDate) {
        andConditions.push({ expiryDate: { gte: new Date(`${query.fromDate}T00:00:00.000Z`) } });
      }
      if (query.toDate) {
        andConditions.push({ expiryDate: { lte: new Date(`${query.toDate}T23:59:59.999Z`) } });
      }
    }

    const where = { AND: andConditions };

    const orderBy: any =
      query.sortBy === 'expiryDesc'
        ? { expiryDate: 'desc' }
        : query.sortBy === 'premiumDesc'
          ? { policy: { totalPolicyAmount: 'desc' } }
          : { expiryDate: 'asc' };

    const orgScope = { policy: { organizationId: user.organizationId } };
    const openStatuses = { notIn: ['CONVERTED', 'CANCELLED', 'LOST', 'NON_RENEWABLE'] };
    const liveQueueFilter = {
      ...orgScope,
      status: openStatuses,
      pendingVerificationType: null,
      policy: {
        organizationId: user.organizationId,
        isEligibleForRenewal: true,
        renewalOutcome: { notIn: ['RENEWED', 'REPLACED', 'LOST', 'DECLINED', 'NON_RENEWABLE', 'PENDING_VERIFICATION'] },
      },
    };

    const [
      items,
      total,
      totalAll,
      overdueCount,
      pendingVerificationCount,
      due7Count,
      due15Count,
      due30Count,
      due60Count,
      due90Count,
      upcomingCount,
      convertedCount,
      upcomingAgg,
      categories,
      providers,
    ] = await Promise.all([
      this.prisma.renewalCase.findMany({
        where,
        include: {
          customer: {
            select: {
              id: true,
              customerCode: true,
              fullName: true,
              consentMessaging: true,
              contacts: { where: { isPrimary: true }, select: { phone: true, email: true }, take: 1 },
            },
          },
          policy: {
            include: {
              provider: { select: { id: true, name: true } },
              category: { select: { id: true, code: true, name: true } },
              asset: true,
            },
          },
          milestones: { orderBy: { daysBeforeExpiry: 'desc' } },
        },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.renewalCase.count({ where }),
      this.prisma.renewalCase.count({ where: orgScope }),
      this.prisma.renewalCase.count({ where: { ...liveQueueFilter, expiryDate: { lt: today } } }),
      this.prisma.renewalCase.count({
        where: {
          ...orgScope,
          status: { notIn: ['CONVERTED', 'CANCELLED'] },
          OR: [
            { pendingVerificationType: { not: null } },
            { policy: { renewalOutcome: 'PENDING_VERIFICATION' } },
          ],
        },
      }),
      this.prisma.renewalCase.count({ where: { ...liveQueueFilter, expiryDate: { gte: today, lte: addDays(7) } } }),
      this.prisma.renewalCase.count({ where: { ...liveQueueFilter, expiryDate: { gte: today, lte: addDays(15) } } }),
      this.prisma.renewalCase.count({ where: { ...liveQueueFilter, expiryDate: { gte: today, lte: addDays(30) } } }),
      this.prisma.renewalCase.count({ where: { ...liveQueueFilter, expiryDate: { gte: today, lte: addDays(60) } } }),
      this.prisma.renewalCase.count({ where: { ...liveQueueFilter, expiryDate: { gte: today, lte: addDays(90) } } }),
      this.prisma.renewalCase.count({ where: { ...liveQueueFilter, expiryDate: { gte: today } } }),
      this.prisma.renewalCase.count({ where: { ...orgScope, status: 'CONVERTED' } }),
      this.prisma.policy.aggregate({
        where: {
          organizationId: user.organizationId,
          renewalCase: { expiryDate: { gte: today, lte: addDays(30) }, status: openStatuses },
        },
        _sum: { totalPolicyAmount: true },
      }),
      this.prisma.insuranceCategory.findMany({
        select: { id: true, code: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.insuranceProvider.findMany({
        where: { organizationId: user.organizationId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return {
      items,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        summary: {
          totalAll,
          overdueCount,
          pendingVerificationCount,
          due7Count,
          due15Count,
          due30Count,
          due60Count,
          due90Count,
          upcomingCount,
          convertedCount,
          due30PremiumTotal: Number(upcomingAgg._sum.totalPolicyAmount || 0),
        },
        facets: {
          categories,
          providers,
        },
      },
    };
  }

  async getById(user: AuthUser, id: string) {
    const rc = await this.prisma.renewalCase.findFirst({
      where: { id, policy: { organizationId: user.organizationId } },
      include: {
        customer: { include: { contacts: true } },
        policy: { include: { provider: true, asset: true } },
        milestones: { orderBy: { daysBeforeExpiry: 'desc' } },
        tasks: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!rc) throw new NotFoundException('Renewal case not found');
    return { ...rc, customer: sanitizeCustomer(rc.customer) };
  }

  /**
   * Executes due renewal milestones up to `asOfDate` (controlled test clock allowed in non-prod).
   * Guarantees idempotency via WorkTask.idempotencyKey and Milestone status transitions.
   */
  async processDueMilestones(
    user: AuthUser,
    asOfDateStr?: string,
    correlationId?: string,
  ) {
    if (asOfDateStr && process.env.NODE_ENV === 'production') {
      throw new BadRequestException('Controlled test clock is disabled in production');
    }
    const asOfDate = asOfDateStr ? new Date(asOfDateStr) : new Date();
    const dueDateOnly = new Date(
      Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth(), asOfDate.getUTCDate()),
    );

    const dueMilestones = await this.prisma.renewalScheduleMilestone.findMany({
      where: {
        status: 'PENDING',
        scheduledFor: { lte: dueDateOnly },
        renewalCase: {
          status: { in: ['SCHEDULED', 'IN_PROGRESS', 'QUOTED'] },
          policy: { organizationId: user.organizationId },
        },
      },
      include: {
        renewalCase: {
          include: {
            policy: { include: { provider: true } },
            customer: true,
          },
        },
      },
      orderBy: { scheduledFor: 'asc' },
      take: 100,
    });

    const processed: Array<{ milestoneId: string; renewalNumber: string; daysBeforeExpiry: number; taskId: string }> = [];

    for (const m of dueMilestones) {
      const taskKey = `TASK:${m.idempotencyKey}`;
      const executed = await this.prisma.$transaction(async (tx) => {
        // Atomic guard: claim milestone only if still PENDING
        const claimed = await tx.renewalScheduleMilestone.updateMany({
          where: { id: m.id, status: 'PENDING' },
          data: { status: 'EXECUTED', executedAt: new Date() },
        });
        if (claimed.count === 0) return null;

        let task = await tx.workTask.findUnique({ where: { idempotencyKey: taskKey } });
        if (!task) {
          const taskNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-TSK');
          const assigneeId = m.renewalCase.assignedToId ?? user.userId;
          const consentNote = m.renewalCase.customer.consentMessaging
            ? 'Customer messaging consent active.'
            : 'NO messaging consent — internal employee call only.';

          task = await tx.workTask.create({
            data: {
              taskNumber,
              assignedToId: assigneeId,
              title: `Renewal D-${m.daysBeforeExpiry}: ${m.renewalCase.policy.policyNumber}`,
              description: `${m.renewalCase.customer.fullName} (${m.renewalCase.policy.provider.name}) expires ${m.renewalCase.expiryDate.toISOString().slice(0, 10)}. ${consentNote}`,
              taskType: m.daysBeforeExpiry === 45 ? 'RENEWAL_45_DAY' : 'RENEWAL_FOLLOWUP',
              priority: m.daysBeforeExpiry <= 7 ? 'URGENT' : m.daysBeforeExpiry <= 15 ? 'HIGH' : 'MEDIUM',
              dueAt: dueDateOnly,
              customerId: m.renewalCase.customerId,
              policyId: m.renewalCase.policyId,
              renewalCaseId: m.renewalCase.id,
              idempotencyKey: taskKey,
            },
          });

          await tx.notification.create({
            data: {
              userId: assigneeId,
              title: `Renewal Milestone D-${m.daysBeforeExpiry} Due`,
              body: `Policy ${m.renewalCase.policy.policyNumber} (${m.renewalCase.customer.fullName}) requires renewal action.`,
              category: 'RENEWAL',
              linkUrl: `/renewals`,
            },
          });
        }

        await tx.renewalScheduleMilestone.update({
          where: { id: m.id },
          data: { workTaskId: task.id },
        });

        await tx.renewalCase.update({
          where: { id: m.renewalCase.id },
          data: {
            status: m.renewalCase.status === 'SCHEDULED' ? 'IN_PROGRESS' : m.renewalCase.status,
          },
        });

        if (m.daysBeforeExpiry === 0) {
          await tx.policy.update({
            where: { id: m.renewalCase.policyId },
            data: { status: 'EXPIRING' },
          });
        }

        return task;
      });

      if (executed) {
        processed.push({
          milestoneId: m.id,
          renewalNumber: m.renewalCase.renewalNumber,
          daysBeforeExpiry: m.daysBeforeExpiry,
          taskId: executed.id,
        });
      }
    }

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'RENEWALS_PROCESS_DUE',
      entityType: 'RenewalScheduleMilestone',
      newValues: { asOfDate: dueDateOnly.toISOString(), processedCount: processed.length },
      correlationId,
    });

    return { asOfDate: dueDateOnly.toISOString(), processedCount: processed.length, processed };
  }

  async completeRenewal(
    user: AuthUser,
    id: string,
    body: { renewedPolicyId: string },
    correlationId?: string,
  ) {
    const rc = await this.prisma.renewalCase.findFirst({
      where: { id, policy: { organizationId: user.organizationId } },
      include: { policy: true },
    });
    if (!rc) throw new NotFoundException('Renewal case not found');
    if (!body.renewedPolicyId) {
      throw new BadRequestException('renewedPolicyId is required');
    }
    const successor = await this.prisma.policy.findFirst({
      where: { id: body.renewedPolicyId, organizationId: user.organizationId },
    });
    if (!successor) throw new NotFoundException('Successor policy not found');
    if (successor.id === rc.policyId) {
      throw new BadRequestException('Policy cannot be its own successor');
    }

    const isReplaced =
      successor.providerId !== rc.policy.providerId ||
      successor.categoryId !== rc.policy.categoryId;
    const outcome = isReplaced ? 'REPLACED' : 'RENEWED';

    const updated = await this.prisma.$transaction(async (tx) => {
      const closed = await tx.renewalCase.update({
        where: { id: rc.id },
        data: {
          status: 'CONVERTED',
          renewedPolicyId: body.renewedPolicyId,
          pendingVerificationType: null,
          closedAt: new Date(),
        },
      });
      await tx.renewalScheduleMilestone.updateMany({
        where: { renewalCaseId: rc.id, status: 'PENDING' },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await tx.workTask.updateMany({
        where: { renewalCaseId: rc.id, status: { in: ['OPEN', 'IN_PROGRESS', 'ESCALATED'] } },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      await tx.policy.update({
        where: { id: rc.policyId },
        data: {
          status: outcome,
          renewalOutcome: outcome,
          successorLinkConfidence: 'CONFIRMED',
          successorLinkBasis: 'Staff verified renewal completion',
        },
      });
      await tx.policy.update({
        where: { id: successor.id },
        data: {
          previousPolicyId: rc.policyId,
          termType: successor.termType === 'NEW' ? 'RENEWAL' : successor.termType,
        },
      });
      return closed;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'RENEWAL_COMPLETE',
      entityType: 'RenewalCase',
      entityId: rc.id,
      newValues: { renewedPolicyId: body.renewedPolicyId, outcome },
      correlationId,
    });

    return updated;
  }
}

@Controller('renewals')
export class RenewalsController {
  constructor(private readonly renewalsService: RenewalsService) {}

  @RequirePermissions(Permissions.RENEWALS_READ)
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('window') window?: string,
    @Query('categoryId') categoryId?: string,
    @Query('providerId') providerId?: string,
    @Query('search') search?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('asOfDate') asOfDate?: string,
    @Query('sortBy') sortBy?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const result = await this.renewalsService.list(user, {
      status,
      window,
      categoryId,
      providerId,
      search,
      fromDate,
      toDate,
      asOfDate,
      sortBy,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
    return { success: true, data: result.items, meta: result.meta };
  }

  @RequirePermissions(Permissions.RENEWALS_READ)
  @Get(':id')
  async getById(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const data = await this.renewalsService.getById(user, id);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.RENEWALS_MANAGE)
  @Post('process-due')
  async processDue(
    @CurrentUser() user: AuthUser,
    @Body() body: { asOfDate?: string },
    @Req() req: any,
  ) {
    const data = await this.renewalsService.processDueMilestones(
      user,
      body?.asOfDate,
      req.correlationId,
    );
    return { success: true, data };
  }

  @RequirePermissions(Permissions.RENEWALS_MANAGE)
  @Post(':id/complete')
  async complete(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { renewedPolicyId: string },
    @Req() req: any,
  ) {
    const data = await this.renewalsService.completeRenewal(user, id, body, req.correlationId);
    return { success: true, data };
  }
}

@Module({
  controllers: [RenewalsController],
  providers: [RenewalsService],
  exports: [RenewalsService],
})
export class RenewalsModule {}
