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
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { parseWithZod, sanitizeCustomer } from '../common/http-helpers.js';
import { Permissions } from '@ivy/permissions';
import { buildPhoneContactOr, extractSearchVariants } from '../common/search-utils.js';
import { createPolicySchema } from '@ivy/validation';
import { buildRenewalMilestoneDates, evaluateTermStatus, getBusinessDateUtc } from '@ivy/utilities';
import { nextSequenceNumber, nextShortRef } from '@ivy/database';

@Injectable()
export class PoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthUser,
    query: {
      tab?: string;
      expiryFrom?: string;
      expiryTo?: string;
      providerId?: string;
      categoryId?: string;
      status?: string;
      reconciliation?: string;
      search?: string;
      sortBy?: string;
      asOfDate?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));

    const todayDate = getBusinessDateUtc(query.asOfDate, 'Asia/Kolkata');

    const baseAnd: any[] = [{ organizationId: user.organizationId }];
    if (user.roles.includes('CUSTOMER')) {
      baseAnd.push({ customer: { contacts: { some: { email: user.email } } } });
    }
    if (query.providerId) baseAnd.push({ providerId: query.providerId });
    if (query.categoryId) baseAnd.push({ categoryId: query.categoryId });
    if (query.status) baseAnd.push({ status: query.status });
    if (query.reconciliation) baseAnd.push({ paymentReconciliationStatus: query.reconciliation });

    if (query.expiryFrom) {
      const fromDt = new Date(`${query.expiryFrom}T00:00:00.000Z`);
      if (!Number.isNaN(fromDt.getTime())) {
        baseAnd.push({ expiryDate: { gte: fromDt } });
      }
    }
    if (query.expiryTo) {
      const toDt = new Date(`${query.expiryTo}T23:59:59.999Z`);
      if (!Number.isNaN(toDt.getTime())) {
        baseAnd.push({ expiryDate: { lte: toDt } });
      }
    }

    if (query.search?.trim()) {
      const { text: s, alnum } = extractSearchVariants(query.search);
      const contactOr = buildPhoneContactOr(query.search);
      baseAnd.push({
        OR: [
          { policyNumber: { contains: s, mode: 'insensitive' } },
          { policyRefCode: { contains: s, mode: 'insensitive' } },
          { customer: { fullName: { contains: s, mode: 'insensitive' } } },
          { customer: { customerCode: { contains: s, mode: 'insensitive' } } },
          { customer: { contacts: { some: { OR: contactOr } } } },
          { asset: { registrationNumber: { contains: s, mode: 'insensitive' } } },
          ...(alnum.length >= 4
            ? [{ asset: { registrationNumber: { contains: alnum, mode: 'insensitive' as const } } }]
            : []),
        ],
      });
    }

    const baseWhere = { AND: baseAnd };
    const expiringWhere = {
      AND: [
        ...baseAnd,
        {
          expiryDate: { gte: todayDate },
          status: { notIn: ['RENEWED', 'REPLACED', 'CANCELLED', 'VOID'] },
          renewalOutcome: { notIn: ['RENEWED', 'REPLACED', 'LOST', 'DECLINED', 'NON_RENEWABLE'] },
          isEligibleForRenewal: true,
        },
      ],
    };
    const expiredWhere = {
      AND: [
        ...baseAnd,
        {
          expiryDate: { lt: todayDate },
          status: { notIn: ['RENEWED', 'REPLACED', 'CANCELLED', 'VOID'] },
          renewalOutcome: {
            notIn: ['RENEWED', 'REPLACED', 'PENDING_VERIFICATION', 'LOST', 'DECLINED', 'NON_RENEWABLE', 'EXTENDED'],
          },
          successorLinkConfidence: { not: 'POSSIBLE' },
          isEligibleForRenewal: true,
        },
      ],
    };
    const activeWhere = {
      AND: [
        ...baseAnd,
        {
          startDate: { lte: todayDate },
          expiryDate: { gte: todayDate },
          status: { notIn: ['CANCELLED', 'VOID'] },
        },
      ],
    };

    const tab = (query.tab || 'ALL').toUpperCase();
    const activeTabWhere =
      tab === 'EXPIRING'
        ? expiringWhere
        : tab === 'EXPIRED'
          ? expiredWhere
          : tab === 'ACTIVE'
            ? activeWhere
            : baseWhere;

    let orderBy: any = { expiryDate: 'asc' };
    if (query.sortBy === 'expiry_desc') orderBy = { expiryDate: 'desc' };
    else if (query.sortBy === 'amount_desc') orderBy = { totalPolicyAmount: 'desc' };
    else if (query.sortBy === 'newest') orderBy = { createdAt: 'desc' };

    const [items, total, allCount, expiringCount, expiredCount, activeCount, agg] = await Promise.all([
      this.prisma.policy.findMany({
        where: activeTabWhere,
        include: {
          customer: {
            select: {
              id: true,
              customerCode: true,
              fullName: true,
              contacts: { where: { isPrimary: true }, select: { phone: true }, take: 1 },
            },
          },
          provider: { select: { id: true, name: true, providerCode: true } },
          category: { select: { id: true, code: true, name: true } },
          asset: true,
        },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.policy.count({ where: activeTabWhere }),
      this.prisma.policy.count({ where: baseWhere }),
      this.prisma.policy.count({ where: expiringWhere }),
      this.prisma.policy.count({ where: expiredWhere }),
      this.prisma.policy.count({ where: activeWhere }),
      this.prisma.policy.aggregate({
        where: activeTabWhere,
        _sum: { totalPolicyAmount: true },
      }),
    ]);

    return {
      items,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      summary: {
        allCount,
        expiringCount,
        expiredCount,
        activeCount,
        totalPolicyAmount: agg._sum.totalPolicyAmount?.toString() || '0.00',
        referenceDateIst: todayDate.toISOString().slice(0, 10),
      },
    };
  }

  async getById(user: AuthUser, id: string) {
    const where: any = { id, organizationId: user.organizationId };
    if (user.roles.includes('CUSTOMER')) {
      where.customer = { contacts: { some: { email: user.email } } };
    }
    const policy = await this.prisma.policy.findFirst({
      where,
      include: {
        customer: { include: { contacts: true } },
        provider: true,
        category: true,
        product: true,
        asset: true,
        quotation: true,
        endorsements: { orderBy: { createdAt: 'desc' } },
        dispatches: { orderBy: { createdAt: 'desc' } },
        invoices: true,
        claims: true,
        renewalCase: { include: { milestones: { orderBy: { daysBeforeExpiry: 'desc' } } } },
      },
    });
    if (!policy) throw new NotFoundException('Policy not found');
    return { ...policy, customer: sanitizeCustomer(policy.customer) };
  }

  async create(
    user: AuthUser,
    input: ReturnType<typeof createPolicySchema.parse>,
    correlationId?: string,
  ) {
    const startDate = new Date(input.startDate);
    const expiryDate = new Date(input.expiryDate);
    if (expiryDate <= startDate) {
      throw new BadRequestException('Policy expiry date must be after start date');
    }

    const existingPolicy = await this.prisma.policy.findFirst({
      where: { organizationId: user.organizationId, policyNumber: input.policyNumber.trim() },
      select: { id: true, policyNumber: true },
    });
    if (existingPolicy) {
      throw new BadRequestException(`Policy number ${input.policyNumber.trim()} already exists`);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      let resolvedCaseId: string | null = (input as any).insuranceCaseId ?? null;
      if (!resolvedCaseId && input.insuranceRequestId) {
        const reqRec = await tx.insuranceRequest.findUnique({
          where: { id: input.insuranceRequestId },
          select: { insuranceCaseId: true },
        });
        resolvedCaseId = reqRec?.insuranceCaseId ?? null;
      }

      const policyRefCode = await nextShortRef(tx, user.organizationId, 'PLC');
      const policy = await tx.policy.create({
        data: {
          policyRefCode,
          organizationId: user.organizationId,
          insuranceCaseId: resolvedCaseId,
          customerId: input.customerId,
          providerId: input.providerId,
          productId: input.productId ?? null,
          insuranceRequestId: input.insuranceRequestId ?? null,
          quotationId: input.quotationId ?? null,
          assetId: input.assetId ?? null,
          previousPolicyId: input.previousPolicyId ?? null,
          policyNumber: input.policyNumber.trim(),
          status: 'ACTIVE',
          issueDate: input.issueDate ? new Date(input.issueDate) : new Date(),
          startDate,
          expiryDate,
          netPremium: input.netPremium,
          insurerTaxAmount: input.insurerTaxAmount,
          totalPolicyAmount: input.totalPolicyAmount,
          sumInsured: input.sumInsured ?? null,
          confirmationStatus: input.confirmationStatus ?? 'ISSUER_CONFIRMED',
          confirmationEvidence: input.confirmationEvidence ?? null,
          remarks: input.remarks ?? null,
          policyAssets: input.assetId
            ? { create: [{ assetId: input.assetId, role: 'PRIMARY' }] }
            : undefined,
        },
        include: { customer: true, provider: true },
      });

      if (resolvedCaseId) {
        await tx.insuranceCase.update({
          where: { id: resolvedCaseId },
          data: {
            stage: 'POLICY_ISSUED',
            nextAction: 'Deliver policy document & confirm receipt',
          },
        });
        await tx.caseActivity.create({
          data: {
            insuranceCaseId: resolvedCaseId,
            actorUserId: user.userId,
            eventType: 'POLICY_ISSUED',
            summary: `Policy ${policy.policyNumber} (${policyRefCode}) issued`,
            toStage: 'POLICY_ISSUED',
            relatedEntity: 'Policy',
            relatedId: policy.id,
          },
        });

        // Generate referral commission record if linked case has an eligible referral agent
        const caseRec = await tx.insuranceCase.findUnique({
          where: { id: resolvedCaseId },
          select: { referralAgentId: true },
        });
        if (caseRec?.referralAgentId) {
          const agent = await tx.referralAgent.findUnique({
            where: { id: caseRec.referralAgentId },
            select: { id: true, commissionEligible: true, commissionRatePercent: true },
          });
          const rate = Number(agent?.commissionRatePercent ?? 0);
          if (agent?.commissionEligible && rate > 0) {
            const amount = ((Number(input.netPremium) * rate) / 100).toFixed(2);
            await tx.commissionRecord.create({
              data: {
                referralAgentId: agent.id,
                policyId: policy.id,
                commissionType: 'REFERRAL_PERCENTAGE',
                baseAmount: input.netPremium,
                ratePercent: rate.toFixed(2),
                amount,
                status: 'PENDING_APPROVAL',
              },
            });
          }
        }
      }

      // Automatically generate 45-day renewal schedule
      const renewalNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-RNW');
      const milestones = buildRenewalMilestoneDates(expiryDate);
      const renewalCase = await tx.renewalCase.create({
        data: {
          renewalNumber,
          policyId: policy.id,
          customerId: policy.customerId,
          expiryDate,
          status: 'SCHEDULED',
          milestones: {
            create: milestones.map((m) => ({
              daysBeforeExpiry: m.daysBeforeExpiry,
              scheduledFor: m.scheduledFor,
              status: 'PENDING',
              idempotencyKey: `RNW:${policy.id}:D-${m.daysBeforeExpiry}`,
            })),
          },
        },
        include: { milestones: true },
      });

      // If renewing a previous policy, close its renewal case and cancel obsolete reminders
      if (input.previousPolicyId) {
        const prevRenewal = await tx.renewalCase.findUnique({
          where: { policyId: input.previousPolicyId },
        });
        if (prevRenewal) {
          await tx.renewalCase.update({
            where: { id: prevRenewal.id },
            data: { status: 'CONVERTED', renewedPolicyId: policy.id, closedAt: new Date() },
          });
          await tx.renewalScheduleMilestone.updateMany({
            where: { renewalCaseId: prevRenewal.id, status: 'PENDING' },
            data: { status: 'CANCELLED', cancelledAt: new Date() },
          });
        }
        await tx.policy.update({
          where: { id: input.previousPolicyId },
          data: { status: 'RENEWED' },
        });
      }

      if (input.insuranceRequestId) {
        await tx.insuranceRequest.update({
          where: { id: input.insuranceRequestId },
          data: { status: 'POLICY_ISSUED' },
        });
      }

      return { policy, renewalCase };
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'POLICY_CREATE',
      entityType: 'Policy',
      entityId: result.policy.id,
      newValues: {
        policyNumber: result.policy.policyNumber,
        renewalNumber: result.renewalCase.renewalNumber,
      },
      correlationId,
    });

    return result;
  }

  async updatePolicy(user: AuthUser, id: string, body: any, correlationId?: string) {
    const existing = await this.prisma.policy.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { renewalCase: true },
    });
    if (!existing) throw new NotFoundException('Policy not found');

    const ALLOWED_POLICY_STATUSES = ['ISSUED', 'ACTIVE', 'EXPIRING', 'RENEWED', 'EXPIRED', 'LAPSED', 'CANCELLED'];
    if (body.status && !ALLOWED_POLICY_STATUSES.includes(body.status)) {
      throw new BadRequestException(`Invalid policy status: ${body.status}`);
    }

    const newExpiry = body.expiryDate ? new Date(body.expiryDate) : existing.expiryDate;

    const updated = await this.prisma.$transaction(async (tx) => {
      const p = await tx.policy.update({
        where: { id, version: existing.version },
        data: {
          status: body.status ?? undefined,
          expiryDate: body.expiryDate ? newExpiry : undefined,
          confirmationStatus: body.confirmationStatus ?? undefined,
          confirmationEvidence: body.confirmationEvidence ?? undefined,
          remarks: body.remarks ?? undefined,
          version: { increment: 1 },
        },
      });

      // Safely recalculate pending renewal milestones if expiry date changed
      if (body.expiryDate && existing.renewalCase && existing.renewalCase.status === 'SCHEDULED') {
        await tx.renewalCase.update({
          where: { id: existing.renewalCase.id },
          data: { expiryDate: newExpiry },
        });
        const recalculated = buildRenewalMilestoneDates(newExpiry);
        for (const m of recalculated) {
          await tx.renewalScheduleMilestone.updateMany({
            where: {
              renewalCaseId: existing.renewalCase.id,
              daysBeforeExpiry: m.daysBeforeExpiry,
              status: 'PENDING',
            },
            data: { scheduledFor: m.scheduledFor },
          });
        }
      }
      return p;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'POLICY_UPDATE',
      entityType: 'Policy',
      entityId: id,
      previousValues: { expiryDate: existing.expiryDate, status: existing.status },
      newValues: { expiryDate: updated.expiryDate, status: updated.status },
      correlationId,
    });

    return updated;
  }

  async addEndorsement(user: AuthUser, policyId: string, body: any, correlationId?: string) {
    const policy = await this.prisma.policy.findFirst({
      where: { id: policyId, organizationId: user.organizationId },
    });
    if (!policy) throw new NotFoundException('Policy not found');

    const endorsement = await this.prisma.$transaction(async (tx) => {
      const endorsementNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-END');
      return tx.policyEndorsement.create({
        data: {
          policyId,
          endorsementNumber,
          endorsementType: body.endorsementType || 'AMENDMENT',
          effectiveDate: body.effectiveDate ? new Date(body.effectiveDate) : new Date(),
          description: body.description || 'Policy endorsement',
          premiumDelta: body.premiumDelta ? String(body.premiumDelta) : '0',
          recordedById: user.userId,
        },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'POLICY_ENDORSEMENT',
      entityType: 'PolicyEndorsement',
      entityId: endorsement.id,
      correlationId,
    });
    return endorsement;
  }

  async createDispatch(user: AuthUser, policyId: string, body: any, correlationId?: string) {
    const policy = await this.prisma.policy.findFirst({
      where: { id: policyId, organizationId: user.organizationId },
    });
    if (!policy) throw new NotFoundException('Policy not found');

    const dispatch = await this.prisma.policyDispatch.create({
      data: {
        policyId,
        deliveryChannel: body.deliveryChannel || 'PHYSICAL_COURIER',
        courierName: body.courierName || null,
        trackingNumber: body.trackingNumber || null,
        dispatchDate: body.dispatchDate ? new Date(body.dispatchDate) : new Date(),
        deliveryStatus: body.deliveryStatus || 'DISPATCHED',
        remarks: body.remarks || null,
      },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'POLICY_DISPATCH_CREATE',
      entityType: 'PolicyDispatch',
      entityId: dispatch.id,
      newValues: { deliveryChannel: dispatch.deliveryChannel, trackingNumber: dispatch.trackingNumber },
      correlationId,
    });
    return dispatch;
  }

  async updateDispatch(user: AuthUser, dispatchId: string, body: any, correlationId?: string) {
    const existing = await this.prisma.policyDispatch.findFirst({
      where: { id: dispatchId, policy: { organizationId: user.organizationId } },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Dispatch record not found');
    const updated = await this.prisma.policyDispatch.update({
      where: { id: dispatchId },
      data: {
        deliveryStatus: body.deliveryStatus ?? undefined,
        deliveryDate: body.deliveryDate ? new Date(body.deliveryDate) : undefined,
        customerAcknowledgment: body.customerAcknowledgment ?? undefined,
        remarks: body.remarks ?? undefined,
      },
    });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'POLICY_DISPATCH_UPDATE',
      entityType: 'PolicyDispatch',
      entityId: dispatchId,
      newValues: { deliveryStatus: updated.deliveryStatus },
      correlationId,
    });
    return updated;
  }

  async listDispatches(user: AuthUser) {
    return this.prisma.policyDispatch.findMany({
      where: { policy: { organizationId: user.organizationId } },
      include: {
        policy: {
          include: {
            customer: { select: { id: true, customerCode: true, fullName: true } },
            provider: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }
}

@Controller()
export class PoliciesController {
  constructor(private readonly policiesService: PoliciesService) {}

  @RequirePermissions(Permissions.POLICIES_READ)
  @Get('policies')
  async list(@CurrentUser() user: AuthUser, @Query() query: Record<string, string>) {
    const result = await this.policiesService.list(user, query);
    return {
      success: true,
      data: result.items,
      meta: result.meta,
      summary: result.summary,
    };
  }

  @RequirePermissions(Permissions.POLICIES_READ)
  @Get('policies/:id')
  async getById(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const data = await this.policiesService.getById(user, id);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.POLICIES_MANAGE)
  @Post('policies')
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(createPolicySchema, body);
    const data = await this.policiesService.create(user, parsed, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.POLICIES_MANAGE)
  @Patch('policies/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.policiesService.updatePolicy(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.POLICIES_MANAGE)
  @Post('policies/:id/endorsements')
  async addEndorsement(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.policiesService.addEndorsement(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.POLICIES_READ)
  @Get('dispatches')
  async listDispatches(@CurrentUser() user: AuthUser) {
    const data = await this.policiesService.listDispatches(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.POLICIES_DISPATCH)
  @Post('policies/:id/dispatches')
  async createDispatch(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.policiesService.createDispatch(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.POLICIES_DISPATCH)
  @Patch('dispatches/:dispatchId')
  async updateDispatch(
    @CurrentUser() user: AuthUser,
    @Param('dispatchId') dispatchId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.policiesService.updateDispatch(
      user,
      dispatchId,
      body,
      req.correlationId,
    );
    return { success: true, data };
  }
}

@Module({
  controllers: [PoliciesController],
  providers: [PoliciesService],
  exports: [PoliciesService],
})
export class PoliciesModule {}
