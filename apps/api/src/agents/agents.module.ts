import crypto from 'node:crypto';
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
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { extractSearchVariants } from '../common/search-utils.js';
import { Permissions } from '@ivy/permissions';
import { nextSequenceNumber } from '@ivy/database';

@Injectable()
export class AgentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthUser,
    query: {
      search?: string;
      status?: string;
      commissionEligible?: string;
      city?: string;
      sortBy?: string;
    } = {},
  ) {
    const andFilters: any[] = [{ organizationId: user.organizationId }];
    if (query.status) andFilters.push({ status: query.status });
    if (query.city) andFilters.push({ city: { equals: query.city, mode: 'insensitive' } });
    if (query.commissionEligible === 'true') andFilters.push({ commissionEligible: true });
    if (query.commissionEligible === 'false') andFilters.push({ commissionEligible: false });

    if (query.search) {
      const { text: s, tail10, digits } = extractSearchVariants(query.search);
      andFilters.push({
        OR: [
          { agentCode: { contains: s, mode: 'insensitive' } },
          { fullName: { contains: s, mode: 'insensitive' } },
          { phone: { contains: s, mode: 'insensitive' } },
          ...(digits.length >= 4 && tail10 !== s ? [{ phone: { contains: tail10 } }] : []),
          { email: { contains: s, mode: 'insensitive' } },
          { city: { contains: s, mode: 'insensitive' } },
        ],
      });
    }

    const orderBy: any =
      query.sortBy === 'nameAsc'
        ? { fullName: 'asc' }
        : query.sortBy === 'referralsDesc'
          ? { leads: { _count: 'desc' } }
          : { createdAt: 'desc' };

    const orgScope = { organizationId: user.organizationId };

    const [items, totalAll, activeCount, commissionCount, cityRows] = await Promise.all([
      this.prisma.referralAgent.findMany({
        where: { AND: andFilters },
        include: {
          _count: { select: { leads: true, customers: true, commissions: true } },
        },
        orderBy,
      }),
      this.prisma.referralAgent.count({ where: orgScope }),
      this.prisma.referralAgent.count({ where: { ...orgScope, status: 'ACTIVE' } }),
      this.prisma.referralAgent.count({ where: { ...orgScope, commissionEligible: true } }),
      this.prisma.referralAgent.findMany({
        where: { ...orgScope, city: { not: null } },
        select: { city: true },
        distinct: ['city'],
        orderBy: { city: 'asc' },
      }),
    ]);

    return {
      items,
      meta: {
        total: items.length,
        summary: {
          totalAll,
          activeCount,
          commissionCount,
        },
        facets: {
          cities: cityRows.map((r) => r.city).filter(Boolean),
        },
      },
    };
  }

  async create(
    user: AuthUser,
    body: {
      fullName: string;
      phone: string;
      email?: string;
      city?: string;
      panNumber?: string;
      commissionEligible?: boolean;
      commissionRatePercent?: number;
      notes?: string;
    },
    correlationId?: string,
  ) {
    if (!body.fullName || !body.phone) {
      throw new BadRequestException('Agent name and phone are required');
    }
    const cleanPan = (body.panNumber || '').trim().toUpperCase();
    const cleanNotes = (body.notes || '').trim();
    const combinedNotes =
      cleanPan && cleanNotes
        ? `PAN: ${cleanPan}\n${cleanNotes}`
        : cleanPan
          ? `PAN: ${cleanPan}`
          : cleanNotes || null;

    const agent = await this.prisma.$transaction(async (tx) => {
      const agentCode = await nextSequenceNumber(tx, user.organizationId, 'IVY-AGT');
      return tx.referralAgent.create({
        data: {
          organizationId: user.organizationId,
          agentCode,
          fullName: body.fullName.trim(),
          phone: body.phone.trim(),
          email: body.email || null,
          city: body.city || null,
          commissionEligible: Boolean(body.commissionEligible),
          commissionRatePercent: body.commissionRatePercent ? String(body.commissionRatePercent) : '0',
          notes: combinedNotes,
        },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'AGENT_CREATE',
      entityType: 'ReferralAgent',
      entityId: agent.id,
      newValues: { agentCode: agent.agentCode, fullName: agent.fullName },
      correlationId,
    });
    return agent;
  }

  async update(user: AuthUser, id: string, body: any, correlationId?: string) {
    const existing = await this.prisma.referralAgent.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!existing) throw new NotFoundException('Referral agent not found');

    const updated = await this.prisma.referralAgent.update({
      where: { id },
      data: {
        fullName: body.fullName ?? undefined,
        phone: body.phone ?? undefined,
        email: body.email ?? undefined,
        city: body.city ?? undefined,
        status: body.status ?? undefined,
        commissionEligible:
          typeof body.commissionEligible === 'boolean' ? body.commissionEligible : undefined,
        commissionRatePercent:
          body.commissionRatePercent !== undefined ? String(body.commissionRatePercent) : undefined,
      },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'AGENT_UPDATE',
      entityType: 'ReferralAgent',
      entityId: id,
      correlationId,
    });
    return updated;
  }

  /**
   * Restricted agent portal view: never exposes PAN, confidential documents,
   * insurer credentials, internal pricing, or unrelated customer records.
   */
  async getRestrictedPortalSummary(user: AuthUser) {
    const agent = await this.prisma.referralAgent.findUnique({ where: { userId: user.userId } });
    if (!agent) {
      throw new ForbiddenException('No referral agent profile linked to this account');
    }

    const referrals = await this.prisma.lead.findMany({
      where: { referralAgentId: agent.id, organizationId: user.organizationId },
      select: {
        id: true,
        leadNumber: true,
        prospectName: true,
        productCategoryCode: true,
        stage: true,
        createdAt: true,
        convertedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    const commissions = agent.commissionEligible
      ? await this.prisma.commissionRecord.findMany({
          where: { referralAgentId: agent.id },
          select: {
            id: true,
            commissionType: true,
            amount: true,
            status: true,
            paidOutAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        })
      : [];

    return {
      agent: {
        agentCode: agent.agentCode,
        fullName: agent.fullName,
        status: agent.status,
        commissionEligible: agent.commissionEligible,
      },
      referrals,
      commissions,
    };
  }

  async listCommissions(user: AuthUser) {
    return this.prisma.commissionRecord.findMany({
      where: { policy: { organizationId: user.organizationId } },
      include: {
        policy: { select: { id: true, policyNumber: true, totalPolicyAmount: true } },
        referralAgent: { select: { id: true, agentCode: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approveCommission(user: AuthUser, id: string, correlationId?: string) {
    const updated = await this.prisma.commissionRecord.updateMany({
      where: {
        id,
        status: 'PENDING_APPROVAL',
        policy: { organizationId: user.organizationId },
      },
      data: { status: 'APPROVED', approvedById: user.userId },
    });
    if (updated.count !== 1) {
      throw new NotFoundException('Pending commission record not found');
    }
    const rec = await this.prisma.commissionRecord.findUniqueOrThrow({ where: { id } });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'COMMISSION_APPROVE',
      entityType: 'CommissionRecord',
      entityId: id,
      correlationId,
    });
    return rec;
  }

  async markCommissionPaid(user: AuthUser, id: string, correlationId?: string) {
    const updated = await this.prisma.commissionRecord.updateMany({
      where: {
        id,
        status: 'APPROVED',
        policy: { organizationId: user.organizationId },
      },
      data: { status: 'PAID', paidOutAt: new Date() },
    });
    if (updated.count !== 1) {
      throw new BadRequestException('Approved commission record not found');
    }
    const rec = await this.prisma.commissionRecord.findUniqueOrThrow({ where: { id } });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'COMMISSION_PAYOUT',
      entityType: 'CommissionRecord',
      entityId: id,
      correlationId,
    });
    return rec;
  }

  async listPayoutVouchers(
    user: AuthUser,
    query: { financialYear?: string; search?: string; status?: string } = {},
  ) {
    const andFilters: any[] = [{ organizationId: user.organizationId }];
    if (query.financialYear) {
      andFilters.push({ financialYear: query.financialYear });
    }
    if (query.search?.trim()) {
      const s = query.search.trim();
      andFilters.push({
        OR: [
          { epcName: { contains: s, mode: 'insensitive' } },
          { beneficiaryName: { contains: s, mode: 'insensitive' } },
          { remarks: { contains: s, mode: 'insensitive' } },
          { serialNo: { contains: s, mode: 'insensitive' } },
          { panMasked: { contains: s, mode: 'insensitive' } },
        ],
      });
    }
    if (query.status === 'PENDING') {
      andFilters.push({ unallocatedAmount: { gt: 0 } });
    } else if (query.status === 'PAID') {
      andFilters.push({ unallocatedAmount: { lte: 0 }, formulaError: null, financialVariance: 0 });
    } else if (query.status === 'VARIANCE') {
      andFilters.push({
        OR: [{ formulaError: { not: null } }, { financialVariance: { not: 0 } }],
      });
    }

    const [items, fyRows] = await Promise.all([
      this.prisma.agentPayoutVoucher.findMany({
        where: { AND: andFilters },
        orderBy: [{ financialYear: 'desc' }, { transactionDate: 'desc' }, { createdAt: 'desc' }],
        take: 500,
      }),
      this.prisma.agentPayoutVoucher.findMany({
        where: { organizationId: user.organizationId },
        select: { financialYear: true },
        distinct: ['financialYear'],
        orderBy: { financialYear: 'desc' },
      }),
    ]);

    const summary = items.reduce(
      (acc, r) => {
        acc.totalGross += Number(r.grossAmount || 0);
        acc.totalTds += Number(r.tdsAmount || 0);
        acc.totalPayable += Number(r.payableAmount || 0);
        acc.totalPaid += Number(r.paidAmount || 0);
        acc.totalPending += Number(r.unallocatedAmount || 0);
        return acc;
      },
      { totalGross: 0, totalTds: 0, totalPayable: 0, totalPaid: 0, totalPending: 0 },
    );

    const voucherIds = items.map((v) => v.id);
    const slipDocs =
      voucherIds.length > 0
        ? await this.prisma.document.findMany({
            where: {
              organizationId: user.organizationId,
              entityType: 'AGENT_PAYOUT',
              entityId: { in: voucherIds },
            },
            select: {
              id: true,
              entityId: true,
              documentNumber: true,
              title: true,
              originalFileName: true,
              mimeType: true,
              sizeBytes: true,
            },
            orderBy: { createdAt: 'desc' },
          })
        : [];
    const slipByVoucher = new Map<string, any>();
    for (const d of slipDocs) {
      if (d.entityId && !slipByVoucher.has(d.entityId)) {
        slipByVoucher.set(d.entityId, d);
      }
    }

    const enrichedItems = items.map((v) => ({
      ...v,
      paySlipDocument: slipByVoucher.get(v.id) || null,
    }));

    return {
      items: enrichedItems,
      meta: {
        total: enrichedItems.length,
        financialYears: fyRows.map((r) => r.financialYear),
        summary,
      },
    };
  }

  async createPayoutVoucher(
    user: AuthUser,
    body: {
      financialYear: string;
      serialNo?: string;
      transactionDate?: string;
      epcName: string;
      policyTillDate?: string;
      remarks?: string;
      grossAmount: number | string;
      tdsAmount?: number | string;
      paidAmount?: number | string;
      paymentDate?: string;
      beneficiaryName?: string;
      panNumber?: string;
      referralAgentId?: string;
    },
    correlationId?: string,
  ) {
    if (!body.epcName?.trim() || !body.financialYear?.trim()) {
      throw new BadRequestException('EPC Name and Financial Year are required');
    }
    const gross = Number(body.grossAmount || 0);
    const tds = Number(body.tdsAmount || 0);
    const payable = gross - tds;
    const paid = body.paidAmount !== undefined && body.paidAmount !== '' ? Number(body.paidAmount) : payable;
    const unallocated = Math.max(0, payable - paid);

    const rawPan = (body.panNumber || '').trim().toUpperCase();
    const panMasked = rawPan
      ? rawPan.length > 4
        ? `${rawPan.slice(0, 2)}****${rawPan.slice(-2)}`
        : rawPan
      : null;
    const panHash = rawPan ? crypto.createHash('sha256').update(rawPan).digest('hex') : null;

    const voucher = await this.prisma.agentPayoutVoucher.create({
      data: {
        organizationId: user.organizationId,
        referralAgentId: body.referralAgentId || null,
        financialYear: body.financialYear.trim(),
        serialNo: body.serialNo?.trim() || null,
        transactionDate: body.transactionDate ? new Date(body.transactionDate) : new Date(),
        epcName: body.epcName.trim(),
        policyTillDate: body.policyTillDate ? new Date(body.policyTillDate) : null,
        remarks: body.remarks?.trim() || null,
        grossAmount: gross.toFixed(2),
        tdsAmount: tds.toFixed(2),
        payableAmount: payable.toFixed(2),
        paidAmount: paid.toFixed(2),
        unallocatedAmount: unallocated.toFixed(2),
        paymentDate: body.paymentDate ? new Date(body.paymentDate) : null,
        beneficiaryName: body.beneficiaryName?.trim() || null,
        panMasked,
        panHash,
        financialVariance: payable < 0 ? payable.toFixed(2) : '0.00',
      },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'AGENT_PAYOUT_VOUCHER_CREATE',
      entityType: 'AgentPayoutVoucher',
      entityId: voucher.id,
      newValues: { epcName: voucher.epcName, financialYear: voucher.financialYear, payableAmount: payable },
      correlationId,
    });
    return voucher;
  }
}

@Controller()
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @RequirePermissions(Permissions.AGENTS_READ)
  @Get('agents')
  async list(@CurrentUser() user: AuthUser, @Query() query: Record<string, string>) {
    const result = await this.agentsService.list(user, query);
    return { success: true, data: result.items, meta: result.meta };
  }

  @RequirePermissions(Permissions.AGENTS_MANAGE)
  @Post('agents')
  async create(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    const data = await this.agentsService.create(user, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.AGENTS_MANAGE)
  @Patch('agents/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.agentsService.update(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.PORTAL_AGENT)
  @Get('agent-portal/summary')
  async portalSummary(@CurrentUser() user: AuthUser) {
    const data = await this.agentsService.getRestrictedPortalSummary(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.AGENTS_COMMISSIONS)
  @Get('commissions')
  async listCommissions(@CurrentUser() user: AuthUser) {
    const data = await this.agentsService.listCommissions(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_APPROVE)
  @Post('commissions/:id/approve')
  async approveCommission(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: any) {
    const data = await this.agentsService.approveCommission(user, id, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.AGENTS_COMMISSIONS)
  @Post('commissions/:id/payout')
  async payoutCommission(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: any) {
    const data = await this.agentsService.markCommissionPaid(user, id, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.AGENTS_READ)
  @Get('agents/payout-vouchers')
  async listPayoutVouchers(@CurrentUser() user: AuthUser, @Query() query: Record<string, string>) {
    const result = await this.agentsService.listPayoutVouchers(user, query);
    return { success: true, data: result.items, meta: result.meta };
  }

  @RequirePermissions(Permissions.AGENTS_COMMISSIONS)
  @Post('agents/payout-vouchers')
  async createPayoutVoucher(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    const data = await this.agentsService.createPayoutVoucher(user, body, req.correlationId);
    return { success: true, data };
  }
}

@Module({
  controllers: [AgentsController],
  providers: [AgentsService],
  exports: [AgentsService],
})
export class AgentsModule {}
