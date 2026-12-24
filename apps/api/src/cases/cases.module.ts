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
import { buildLeadPhoneOr, buildPhoneContactOr, extractSearchVariants } from '../common/search-utils.js';
import { Permissions, hasPermission } from '@ivy/permissions';
import { nextSequenceNumber, nextShortRef } from '@ivy/database';
import { normalizeVehicleNumber } from '@ivy/utilities';

@Injectable()
export class CasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthUser,
    query: { stage?: string; categoryId?: string; assignedToId?: string; search?: string },
  ) {
    const where: any = { organizationId: user.organizationId };
    if (query.stage) where.stage = query.stage;
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.assignedToId) where.assignedToId = query.assignedToId;

    if (user.recordScope === 'ASSIGNED' || user.recordScope === 'OWN') {
      where.OR = [{ assignedToId: user.userId }, { assignedToId: null }];
    }

    if (query.search) {
      const { text: s, alnum } = extractSearchVariants(query.search);
      const contactOr = buildPhoneContactOr(query.search);
      const leadPhoneOr = buildLeadPhoneOr(query.search);
      where.AND = [
        {
          OR: [
            { caseNumber: { contains: s, mode: 'insensitive' } },
            { customer: { fullName: { contains: s, mode: 'insensitive' } } },
            { customer: { customerCode: { contains: s, mode: 'insensitive' } } },
            { customer: { contacts: { some: { OR: contactOr } } } },
            { originatingLead: { leadNumber: { contains: s, mode: 'insensitive' } } },
            { originatingLead: { prospectName: { contains: s, mode: 'insensitive' } } },
            { originatingLead: { OR: leadPhoneOr } },
            { primaryAsset: { registrationNumber: { contains: s, mode: 'insensitive' } } },
            ...(alnum.length >= 4
              ? [{ primaryAsset: { registrationNumber: { contains: alnum, mode: 'insensitive' as const } } }]
              : []),
            { policies: { some: { policyNumber: { contains: s, mode: 'insensitive' } } } },
          ],
        },
      ];
    }

    return this.prisma.insuranceCase.findMany({
      where,
      include: {
        customer: { select: { id: true, customerCode: true, fullName: true } },
        category: { select: { id: true, code: true, name: true } },
        primaryAsset: { select: { id: true, displayName: true, registrationNumber: true } },
        assignedTo: { select: { id: true, fullName: true } },
        referralAgent: { select: { id: true, agentCode: true, fullName: true } },
        originatingLead: { select: { id: true, leadNumber: true, prospectName: true, prospectPhone: true } },
        _count: {
          select: {
            requests: true,
            policies: true,
            claims: true,
            invoices: true,
            documentLinks: true,
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
      take: 150,
    });
  }

  async getCase360(user: AuthUser, id: string) {
    const where: any = { id, organizationId: user.organizationId };
    if (user.recordScope === 'ASSIGNED' || user.recordScope === 'OWN') {
      where.OR = [{ assignedToId: user.userId }, { assignedToId: null }];
    }
    const c = await this.prisma.insuranceCase.findFirst({
      where,
      include: {
        customer: {
          include: {
            contacts: true,
            addresses: true,
            assets: true,
          },
        },
        originatingLead: true,
        referralAgent: true,
        assignedTo: { select: { id: true, fullName: true, email: true } },
        category: true,
        primaryAsset: true,
        requests: {
          include: {
            category: true,
            asset: true,
            submissions: { include: { provider: true }, orderBy: { createdAt: 'desc' } },
            quotations: { include: { provider: true }, orderBy: { createdAt: 'desc' } },
          },
          orderBy: { createdAt: 'desc' },
        },
        policies: {
          include: {
            provider: true,
            asset: true,
            policyAssets: { include: { asset: true } },
            endorsements: true,
            dispatches: true,
            renewalCase: { include: { milestones: { orderBy: { daysBeforeExpiry: 'desc' } } } },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
        invoices: {
          include: { lineItems: true, payments: true, creditNotes: true },
          orderBy: { invoiceDate: 'desc' },
          take: 50,
        },
        claims: {
          include: { policy: true, statusHistory: { orderBy: { createdAt: 'desc' }, take: 20 } },
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
        callLogs: { orderBy: { createdAt: 'desc' }, take: 50 },
        followUps: { orderBy: { scheduledAt: 'asc' }, take: 50 },
        tasks: { orderBy: { createdAt: 'desc' }, take: 50 },
        documentLinks: {
          where: {
            document: { status: { not: 'ARCHIVED' } },
          },
          include: {
            document: {
              select: {
                id: true,
                documentNumber: true,
                title: true,
                category: true,
                originalFileName: true,
                mimeType: true,
                sizeBytes: true,
                status: true,
                verifiedAt: true,
                expiresAt: true,
                createdAt: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
        activities: { orderBy: { createdAt: 'desc' }, take: 100 },
      },
    });

    if (!c) throw new NotFoundException('Insurance case not found');

    // Sanitize sensitive encrypted blobs from customer
    if (c.customer) {
      const cust: any = c.customer;
      delete cust.panEncrypted;
      delete cust.dobSelfEncrypted;
      delete cust.panHash;
    }

    // Compute document checklist status against category.requiredDocTypes
    const requiredDocTypes = Array.isArray(c.category.requiredDocTypes)
      ? (c.category.requiredDocTypes as string[])
      : [];
    const linkedDocs = c.documentLinks.map((dl) => dl.document);
    const checklist = requiredDocTypes.map((docType) => {
      const matched = linkedDocs.find((d) => d.category === docType);
      return {
        docType,
        status: matched ? matched.status : 'MISSING',
        documentId: matched?.id ?? null,
        documentNumber: matched?.documentNumber ?? null,
        title: matched?.title ?? null,
      };
    });

    const canViewActivity = hasPermission(user.permissions, Permissions.CASES_ACTIVITY_READ);
    return {
      ...c,
      activities: canViewActivity ? c.activities : [],
      documentChecklist: checklist,
    };
  }

  async create(
    user: AuthUser,
    body: {
      customerId?: string;
      categoryId: string;
      primaryAssetId?: string;
      referralAgentId?: string;
      assignedToId?: string;
      priority?: string;
      nextAction?: string;
      nextFollowUpAt?: string;
      remarks?: string;
      requirements?: Record<string, unknown>;
    },
    correlationId?: string,
  ) {
    if (!body.categoryId) throw new BadRequestException('categoryId is required');
    const category = await this.prisma.insuranceCategory.findUnique({
      where: { id: body.categoryId },
    });
    if (!category) throw new NotFoundException('Insurance category not found');

    const created = await this.prisma.$transaction(async (tx) => {
      const caseNumber = await nextSequenceNumber(tx, user.organizationId, 'INS');
      const insCase = await tx.insuranceCase.create({
        data: {
          caseNumber,
          organizationId: user.organizationId,
          branchId: user.branchId ?? null,
          customerId: body.customerId || null,
          referralAgentId: body.referralAgentId || null,
          assignedToId: body.assignedToId || user.userId,
          categoryId: category.id,
          categoryVersion: category.version,
          primaryAssetId: body.primaryAssetId || null,
          stage: 'ENQUIRY',
          priority: body.priority || 'MEDIUM',
          nextAction: body.nextAction || 'Collect customer requirements & documents',
          nextFollowUpAt: body.nextFollowUpAt ? new Date(body.nextFollowUpAt) : null,
          remarks: body.remarks || null,
        },
        include: { customer: true, category: true },
      });

      if (body.customerId) {
        const requestNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-REQ');
        await tx.insuranceRequest.create({
          data: {
            requestNumber,
            insuranceCaseId: insCase.id,
            customerId: body.customerId,
            categoryId: category.id,
            assetId: body.primaryAssetId || null,
            assignedToId: insCase.assignedToId,
            status: 'OPEN',
            requirements: (body.requirements as any) ?? undefined,
          },
        });
      }

      await tx.caseActivity.create({
        data: {
          insuranceCaseId: insCase.id,
          actorUserId: user.userId,
          eventType: 'CASE_CREATED',
          summary: `Insurance Case ${caseNumber} opened for ${category.name}`,
          toStage: 'ENQUIRY',
        },
      });

      return insCase;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CASE_CREATE',
      entityType: 'InsuranceCase',
      entityId: created.id,
      newValues: { caseNumber: created.caseNumber },
      correlationId,
    });

    return created;
  }

  async updateCase(user: AuthUser, id: string, body: any, correlationId?: string) {
    const existing = await this.prisma.insuranceCase.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!existing) throw new NotFoundException('Insurance case not found');

    const ALLOWED_CASE_STAGES = [
      'ENQUIRY',
      'QUALIFIED',
      'QUOTATION_IN_PROGRESS',
      'QUOTATION_SHARED',
      'CUSTOMER_ACCEPTED',
      'DOCUMENTS_PENDING',
      'ISSUANCE_IN_PROGRESS',
      'POLICY_ISSUED',
      'ACTIVE',
      'LOST',
      'CANCELLED',
    ];
    if (body.stage && !ALLOWED_CASE_STAGES.includes(body.stage)) {
      throw new BadRequestException(`Invalid case stage: ${body.stage}`);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const c = await tx.insuranceCase.update({
        where: { id, version: existing.version },
        data: {
          stage: body.stage ?? undefined,
          priority: body.priority ?? undefined,
          assignedToId: body.assignedToId !== undefined ? body.assignedToId : undefined,
          customerId: body.customerId !== undefined ? body.customerId : undefined,
          primaryAssetId: body.primaryAssetId !== undefined ? body.primaryAssetId : undefined,
          nextAction: body.nextAction !== undefined ? body.nextAction : undefined,
          nextFollowUpAt: body.nextFollowUpAt ? new Date(body.nextFollowUpAt) : undefined,
          remarks: body.remarks !== undefined ? body.remarks : undefined,
          version: { increment: 1 },
        },
      });

      await tx.caseActivity.create({
        data: {
          insuranceCaseId: id,
          actorUserId: user.userId,
          eventType: body.stage && body.stage !== existing.stage ? 'STAGE_CHANGED' : 'CASE_UPDATED',
          summary:
            body.stage && body.stage !== existing.stage
              ? `Case stage updated from ${existing.stage} to ${body.stage}`
              : 'Case details updated',
          fromStage: existing.stage,
          toStage: body.stage || existing.stage,
          metadata: body,
        },
      });

      return c;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CASE_UPDATE',
      entityType: 'InsuranceCase',
      entityId: id,
      newValues: { stage: updated.stage, priority: updated.priority },
      correlationId,
    });
    return updated;
  }

  async saveRequirements(
    user: AuthUser,
    caseId: string,
    requirements: Record<string, unknown>,
    correlationId?: string,
    assetId?: string,
  ) {
    const insCase = await this.prisma.insuranceCase.findFirst({
      where: { id: caseId, organizationId: user.organizationId },
      include: { category: true, requests: true },
    });
    if (!insCase) throw new NotFoundException('Insurance case not found');

    // Validate required fields from category.fieldSchema
    const schema = Array.isArray(insCase.category.fieldSchema)
      ? (insCase.category.fieldSchema as Array<{ key: string; label: string; required?: boolean }>)
      : [];
    const missing = schema
      .filter((f) => f.required && (requirements[f.key] === undefined || requirements[f.key] === ''))
      .map((f) => f.label);
    if (missing.length > 0) {
      throw new BadRequestException(`Missing required fields: ${missing.join(', ')}`);
    }

    const regRaw = typeof requirements.registrationNumber === 'string' ? requirements.registrationNumber.trim() : '';
    const regNorm = regRaw ? normalizeVehicleNumber(regRaw) : '';
    const makeVal = typeof requirements.make === 'string' && requirements.make.trim() ? requirements.make.trim() : undefined;
    const modelVal = typeof requirements.model === 'string' && requirements.model.trim() ? requirements.model.trim() : undefined;
    const mfgYearVal = requirements.manufacturingYear ? Number(requirements.manufacturingYear) || undefined : undefined;
    const fuelVal = typeof requirements.fuelType === 'string' && requirements.fuelType.trim() ? requirements.fuelType.trim() : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      let resolvedAssetId: string | null = assetId || insCase.primaryAssetId || null;

      if (resolvedAssetId && insCase.customerId) {
        const linkedAsset = await tx.insuredAsset.findFirst({
          where: { id: resolvedAssetId, customerId: insCase.customerId },
        });
        if (linkedAsset) {
          await tx.insuredAsset.update({
            where: { id: linkedAsset.id },
            data: {
              registrationNumber: regNorm || linkedAsset.registrationNumber,
              registrationNumberNorm: regNorm || linkedAsset.registrationNumberNorm,
              make: makeVal ?? linkedAsset.make,
              model: modelVal ?? linkedAsset.model,
              manufacturingYear: mfgYearVal ?? linkedAsset.manufacturingYear,
              fuelType: fuelVal ?? linkedAsset.fuelType,
              displayName:
                makeVal && modelVal
                  ? `${makeVal} ${modelVal}${regNorm ? ` (${regNorm})` : ''}`
                  : linkedAsset.displayName,
            },
          });
        } else {
          resolvedAssetId = null;
        }
      } else if (!resolvedAssetId && insCase.customerId && regNorm) {
        const existingAsset = await tx.insuredAsset.findFirst({
          where: { customerId: insCase.customerId, registrationNumberNorm: regNorm },
        });
        if (existingAsset) {
          resolvedAssetId = existingAsset.id;
        } else {
          const assetCode = await nextShortRef(tx, user.organizationId, 'AST');
          const createdAsset = await tx.insuredAsset.create({
            data: {
              assetCode,
              customerId: insCase.customerId,
              assetType: 'VEHICLE',
              displayName: makeVal && modelVal ? `${makeVal} ${modelVal} (${regNorm})` : regNorm,
              registrationNumber: regNorm,
              registrationNumberNorm: regNorm,
              make: makeVal,
              model: modelVal,
              manufacturingYear: mfgYearVal,
              fuelType: fuelVal,
            },
          });
          resolvedAssetId = createdAsset.id;
        }
      }

      if (resolvedAssetId !== insCase.primaryAssetId) {
        await tx.insuranceCase.update({
          where: { id: insCase.id },
          data: { primaryAssetId: resolvedAssetId },
        });
      }

      let reqRecord = insCase.requests[0];
      if (reqRecord) {
        reqRecord = await tx.insuranceRequest.update({
          where: { id: reqRecord.id },
          data: {
            requirements: requirements as any,
            assetId: resolvedAssetId ?? reqRecord.assetId,
          },
        });
      } else if (insCase.customerId) {
        const requestNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-REQ');
        reqRecord = await tx.insuranceRequest.create({
          data: {
            requestNumber,
            insuranceCaseId: insCase.id,
            customerId: insCase.customerId,
            categoryId: insCase.categoryId,
            assetId: resolvedAssetId,
            assignedToId: insCase.assignedToId,
            status: 'OPEN',
            requirements: requirements as any,
          },
        });
      }

      await tx.caseActivity.create({
        data: {
          insuranceCaseId: insCase.id,
          actorUserId: user.userId,
          eventType: 'REQUIREMENTS_SAVED',
          summary: `Updated ${insCase.category.name} requirement fields`,
          relatedEntity: 'InsuranceRequest',
          relatedId: reqRecord?.id,
        },
      });
      return reqRecord;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CASE_REQUIREMENTS_SAVE',
      entityType: 'InsuranceCase',
      entityId: caseId,
      correlationId,
    });
    return updated;
  }

  async addFollowUp(
    user: AuthUser,
    caseId: string,
    body: { scheduledAt: string; followUpType?: string; notes?: string },
  ) {
    const insCase = await this.prisma.insuranceCase.findFirst({
      where: { id: caseId, organizationId: user.organizationId },
    });
    if (!insCase) throw new NotFoundException('Insurance case not found');

    return this.prisma.$transaction(async (tx) => {
      const followUpNumber = await nextShortRef(tx, user.organizationId, 'FUP');
      const fu = await tx.followUp.create({
        data: {
          followUpNumber,
          insuranceCaseId: insCase.id,
          leadId: insCase.originatingLeadId,
          customerId: insCase.customerId,
          assignedToId: insCase.assignedToId || user.userId,
          followUpType: body.followUpType || 'CALL',
          scheduledAt: new Date(body.scheduledAt),
          notes: body.notes || null,
        },
      });

      const taskNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-TSK');
      await tx.workTask.create({
        data: {
          taskNumber,
          branchId: insCase.branchId,
          assignedToId: insCase.assignedToId || user.userId,
          title: `Follow-up ${followUpNumber}: ${insCase.caseNumber}`,
          description: body.notes || `Scheduled ${body.followUpType || 'CALL'} follow-up`,
          taskType: 'CASE_FOLLOWUP',
          priority: insCase.priority,
          dueAt: new Date(body.scheduledAt),
          insuranceCaseId: insCase.id,
          customerId: insCase.customerId,
        },
      });

      await tx.insuranceCase.update({
        where: { id: insCase.id },
        data: { nextFollowUpAt: new Date(body.scheduledAt) },
      });

      await tx.caseActivity.create({
        data: {
          insuranceCaseId: insCase.id,
          actorUserId: user.userId,
          eventType: 'FOLLOWUP_SCHEDULED',
          summary: `Scheduled ${body.followUpType || 'CALL'} follow-up (${followUpNumber})`,
          relatedEntity: 'FollowUp',
          relatedId: fu.id,
        },
      });

      return fu;
    });
  }
}

@Controller('cases')
export class CasesController {
  constructor(private readonly casesService: CasesService) {}

  @RequirePermissions(Permissions.QUOTATIONS_READ)
  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() query: Record<string, string>) {
    return { success: true, data: await this.casesService.list(user, query) };
  }

  @RequirePermissions(Permissions.QUOTATIONS_READ)
  @Get(':id')
  async getById(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, data: await this.casesService.getCase360(user, id) };
  }

  @RequirePermissions(Permissions.QUOTATIONS_MANAGE)
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    return {
      success: true,
      data: await this.casesService.create(user, body, req.correlationId),
    };
  }

  @RequirePermissions(Permissions.QUOTATIONS_MANAGE)
  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    return {
      success: true,
      data: await this.casesService.updateCase(user, id, body, req.correlationId),
    };
  }

  @RequirePermissions(Permissions.QUOTATIONS_MANAGE)
  @Post(':id/requirements')
  async saveRequirements(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { requirements: Record<string, unknown>; assetId?: string },
    @Req() req: any,
  ) {
    return {
      success: true,
      data: await this.casesService.saveRequirements(
        user,
        id,
        body?.requirements || {},
        req.correlationId,
        body?.assetId,
      ),
    };
  }

  @RequirePermissions(Permissions.QUOTATIONS_READ)
  @Post(':id/follow-ups')
  async addFollowUp(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: any) {
    return { success: true, data: await this.casesService.addFollowUp(user, id, body) };
  }
}

@Module({
  controllers: [CasesController],
  providers: [CasesService],
  exports: [CasesService],
})
export class CasesModule {}
