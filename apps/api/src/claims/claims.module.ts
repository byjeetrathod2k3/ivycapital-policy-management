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
import { CLAIM_STATUS_TRANSITIONS, ClaimStatus } from '@ivy/contracts';
import { createClaimSchema } from '@ivy/validation';
import { isPolicyCoveringIncidentDate } from '@ivy/utilities';
import { nextSequenceNumber } from '@ivy/database';

@Injectable()
export class ClaimsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthUser,
    query: {
      search?: string;
      status?: string;
      coverage?: string;
      claimType?: string;
      sortBy?: string;
      sortDir?: string;
      page?: string;
      pageSize?: string;
    } = {},
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));

    const orgScope: any = {
      policy: { organizationId: user.organizationId },
    };
    if (user.roles.includes('CUSTOMER')) {
      orgScope.customer = { contacts: { some: { email: user.email } } };
    }

    const where: any = { ...orgScope };
    if (query.status) {
      if (query.status === 'IN_PROGRESS_GROUP') {
        where.status = {
          in: [
            'REPORTED',
            'POLICY_VERIFIED',
            'REGISTERED',
            'DOCUMENTS_PENDING',
            'SUBMITTED_TO_INSURER',
            'SURVEY_IN_PROGRESS',
            'DECISION_PENDING',
            'APPROVED_BY_INSURER',
            'SETTLEMENT_IN_PROGRESS',
            'IN_PROGRESS',
          ],
        };
      } else {
        where.status = query.status;
      }
    }
    if (query.coverage === 'COVERED') where.coverageVerifiedOnIncident = true;
    else if (query.coverage === 'UNVERIFIED') where.coverageVerifiedOnIncident = false;

    if (query.claimType) {
      where.claimType = { contains: query.claimType, mode: 'insensitive' };
    }

    const q = (query.search || '').trim();
    if (q) {
      where.OR = [
        { claimNumber: { contains: q, mode: 'insensitive' } },
        { insurerClaimRef: { contains: q, mode: 'insensitive' } },
        { claimType: { contains: q, mode: 'insensitive' } },
        { customer: { fullName: { contains: q, mode: 'insensitive' } } },
        { policy: { policyNumber: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const dir: 'asc' | 'desc' = query.sortDir === 'asc' ? 'asc' : 'desc';
    let orderBy: any = { incidentDate: dir };
    switch (query.sortBy) {
      case 'claimNumber':
        orderBy = { claimNumber: dir };
        break;
      case 'customer':
        orderBy = { customer: { fullName: dir } };
        break;
      case 'claimType':
        orderBy = { claimType: dir };
        break;
      case 'claimedAmount':
        orderBy = { claimedAmount: dir };
        break;
      case 'settlementAmount':
        orderBy = { settlementAmount: dir };
        break;
      case 'status':
        orderBy = { status: dir };
        break;
      case 'createdAt':
        orderBy = { createdAt: dir };
        break;
      case 'incidentDate':
      default:
        orderBy = [{ incidentDate: dir }, { createdAt: dir }];
        break;
    }

    const [
      items,
      total,
      totalCount,
      settledCount,
      inProgressCount,
      rejectedCount,
      coveredCount,
      unverifiedCount,
      agg,
    ] = await Promise.all([
      this.prisma.claim.findMany({
        where,
        include: {
          customer: { select: { id: true, customerCode: true, fullName: true } },
          policy: {
            select: {
              id: true,
              policyNumber: true,
              startDate: true,
              expiryDate: true,
              provider: { select: { name: true } },
            },
          },
          assignedTo: { select: { id: true, fullName: true } },
        },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.claim.count({ where }),
      this.prisma.claim.count({ where: orgScope }),
      this.prisma.claim.count({ where: { ...orgScope, status: { in: ['SETTLED', 'CLOSED'] } } }),
      this.prisma.claim.count({
        where: {
          ...orgScope,
          status: {
            in: [
              'REPORTED',
              'POLICY_VERIFIED',
              'REGISTERED',
              'DOCUMENTS_PENDING',
              'SUBMITTED_TO_INSURER',
              'SURVEY_IN_PROGRESS',
              'DECISION_PENDING',
              'APPROVED_BY_INSURER',
              'SETTLEMENT_IN_PROGRESS',
              'IN_PROGRESS',
            ],
          },
        },
      }),
      this.prisma.claim.count({ where: { ...orgScope, status: 'REJECTED_BY_INSURER' } }),
      this.prisma.claim.count({ where: { ...orgScope, coverageVerifiedOnIncident: true } }),
      this.prisma.claim.count({ where: { ...orgScope, coverageVerifiedOnIncident: false } }),
      this.prisma.claim.aggregate({
        where,
        _sum: { claimedAmount: true, settlementAmount: true, deductionAmount: true },
      }),
    ]);

    const totalClaimed = Number(agg._sum.claimedAmount ?? 0);
    const totalSettled = Number(agg._sum.settlementAmount ?? 0);

    return {
      items,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      summary: {
        totalCount,
        settledCount,
        inProgressCount,
        rejectedCount,
        coveredCount,
        unverifiedCount,
        totalClaimedAmount: totalClaimed,
        totalSettledAmount: totalSettled,
        totalOutstandingAmount: Math.max(0, totalClaimed - totalSettled),
      },
    };
  }

  async getById(user: AuthUser, id: string) {
    const where: any = { id, policy: { organizationId: user.organizationId } };
    if (user.roles.includes('CUSTOMER')) {
      where.customer = { contacts: { some: { email: user.email } } };
    }
    const claim = await this.prisma.claim.findFirst({
      where,
      include: {
        customer: { include: { contacts: true } },
        policy: { include: { provider: true, asset: true } },
        asset: true,
        assignedTo: { select: { id: true, fullName: true, email: true } },
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!claim) throw new NotFoundException('Claim not found');

    const documents = await this.prisma.document.findMany({
      where: { organizationId: user.organizationId, entityType: 'CLAIM', entityId: claim.id },
      orderBy: { createdAt: 'desc' },
    });

    return { ...claim, customer: sanitizeCustomer(claim.customer), documents };
  }

  async create(
    user: AuthUser,
    input: ReturnType<typeof createClaimSchema.parse>,
    correlationId?: string,
  ) {
    const policy = await this.prisma.policy.findFirst({
      where: { id: input.policyId, organizationId: user.organizationId },
    });
    if (!policy) throw new NotFoundException('Policy not found');

    const incidentDate = new Date(input.incidentDate);
    const coverageCheck = isPolicyCoveringIncidentDate({
      startDate: policy.startDate,
      expiryDate: policy.expiryDate,
      incidentDate,
      status: policy.status,
    });

    const claim = await this.prisma.$transaction(async (tx) => {
      const claimNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-CLM');
      const initialStatus: ClaimStatus = coverageCheck.covered ? 'POLICY_VERIFIED' : 'REPORTED';
      const created = await tx.claim.create({
        data: {
          claimNumber,
          insuranceCaseId: policy.insuranceCaseId ?? null,
          policyId: policy.id,
          customerId: policy.customerId,
          assetId: policy.assetId,
          assignedToId: input.assignedToId ?? user.userId,
          incidentDate,
          coverageVerifiedOnIncident: coverageCheck.covered,
          coverageVerificationNote: coverageCheck.reason,
          claimType: input.claimType,
          incidentDetails: input.incidentDetails,
          damageDescription: input.damageDescription ?? null,
          claimedAmount: input.claimedAmount ?? null,
          status: initialStatus,
        },
        include: { policy: true, customer: true },
      });

      await tx.claimStatusHistory.create({
        data: {
          claimId: created.id,
          fromStatus: null,
          toStatus: initialStatus,
          actorUserId: user.userId,
          note: `Claim registered. Incident-date coverage check: ${coverageCheck.reason}`,
        },
      });

      if (policy.insuranceCaseId) {
        await tx.caseActivity.create({
          data: {
            insuranceCaseId: policy.insuranceCaseId,
            actorUserId: user.userId,
            eventType: 'CLAIM_REGISTERED',
            summary: `Claim ${claimNumber} registered (${input.claimType})`,
            relatedEntity: 'Claim',
            relatedId: created.id,
          },
        });
      }

      return created;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CLAIM_CREATE',
      entityType: 'Claim',
      entityId: claim.id,
      newValues: {
        claimNumber: claim.claimNumber,
        coverageVerifiedOnIncident: claim.coverageVerifiedOnIncident,
      },
      correlationId,
    });

    return claim;
  }

  async updateStatus(
    user: AuthUser,
    id: string,
    body: {
      status: ClaimStatus;
      note?: string;
      insurerClaimRef?: string;
      approvedAmount?: string;
      settlementAmount?: string;
      insurerDecisionNote?: string;
      closureReason?: string;
    },
    correlationId?: string,
  ) {
    const claim = await this.prisma.claim.findFirst({
      where: { id, policy: { organizationId: user.organizationId } },
    });
    if (!claim) throw new NotFoundException('Claim not found');

    const current = claim.status as ClaimStatus;
    const allowed = CLAIM_STATUS_TRANSITIONS[current] || [];
    if (current !== body.status && !allowed.includes(body.status)) {
      throw new BadRequestException(`Invalid claim transition from ${current} to ${body.status}`);
    }

    if (
      ['APPROVED_BY_INSURER', 'REJECTED_BY_INSURER'].includes(body.status) &&
      !body.insurerDecisionNote &&
      !body.note
    ) {
      throw new BadRequestException(
        'Insurer decision note/reference is required for insurer decision status updates',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextSettled = body.settlementAmount !== undefined ? Number(body.settlementAmount) : Number(claim.settlementAmount ?? 0);
      const claimedAmt = Number(claim.claimedAmount ?? 0);
      const isPartial = claimedAmt > 0 && nextSettled > 0 && nextSettled < claimedAmt;
      const res = await tx.claim.updateMany({
        where: { id: claim.id, status: current },
        data: {
          status: body.status,
          insurerClaimRef: body.insurerClaimRef ?? undefined,
          approvedAmount: body.approvedAmount !== undefined ? body.approvedAmount : undefined,
          settlementAmount: body.settlementAmount !== undefined ? body.settlementAmount : undefined,
          isPartiallySettled: body.settlementAmount !== undefined ? isPartial : undefined,
          insurerDecisionNote: body.insurerDecisionNote ?? undefined,
          closureReason: body.status === 'CLOSED' ? body.closureReason || body.note : undefined,
          closedAt: body.status === 'CLOSED' ? new Date() : body.status === 'REOPENED' ? null : undefined,
        },
      });
      if (res.count !== 1) {
        throw new BadRequestException('Claim status changed concurrently; please refresh');
      }
      const c = await tx.claim.findUniqueOrThrow({ where: { id: claim.id } });
      await tx.claimStatusHistory.create({
        data: {
          claimId: claim.id,
          fromStatus: current,
          toStatus: body.status,
          actorUserId: user.userId,
          note: body.note || body.insurerDecisionNote || body.closureReason || null,
        },
      });
      return c;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CLAIM_STATUS_CHANGE',
      entityType: 'Claim',
      entityId: claim.id,
      previousValues: { status: current },
      newValues: { status: body.status, insurerClaimRef: body.insurerClaimRef },
      correlationId,
    });

    return updated;
  }
}

@Controller('claims')
export class ClaimsController {
  constructor(private readonly claimsService: ClaimsService) {}

  @RequirePermissions(Permissions.CLAIMS_READ)
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('coverage') coverage?: string,
    @Query('claimType') claimType?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const result = await this.claimsService.list(user, {
      search,
      status,
      coverage,
      claimType,
      sortBy,
      sortDir,
      page,
      pageSize,
    });
    return {
      success: true,
      data: result.items,
      meta: result.meta,
      summary: result.summary,
    };
  }

  @RequirePermissions(Permissions.CLAIMS_READ)
  @Get(':id')
  async getById(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const data = await this.claimsService.getById(user, id);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CLAIMS_CREATE)
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(createClaimSchema, body);
    const data = await this.claimsService.create(user, parsed, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CLAIMS_MANAGE)
  @Patch(':id/status')
  async updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.claimsService.updateStatus(user, id, body, req.correlationId);
    return { success: true, data };
  }
}

@Module({
  controllers: [ClaimsController],
  providers: [ClaimsService],
  exports: [ClaimsService],
})
export class ClaimsModule {}
