import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { CacheService } from '../common/cache.service.js';
import { sanitizeCustomer } from '../common/http-helpers.js';
import { buildLeadPhoneOr, buildPhoneContactOr, extractSearchVariants } from '../common/search-utils.js';
import { Permissions, hasPermission } from '@ivy/permissions';
import { getBusinessDateUtc, roundMoney, toDecimal } from '@ivy/utilities';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async getSummary(user: AuthUser, filters: { from?: string; to?: string; branchId?: string }) {
    const orgId = user.organizationId;
    const cacheKey = `dash:${orgId}:${user.userId}:${filters.from || ''}:${filters.to || ''}:${filters.branchId || ''}`;
    const cached = this.cache.get<any>(cacheKey);
    if (cached) return cached;
    const today = getBusinessDateUtc(undefined, 'Asia/Kolkata');
    const in45Days = new Date(today.getTime() + 45 * 24 * 60 * 60 * 1000);
    const endOfToday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 23, 59, 59));

    const createdAtRange =
      filters.from || filters.to
        ? {
            ...(filters.from ? { gte: new Date(filters.from) } : {}),
            ...(filters.to ? { lte: new Date(`${filters.to}T23:59:59.999Z`) } : {}),
          }
        : undefined;

    const [
      totalCustomers,
      totalLeads,
      convertedLeads,
      activePolicies,
      pendingQuotations,
      upcomingRenewals,
      overdueRenewals,
      convertedRenewals,
      totalRenewalCases,
      openClaims,
      invoices,
      openTasksCount,
      providers,
      agents,
      casePipelineRaw,
      upcomingRenewalsList,
      overdueTasksList,
      pendingDocsList,
      actionCasesList,
      dueFollowUpsList,
    ] = await Promise.all([
      this.prisma.customer.count({
        where: { organizationId: orgId, mergedIntoId: null, status: { not: 'ARCHIVED' } },
      }),
      this.prisma.lead.count({
        where: {
          organizationId: orgId,
          branchId: filters.branchId || undefined,
          createdAt: createdAtRange,
        },
      }),
      this.prisma.lead.count({
        where: {
          organizationId: orgId,
          branchId: filters.branchId || undefined,
          stage: 'CONVERTED',
          createdAt: createdAtRange,
        },
      }),
      this.prisma.policy.count({
        where: {
          organizationId: orgId,
          startDate: { lte: today },
          expiryDate: { gte: today },
          status: { notIn: ['CANCELLED', 'VOID'] },
        },
      }),
      this.prisma.quotation.count({
        where: {
          insuranceRequest: { customer: { organizationId: orgId } },
          status: { in: ['RECEIVED', 'UNDER_REVIEW', 'SHARED'] },
        },
      }),
      this.prisma.renewalCase.count({
        where: {
          policy: {
            organizationId: orgId,
            isEligibleForRenewal: true,
            renewalOutcome: { notIn: ['RENEWED', 'REPLACED', 'LOST', 'DECLINED', 'NON_RENEWABLE', 'PENDING_VERIFICATION'] },
          },
          status: { in: ['SCHEDULED', 'IN_PROGRESS', 'QUOTED'] },
          pendingVerificationType: null,
          expiryDate: { gte: today, lte: in45Days },
        },
      }),
      this.prisma.renewalCase.count({
        where: {
          policy: {
            organizationId: orgId,
            isEligibleForRenewal: true,
            renewalOutcome: { notIn: ['RENEWED', 'REPLACED', 'LOST', 'DECLINED', 'NON_RENEWABLE', 'PENDING_VERIFICATION'] },
          },
          status: { in: ['SCHEDULED', 'IN_PROGRESS', 'QUOTED'] },
          pendingVerificationType: null,
          expiryDate: { lt: today },
        },
      }),
      this.prisma.renewalCase.count({
        where: { policy: { organizationId: orgId }, status: 'CONVERTED' },
      }),
      this.prisma.renewalCase.count({ where: { policy: { organizationId: orgId } } }),
      this.prisma.claim.count({
        where: {
          policy: { organizationId: orgId },
          status: { notIn: ['CLOSED', 'SETTLED', 'REJECTED_BY_INSURER'] },
        },
      }),
      hasPermission(user.permissions, Permissions.FINANCE_READ)
        ? this.prisma.invoice.aggregate({
            where: {
              organizationId: orgId,
              status: { not: 'CANCELLED' },
              invoiceDate: createdAtRange,
            },
            _sum: {
              totalInsurerPolicyAmount: true,
              companyServiceSubtotal: true,
              paidAmount: true,
              outstandingAmount: true,
            },
          })
        : Promise.resolve(null),
      this.prisma.workTask.count({
        where: {
          status: { in: ['OPEN', 'IN_PROGRESS', 'ESCALATED'] },
          assignedTo: { organizationId: orgId },
        },
      }),
      this.prisma.insuranceProvider.findMany({
        where: { organizationId: orgId },
        include: { _count: { select: { policies: true, quotations: true, submissions: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.referralAgent.findMany({
        where: { organizationId: orgId },
        include: { _count: { select: { leads: true, customers: true } } },
        take: 10,
      }),
      this.prisma.insuranceCase.groupBy({
        by: ['stage'],
        where: { organizationId: orgId },
        _count: { _all: true },
      }),
      this.prisma.renewalCase.findMany({
        where: {
          policy: { organizationId: orgId },
          status: { in: ['SCHEDULED', 'IN_PROGRESS', 'QUOTED'] },
        },
        include: {
          customer: { select: { id: true, customerCode: true, fullName: true } },
          policy: {
            select: {
              id: true,
              policyNumber: true,
              category: { select: { name: true } },
            },
          },
        },
        orderBy: { expiryDate: 'asc' },
        take: 10,
      }),
      this.prisma.workTask.findMany({
        where: {
          status: { in: ['OPEN', 'IN_PROGRESS', 'ESCALATED'] },
          dueAt: { lte: endOfToday },
          assignedTo: { organizationId: orgId },
        },
        include: {
          assignedTo: { select: { fullName: true } },
          customer: { select: { fullName: true } },
        },
        orderBy: { dueAt: 'asc' },
        take: 10,
      }),
      this.prisma.document.findMany({
        where: { organizationId: orgId, status: { in: ['RECEIVED', 'UNDER_VERIFICATION'] } },
        select: { id: true, documentNumber: true, title: true, category: true, status: true },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
      this.prisma.insuranceCase.findMany({
        where: {
          organizationId: orgId,
          stage: { notIn: ['ACTIVE', 'POLICY_ISSUED', 'LOST', 'CANCELLED'] },
        },
        include: {
          customer: { select: { fullName: true } },
          category: { select: { name: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 8,
      }),
      this.prisma.followUp.findMany({
        where: {
          status: 'PENDING',
          scheduledAt: { lte: endOfToday },
          OR: [
            { customer: { organizationId: orgId } },
            { lead: { organizationId: orgId } },
          ],
        },
        include: { customer: { select: { fullName: true } }, lead: { select: { prospectName: true } } },
        orderBy: { scheduledAt: 'asc' },
        take: 8,
      }),
    ]);

    const insurerPremiumVolume = toDecimal(invoices?._sum?.totalInsurerPolicyAmount?.toString() || 0);
    const recognizedCompanyRevenue = toDecimal(invoices?._sum?.companyServiceSubtotal?.toString() || 0);
    const paymentsReceived = toDecimal(invoices?._sum?.paidAmount?.toString() || 0);
    const outstandingAmount = toDecimal(invoices?._sum?.outstandingAmount?.toString() || 0);

    const conversionRate =
      totalLeads > 0 ? Number(((convertedLeads / totalLeads) * 100).toFixed(1)) : 0;
    const renewalRetentionRate =
      totalRenewalCases > 0
        ? Number(((convertedRenewals / totalRenewalCases) * 100).toFixed(1))
        : 0;

    const leadStagesRaw = await this.prisma.lead.groupBy({
      by: ['stage'],
      where: { organizationId: orgId },
      _count: { _all: true },
    });

    const summaryPayload = {
      kpis: {
        totalCustomers,
        totalLeads,
        convertedLeads,
        conversionRatePercent: conversionRate,
        activePolicies,
        pendingQuotations,
        upcomingRenewals,
        overdueRenewals,
        renewalRetentionRatePercent: renewalRetentionRate,
        openClaims,
        openTasksCount,
        insurerPremiumVolume: roundMoney(insurerPremiumVolume),
        recognizedCompanyRevenue: roundMoney(recognizedCompanyRevenue),
        paymentsReceived: roundMoney(paymentsReceived),
        outstandingInvoiceAmount: roundMoney(outstandingAmount),
      },
      todayWork: {
        dueFollowUps: dueFollowUpsList,
        overdueTasks: overdueTasksList,
        pendingDocuments: pendingDocsList,
        casesRequiringAction: actionCasesList,
      },
      casePipeline: casePipelineRaw.map((c) => ({ stage: c.stage, count: c._count._all })),
      upcomingRenewalsList: upcomingRenewalsList.map((r) => {
        const diffDays = Math.ceil((r.expiryDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
        return {
          id: r.id,
          renewalNumber: r.renewalNumber,
          customerId: r.customer.id,
          customerName: r.customer.fullName,
          policyId: r.policy.id,
          policyNumber: r.policy.policyNumber,
          categoryName: r.policy.category?.name || 'Insurance',
          expiryDate: r.expiryDate,
          daysRemaining: diffDays,
          status: r.status,
        };
      }),
      leadStages: leadStagesRaw.map((r) => ({ stage: r.stage, count: r._count._all })),
      providerBreakdown: providers.map((p) => ({
        name: p.name,
        code: p.providerCode,
        policies: p._count.policies,
        quotations: p._count.quotations,
        submissions: p._count.submissions,
      })),
      topAgents: agents.map((a) => ({
        id: a.id,
        agentCode: a.agentCode,
        fullName: a.fullName,
        leadsCount: a._count.leads,
        customersCount: a._count.customers,
      })),
    };
    return this.cache.set(cacheKey, summaryPayload, 15_000);
  }

  async globalSearch(user: AuthUser, q: string) {
    const { text: term, alnum } = extractSearchVariants(q || '');
    if (term.length < 2) {
      return { cases: [], customers: [], leads: [], policies: [], invoices: [], claims: [], assets: [] };
    }
    const contactOr = buildPhoneContactOr(term);
    const leadPhoneOr = buildLeadPhoneOr(term);

    const [cases, customers, leads, policies, invoices, claims, assets] = await Promise.all([
      hasPermission(user.permissions, Permissions.QUOTATIONS_READ)
        ? this.prisma.insuranceCase.findMany({
            where: {
              organizationId: user.organizationId,
              OR: [
                { caseNumber: { contains: term, mode: 'insensitive' } },
                { customer: { fullName: { contains: term, mode: 'insensitive' } } },
                { customer: { contacts: { some: { OR: contactOr } } } },
                { primaryAsset: { registrationNumber: { contains: term, mode: 'insensitive' } } },
                ...(alnum.length >= 4
                  ? [{ primaryAsset: { registrationNumber: { contains: alnum, mode: 'insensitive' as const } } }]
                  : []),
              ],
            },
            select: {
              id: true,
              caseNumber: true,
              stage: true,
              customer: { select: { fullName: true } },
              category: { select: { name: true } },
            },
            take: 8,
          })
        : Promise.resolve([]),
      hasPermission(user.permissions, Permissions.CUSTOMERS_READ)
        ? this.prisma.customer.findMany({
            where: {
              organizationId: user.organizationId,
              mergedIntoId: null,
              OR: [
                { fullName: { contains: term, mode: 'insensitive' } },
                { customerCode: { contains: term, mode: 'insensitive' } },
                { contacts: { some: { OR: [...contactOr, { email: { contains: term, mode: 'insensitive' } }] } } },
              ],
            },
            select: { id: true, customerCode: true, fullName: true },
            take: 8,
          })
        : Promise.resolve([]),
      hasPermission(user.permissions, Permissions.LEADS_READ)
        ? this.prisma.lead.findMany({
            where: {
              organizationId: user.organizationId,
              OR: [
                { leadNumber: { contains: term, mode: 'insensitive' } },
                { prospectName: { contains: term, mode: 'insensitive' } },
                ...leadPhoneOr,
              ],
            },
            select: { id: true, leadNumber: true, prospectName: true, stage: true },
            take: 8,
          })
        : Promise.resolve([]),
      hasPermission(user.permissions, Permissions.POLICIES_READ)
        ? this.prisma.policy.findMany({
            where: {
              organizationId: user.organizationId,
              OR: [
                { policyNumber: { contains: term, mode: 'insensitive' } },
                { policyRefCode: { contains: term, mode: 'insensitive' } },
                { customer: { fullName: { contains: term, mode: 'insensitive' } } },
                { customer: { contacts: { some: { OR: contactOr } } } },
                { asset: { registrationNumber: { contains: term, mode: 'insensitive' } } },
              ],
            },
            select: { id: true, policyNumber: true, status: true, expiryDate: true },
            take: 8,
          })
        : Promise.resolve([]),
      hasPermission(user.permissions, Permissions.FINANCE_READ)
        ? this.prisma.invoice.findMany({
            where: {
              organizationId: user.organizationId,
              invoiceNumber: { contains: term, mode: 'insensitive' },
            },
            select: { id: true, invoiceNumber: true, status: true, totalAmount: true },
            take: 8,
          })
        : Promise.resolve([]),
      hasPermission(user.permissions, Permissions.CLAIMS_READ)
        ? this.prisma.claim.findMany({
            where: {
              policy: { organizationId: user.organizationId },
              OR: [
                { claimNumber: { contains: term, mode: 'insensitive' } },
                { insurerClaimRef: { contains: term, mode: 'insensitive' } },
              ],
            },
            select: { id: true, claimNumber: true, status: true },
            take: 8,
          })
        : Promise.resolve([]),
      hasPermission(user.permissions, Permissions.CUSTOMERS_READ)
        ? this.prisma.insuredAsset.findMany({
            where: {
              customer: { organizationId: user.organizationId },
              OR: [
                { registrationNumber: { contains: term, mode: 'insensitive' } },
                { displayName: { contains: term, mode: 'insensitive' } },
              ],
            },
            select: { id: true, displayName: true, registrationNumber: true, customerId: true },
            take: 8,
          })
        : Promise.resolve([]),
    ]);

    return { cases, customers, leads, policies, invoices, claims, assets };
  }

  async getAnalyticsDomain(user: AuthUser, domain: string, from?: string, to?: string) {
    const orgId = user.organizationId;
    const createdAtFilter =
      from || to
        ? {
            ...(from ? { gte: new Date(from) } : {}),
            ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
          }
        : undefined;

    if (domain === 'sales') {
      const where = { organizationId: orgId, ...(createdAtFilter ? { createdAt: createdAtFilter } : {}) };
      const [bySource, byCategory, byStage, totalLeads, convertedLeads] = await Promise.all([
        this.prisma.lead.groupBy({ by: ['source'], where, _count: { _all: true } }),
        this.prisma.lead.groupBy({ by: ['productCategoryCode'], where, _count: { _all: true } }),
        this.prisma.lead.groupBy({ by: ['stage'], where, _count: { _all: true } }),
        this.prisma.lead.count({ where }),
        this.prisma.lead.count({ where: { ...where, stage: 'CONVERTED' } }),
      ]);
      return { domain, bySource, byCategory, byStage, totalLeads, convertedLeads };
    }
    if (domain === 'renewals') {
      const where = {
        policy: { organizationId: orgId },
        ...(createdAtFilter ? { expiryDate: createdAtFilter } : {}),
      };
      const byStatus = await this.prisma.renewalCase.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      });
      return { domain, byStatus };
    }
    if (domain === 'claims') {
      const where = {
        policy: { organizationId: orgId },
        ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
      };
      const [byStatus, totals] = await Promise.all([
        this.prisma.claim.groupBy({ by: ['status'], where, _count: { _all: true } }),
        this.prisma.claim.aggregate({
          where,
          _sum: { claimedAmount: true, settlementAmount: true },
          _count: { _all: true },
        }),
      ]);
      return {
        domain,
        byStatus,
        totalClaims: totals._count._all,
        totalClaimedAmount: totals._sum.claimedAmount?.toFixed(2) || '0.00',
        totalSettledAmount: totals._sum.settlementAmount?.toFixed(2) || '0.00',
      };
    }
    if (domain === 'finance') {
      const invWhere = {
        organizationId: orgId,
        status: { not: 'CANCELLED' as any },
        ...(createdAtFilter ? { invoiceDate: createdAtFilter } : {}),
      };
      const [byStatus, agg] = await Promise.all([
        this.prisma.invoice.groupBy({
          by: ['status'],
          where: invWhere,
          _count: { _all: true },
          _sum: { totalAmount: true, paidAmount: true, outstandingAmount: true },
        }),
        this.prisma.invoice.aggregate({
          where: invWhere,
          _sum: {
            totalInsurerPolicyAmount: true,
            companyServiceSubtotal: true,
            totalAmount: true,
            paidAmount: true,
            outstandingAmount: true,
          },
          _count: { _all: true },
        }),
      ]);
      return {
        domain,
        byStatus: byStatus.map((r) => ({
          status: r.status,
          count: r._count._all,
          totalAmount: r._sum.totalAmount?.toFixed(2) || '0.00',
          paidAmount: r._sum.paidAmount?.toFixed(2) || '0.00',
          outstandingAmount: r._sum.outstandingAmount?.toFixed(2) || '0.00',
        })),
        totals: {
          invoiceCount: agg._count._all,
          insurerPremiumVolume: agg._sum.totalInsurerPolicyAmount?.toFixed(2) || '0.00',
          companyServiceRevenue: agg._sum.companyServiceSubtotal?.toFixed(2) || '0.00',
          totalInvoiced: agg._sum.totalAmount?.toFixed(2) || '0.00',
          totalCollected: agg._sum.paidAmount?.toFixed(2) || '0.00',
          totalOutstanding: agg._sum.outstandingAmount?.toFixed(2) || '0.00',
        },
      };
    }
    if (domain === 'providers') {
      const providers = await this.prisma.insuranceProvider.findMany({
        where: { organizationId: orgId },
        select: {
          id: true,
          providerCode: true,
          name: true,
          integrationMode: true,
          _count: { select: { submissions: true, quotations: true, policies: true } },
        },
        orderBy: { name: 'asc' },
      });
      return {
        domain,
        providers: providers.map((p) => ({ ...p, code: p.providerCode })),
      };
    }
    if (domain === 'employees') {
      const employees = await this.prisma.user.findMany({
        where: { organizationId: orgId, employee: { isNot: null } },
        select: {
          id: true,
          fullName: true,
          employee: { select: { employeeCode: true, department: true, designation: true } },
          _count: { select: { assignedLeads: true, assignedTasks: true, assignedClaims: true } },
        },
      });
      return { domain, employees };
    }
    return this.getSummary(user, {});
  }

  async getCustomerPortalSummary(user: AuthUser) {
    const contact = await this.prisma.customerContact.findFirst({
      where: {
        email: user.email,
        customer: { organizationId: user.organizationId },
      },
      include: {
        customer: {
          include: {
            policies: { include: { provider: true, asset: true, dispatches: true }, take: 50 },
            claims: { take: 50 },
            invoices: { take: 50 },
          },
        },
      },
    });
    return sanitizeCustomer(contact?.customer || null);
  }
}

@Controller()
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @RequirePermissions(Permissions.DASHBOARD_READ)
  @Get('dashboard/summary')
  async summary(@CurrentUser() user: AuthUser, @Query() query: Record<string, string>) {
    const data = await this.dashboardService.getSummary(user, query);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.DASHBOARD_READ)
  @Get('dashboard/search')
  async search(@CurrentUser() user: AuthUser, @Query('q') q: string) {
    const data = await this.dashboardService.globalSearch(user, q);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.ANALYTICS_READ)
  @Get('analytics')
  async analyticsQuery(
    @CurrentUser() user: AuthUser,
    @Query('domain') domain = 'sales',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const data = await this.dashboardService.getAnalyticsDomain(user, domain, from, to);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.PORTAL_CUSTOMER)
  @Get('customer-portal/summary')
  async customerPortal(@CurrentUser() user: AuthUser) {
    const data = await this.dashboardService.getCustomerPortalSummary(user);
    return { success: true, data };
  }
}

@Module({
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
