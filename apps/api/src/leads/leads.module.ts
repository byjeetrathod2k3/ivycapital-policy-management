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
import { buildLeadPhoneOr } from '../common/search-utils.js';
import { Permissions } from '@ivy/permissions';
import { LEAD_STAGE_TRANSITIONS, LeadStage } from '@ivy/contracts';
import { createLeadSchema } from '@ivy/validation';
import { normalizeIndianPhone, normalizeVehicleNumber } from '@ivy/utilities';
import { nextSequenceNumber } from '@ivy/database';

@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthUser,
    query: {
      page?: string;
      pageSize?: string;
      stage?: string;
      source?: string;
      priority?: string;
      productCategoryCode?: string;
      referralAgentId?: string;
      search?: string;
      assignedToId?: string;
      sortBy?: string;
    },
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const scopeFilters: any[] = [{ organizationId: user.organizationId }];

    if (user.roles.includes('REFERRAL_AGENT')) {
      const agent = await this.prisma.referralAgent.findUnique({ where: { userId: user.userId } });
      scopeFilters.push({ referralAgentId: agent ? agent.id : '00000000-0000-0000-0000-000000000000' });
    } else if (user.roles.includes('TELECALLER') && !user.roles.includes('SALES_MANAGER')) {
      scopeFilters.push({ OR: [{ assignedToId: user.userId }, { assignedToId: null }] });
    }

    const andFilters: any[] = [...scopeFilters];

    if (query.stage) andFilters.push({ stage: query.stage });
    if (query.source) andFilters.push({ source: query.source });
    if (query.priority) andFilters.push({ priority: query.priority });
    if (query.productCategoryCode) andFilters.push({ productCategoryCode: query.productCategoryCode });
    if (query.referralAgentId) andFilters.push({ referralAgentId: query.referralAgentId });
    if (query.assignedToId) andFilters.push({ assignedToId: query.assignedToId });
    if (query.search) {
      const s = query.search.trim();
      const leadPhoneOr = buildLeadPhoneOr(s);
      andFilters.push({
        OR: [
          { leadNumber: { contains: s, mode: 'insensitive' } },
          { prospectName: { contains: s, mode: 'insensitive' } },
          ...leadPhoneOr,
          { prospectEmail: { contains: s, mode: 'insensitive' } },
          { requirementSummary: { contains: s, mode: 'insensitive' } },
        ],
      });
    }
    const where: any = { AND: andFilters };
    const scopeWhere: any = { AND: scopeFilters };

    const orderBy: any =
      query.sortBy === 'followUpAsc'
        ? [{ nextFollowUpAt: 'asc' }, { createdAt: 'desc' }]
        : query.sortBy === 'oldest'
          ? [{ createdAt: 'asc' }]
          : [{ createdAt: 'desc' }];

    const [items, total, totalAll, openCount, convertedCount, highPriorityCount] = await Promise.all([
      this.prisma.lead.findMany({
        where,
        include: {
          assignedTo: { select: { id: true, fullName: true, email: true } },
          referralAgent: { select: { id: true, agentCode: true, fullName: true } },
          customer: { select: { id: true, customerCode: true, fullName: true } },
        },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.lead.count({ where }),
      this.prisma.lead.count({ where: scopeWhere }),
      this.prisma.lead.count({
        where: { AND: [...scopeFilters, { stage: { notIn: ['CONVERTED', 'LOST'] } }] },
      }),
      this.prisma.lead.count({
        where: { AND: [...scopeFilters, { stage: 'CONVERTED' }] },
      }),
      this.prisma.lead.count({
        where: {
          AND: [
            ...scopeFilters,
            { priority: { in: ['HIGH', 'URGENT'] }, stage: { notIn: ['CONVERTED', 'LOST'] } },
          ],
        },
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
          openCount,
          convertedCount,
          highPriorityCount,
        },
      },
    };
  }

  async getById(user: AuthUser, id: string) {
    const where: any = { id, organizationId: user.organizationId };
    if (user.roles.includes('REFERRAL_AGENT')) {
      const agent = await this.prisma.referralAgent.findUnique({ where: { userId: user.userId } });
      where.referralAgentId = agent ? agent.id : '00000000-0000-0000-0000-000000000000';
    } else if (user.roles.includes('TELECALLER') && !user.roles.includes('SALES_MANAGER')) {
      where.OR = [{ assignedToId: user.userId }, { assignedToId: null }];
    }
    const lead = await this.prisma.lead.findFirst({
      where,
      include: {
        assignedTo: { select: { id: true, fullName: true, email: true } },
        referralAgent: { select: { id: true, agentCode: true, fullName: true } },
        customer: true,
        activities: { orderBy: { createdAt: 'desc' }, take: 50 },
        callLogs: { orderBy: { createdAt: 'desc' }, take: 25 },
        followUps: { orderBy: { scheduledAt: 'asc' } },
        requests: {
          include: {
            category: true,
            quotations: { include: { provider: true } },
            submissions: { include: { provider: true } },
          },
        },
        insuranceCase: { select: { id: true, caseNumber: true, stage: true } },
      },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    return { ...lead, customer: sanitizeCustomer(lead.customer) };
  }

  async create(user: AuthUser, input: ReturnType<typeof createLeadSchema.parse>, correlationId?: string) {
    const phoneNorm = normalizeIndianPhone(input.prospectPhone);
    const duplicateMatches = await this.prisma.lead.findMany({
      where: {
        organizationId: user.organizationId,
        prospectPhoneNorm: phoneNorm,
        stage: { notIn: ['CONVERTED', 'LOST', 'CANCELLED'] },
      },
      select: { id: true, leadNumber: true, stage: true, prospectName: true },
      take: 5,
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const leadNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-LEAD');
      const initialStage: LeadStage = input.assignedToId ? 'ASSIGNED' : 'NEW';
      const lead = await tx.lead.create({
        data: {
          organizationId: user.organizationId,
          branchId: user.branchId ?? null,
          leadNumber,
          source: input.source,
          priority: input.priority,
          stage: initialStage,
          prospectName: input.prospectName.trim(),
          prospectPhone: input.prospectPhone.trim(),
          prospectPhoneNorm: phoneNorm,
          prospectEmail: input.prospectEmail || null,
          customerId: input.customerId ?? null,
          referralAgentId: input.referralAgentId ?? null,
          assignedToId: input.assignedToId ?? null,
          productCategoryCode: input.productCategoryCode,
          requirementSummary: input.requirementSummary ?? null,
          requirementAttributes: (input.requirementAttributes as any) ?? undefined,
          nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null,
        },
      });

      await tx.leadActivity.create({
        data: {
          leadId: lead.id,
          actorUserId: user.userId,
          activityType: 'LEAD_CREATED',
          summary: `Lead ${leadNumber} created (${input.source})`,
        },
      });

      const category = await tx.insuranceCategory.findUnique({
        where: { code: input.productCategoryCode },
      });
      if (category) {
        const caseNumber = await nextSequenceNumber(tx, user.organizationId, 'INS');
        const insCase = await tx.insuranceCase.create({
          data: {
            caseNumber,
            organizationId: user.organizationId,
            branchId: user.branchId ?? null,
            customerId: input.customerId ?? null,
            originatingLeadId: lead.id,
            referralAgentId: input.referralAgentId ?? null,
            assignedToId: input.assignedToId ?? user.userId,
            categoryId: category.id,
            categoryVersion: category.version,
            stage: 'ENQUIRY',
            priority: input.priority,
            nextAction: 'Initial telephonic contact & requirement discovery',
            nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null,
            remarks: input.requirementSummary ?? null,
          },
        });
        await tx.caseActivity.create({
          data: {
            insuranceCaseId: insCase.id,
            actorUserId: user.userId,
            eventType: 'LEAD_RECEIVED',
            summary: `Lead ${leadNumber} received (${input.source})`,
            toStage: 'ENQUIRY',
            relatedEntity: 'Lead',
            relatedId: lead.id,
          },
        });
      }

      await tx.outboxEvent.create({
        data: {
          eventType: 'LEAD_CREATED',
          aggregateType: 'Lead',
          aggregateId: lead.id,
          idempotencyKey: `LEAD_CREATED:${lead.id}`,
          payload: {
            leadId: lead.id,
            leadNumber: lead.leadNumber,
            organizationId: user.organizationId,
            assignedToId: lead.assignedToId,
            priority: lead.priority,
            prospectName: lead.prospectName,
          },
        },
      });

      return lead;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'LEAD_CREATE',
      entityType: 'Lead',
      entityId: created.id,
      newValues: { leadNumber: created.leadNumber, stage: created.stage },
      correlationId,
    });

    return { lead: created, duplicateWarnings: duplicateMatches };
  }

  async transitionStage(
    user: AuthUser,
    id: string,
    nextStage: LeadStage,
    note?: string,
    lostReason?: string,
    correlationId?: string,
  ) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!lead) throw new NotFoundException('Lead not found');

    const current = lead.stage as LeadStage;
    const allowed = LEAD_STAGE_TRANSITIONS[current] || [];
    if (current !== nextStage && !allowed.includes(nextStage)) {
      throw new BadRequestException(`Invalid stage transition from ${current} to ${nextStage}`);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.lead.update({
        where: { id: lead.id, stage: current, version: lead.version },
        data: {
          stage: nextStage,
          lostReason: nextStage === 'LOST' ? lostReason || note || 'Not specified' : lead.lostReason,
          version: { increment: 1 },
        },
      });
      await tx.leadActivity.create({
        data: {
          leadId: lead.id,
          actorUserId: user.userId,
          activityType: 'STAGE_CHANGE',
          summary: `Stage moved from ${current} to ${nextStage}${note ? ` — ${note}` : ''}`,
        },
      });
      return u;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'LEAD_STAGE_CHANGE',
      entityType: 'Lead',
      entityId: lead.id,
      previousValues: { stage: current },
      newValues: { stage: nextStage, note },
      correlationId,
    });

    return updated;
  }

  async assign(user: AuthUser, id: string, assignedToId: string, correlationId?: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!lead) throw new NotFoundException('Lead not found');

    const nextStage = lead.stage === 'NEW' ? 'ASSIGNED' : lead.stage;
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.lead.update({
        where: { id: lead.id, version: lead.version },
        data: { assignedToId, stage: nextStage, version: { increment: 1 } },
      });
      await tx.leadActivity.create({
        data: {
          leadId: lead.id,
          actorUserId: user.userId,
          activityType: 'ASSIGNED',
          summary: `Lead assigned to user ${assignedToId}`,
        },
      });
      return u;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'LEAD_ASSIGN',
      entityType: 'Lead',
      entityId: lead.id,
      previousValues: { assignedToId: lead.assignedToId },
      newValues: { assignedToId },
      correlationId,
    });
    return updated;
  }

  async convertToCustomerAndRequest(
    user: AuthUser,
    id: string,
    body: {
      customerId?: string;
      asset?: {
        assetType: string;
        displayName: string;
        registrationNumber?: string;
        make?: string;
        model?: string;
        manufacturingYear?: number;
        fuelType?: string;
        propertyAddress?: string;
        propertyType?: string;
        insuredValue?: string;
      };
      previousInsurer?: string;
      previousPolicyNo?: string;
      requestedIdv?: string;
      ncbPercent?: string;
    },
    correlationId?: string,
  ) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!lead) throw new NotFoundException('Lead not found');

    const category = await this.prisma.insuranceCategory.findUnique({
      where: { code: lead.productCategoryCode },
    });
    if (!category) {
      throw new BadRequestException(`Unknown insurance category: ${lead.productCategoryCode}`);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      let customerId = body.customerId || lead.customerId;
      if (!customerId) {
        const customerCode = await nextSequenceNumber(tx, user.organizationId, 'IVY-CUST');
        const createdCustomer = await tx.customer.create({
          data: {
            organizationId: user.organizationId,
            primaryBranchId: lead.branchId,
            referralAgentId: lead.referralAgentId,
            customerCode,
            fullName: lead.prospectName,
            contacts: {
              create: {
                label: 'PRIMARY',
                phone: lead.prospectPhone,
                phoneNormalized: lead.prospectPhoneNorm,
                email: lead.prospectEmail,
                isPrimary: true,
              },
            },
          },
        });
        customerId = createdCustomer.id;
      }

      let assetId: string | null = null;
      if (body.asset) {
        const createdAsset = await tx.insuredAsset.create({
          data: {
            customerId,
            assetType: body.asset.assetType,
            displayName: body.asset.displayName,
            registrationNumber: body.asset.registrationNumber || null,
            registrationNumberNorm: body.asset.registrationNumber
              ? normalizeVehicleNumber(body.asset.registrationNumber)
              : null,
            make: body.asset.make || null,
            model: body.asset.model || null,
            manufacturingYear: body.asset.manufacturingYear ?? null,
            fuelType: body.asset.fuelType || null,
            propertyAddress: body.asset.propertyAddress || null,
            propertyType: body.asset.propertyType || null,
            insuredValue: body.asset.insuredValue ? body.asset.insuredValue : null,
          },
        });
        assetId = createdAsset.id;
      }

      const existingCase = await tx.insuranceCase.findUnique({
        where: { originatingLeadId: lead.id },
      });
      const caseId =
        existingCase?.id ??
        (
          await tx.insuranceCase.create({
            data: {
              caseNumber: await nextSequenceNumber(tx, user.organizationId, 'INS'),
              organizationId: user.organizationId,
              branchId: lead.branchId,
              customerId,
              originatingLeadId: lead.id,
              referralAgentId: lead.referralAgentId,
              assignedToId: lead.assignedToId ?? user.userId,
              categoryId: category.id,
              categoryVersion: category.version,
              primaryAssetId: assetId,
              stage: 'REQUIREMENTS',
              priority: lead.priority,
            },
          })
        ).id;

      if (existingCase) {
        await tx.insuranceCase.update({
          where: { id: existingCase.id },
          data: {
            customerId,
            primaryAssetId: assetId ?? existingCase.primaryAssetId,
            stage: 'REQUIREMENTS',
            nextAction: 'Collect required documents & submit to providers',
          },
        });
      }

      const requestNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-REQ');
      const insuranceRequest = await tx.insuranceRequest.create({
        data: {
          requestNumber,
          insuranceCaseId: caseId,
          leadId: lead.id,
          customerId,
          categoryId: category.id,
          assetId,
          assignedToId: lead.assignedToId ?? user.userId,
          status: 'OPEN',
          previousInsurer: body.previousInsurer || null,
          previousPolicyNo: body.previousPolicyNo || null,
          requestedIdv: body.requestedIdv ? body.requestedIdv : null,
          ncbPercent: body.ncbPercent ? body.ncbPercent : null,
          requirements: (lead.requirementAttributes as any) ?? undefined,
        },
      });

      await tx.caseActivity.create({
        data: {
          insuranceCaseId: caseId,
          actorUserId: user.userId,
          eventType: 'LEAD_CONVERTED',
          summary: `Lead converted to Customer & Insurance Request ${requestNumber}`,
          fromStage: existingCase?.stage || 'ENQUIRY',
          toStage: 'REQUIREMENTS',
          relatedEntity: 'InsuranceRequest',
          relatedId: insuranceRequest.id,
        },
      });

      const updatedLead = await tx.lead.update({
        where: { id: lead.id },
        data: {
          customerId,
          stage: 'CONVERTED',
          convertedAt: new Date(),
          version: { increment: 1 },
        },
      });

      await tx.leadActivity.create({
        data: {
          leadId: lead.id,
          actorUserId: user.userId,
          activityType: 'LEAD_CONVERTED',
          summary: `Converted to Customer & Insurance Request ${requestNumber}`,
        },
      });

      return { lead: updatedLead, customerId, assetId, insuranceRequest };
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'LEAD_CONVERT',
      entityType: 'Lead',
      entityId: lead.id,
      newValues: { customerId: result.customerId, requestNumber: result.insuranceRequest.requestNumber },
      correlationId,
    });

    return result;
  }
}

@Controller('leads')
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) {}

  @RequirePermissions(Permissions.LEADS_READ)
  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() query: Record<string, string>) {
    const result = await this.leadsService.list(user, query);
    return { success: true, data: result.items, meta: result.meta };
  }

  @RequirePermissions(Permissions.LEADS_READ)
  @Get(':id')
  async getById(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const data = await this.leadsService.getById(user, id);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_CREATE)
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(createLeadSchema, body);
    const data = await this.leadsService.create(user, parsed, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_UPDATE)
  @Patch(':id/stage')
  async updateStage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { stage: LeadStage; note?: string; lostReason?: string },
    @Req() req: any,
  ) {
    const data = await this.leadsService.transitionStage(
      user,
      id,
      body.stage,
      body.note,
      body.lostReason,
      req.correlationId,
    );
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_ASSIGN)
  @Patch(':id/assign')
  async assign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { assignedToId: string },
    @Req() req: any,
  ) {
    const data = await this.leadsService.assign(user, id, body.assignedToId, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_CONVERT)
  @Post(':id/convert')
  async convert(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.leadsService.convertToCustomerAndRequest(
      user,
      id,
      body || {},
      req.correlationId,
    );
    return { success: true, data };
  }
}

@Module({
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
