import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { EncryptionService } from '../common/encryption.service.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { parseWithZod } from '../common/http-helpers.js';
import { buildLeadPhoneOr, buildPhoneContactOr } from '../common/search-utils.js';
import { Permissions } from '@ivy/permissions';
import { logCallSchema, telecallingDraftSchema } from '@ivy/validation';
import { nextSequenceNumber } from '@ivy/database';
import {
  encryptSensitiveValue,
  maskPan,
  normalizeIndianPhone,
  normalizeVehicleNumber,
  sha256Text,
} from '@ivy/utilities';

const completeEntrySchema = z.object({
  phone: z.string().trim().min(7, 'Valid phone number is required'),
  customerId: z.string().uuid().optional().nullable(),
  fullName: z.string().trim().min(2, 'Customer full name is required'),
  email: z.string().trim().email('Invalid email address').optional().or(z.literal('')).nullable(),
  pan: z
    .string()
    .trim()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/i, 'Invalid PAN format (e.g. ABCDE1234F)')
    .optional()
    .or(z.literal(''))
    .nullable(),
  dobSelf: z.string().optional().nullable(),
  addressLine1: z.string().trim().optional().nullable(),
  city: z.string().trim().optional().nullable(),
  state: z.string().trim().optional().nullable(),
  pincode: z.string().trim().optional().nullable(),
  referralAgentId: z.string().uuid().optional().nullable(),
  productCategoryCode: z.string().trim().min(1, 'Insurance category is required'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  source: z
    .enum([
      'DIRECT_ENQUIRY',
      'TELEPHONE',
      'AGENT_REFERRAL',
      'EXISTING_CUSTOMER',
      'RENEWAL_OPPORTUNITY',
      'MANUAL_ENTRY',
      'EXCEL_IMPORT',
      'WEBSITE_ENQUIRY',
    ])
    .default('TELEPHONE'),
  assetId: z.string().uuid().optional().nullable(),
  assetType: z.enum(['VEHICLE', 'PROPERTY', 'HEALTH_GROUP', 'BUSINESS', 'OTHER']).optional().nullable(),
  assetDisplayName: z.string().trim().optional().nullable(),
  registrationNumber: z.string().trim().optional().nullable(),
  make: z.string().trim().optional().nullable(),
  model: z.string().trim().optional().nullable(),
  propertyAddress: z.string().trim().optional().nullable(),
  requirementSummary: z.string().trim().optional().nullable(),
  requirementAttributes: z.record(z.unknown()).optional().default({}),
  outcome: z.string().trim().min(1).default('INTERESTED'),
  notes: z.string().trim().optional().nullable(),
  nextFollowUpAt: z.string().optional().nullable(),
});

@Injectable()
export class TelecallingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
  ) {}

  async getQueue(user: AuthUser) {
    const leads = await this.prisma.lead.findMany({
      where: {
        organizationId: user.organizationId,
        stage: { notIn: ['CONVERTED', 'LOST', 'CANCELLED'] },
        OR: user.roles.some((r) => ['SUPER_ADMIN', 'COMPANY_OWNER', 'BRANCH_MANAGER', 'SALES_MANAGER'].includes(r))
          ? undefined
          : [{ assignedToId: user.userId }, { assignedToId: null }],
      },
      include: {
        customer: { select: { id: true, customerCode: true, fullName: true } },
        referralAgent: { select: { id: true, fullName: true, agentCode: true } },
      },
      orderBy: [{ nextFollowUpAt: 'asc' }, { priority: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });

    const recentCalls = await this.prisma.callLog.findMany({
      where: { actorUserId: user.userId },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });

    const categories = await this.prisma.insuranceCategory.findMany({
      where: { isEnabled: true },
      orderBy: { name: 'asc' },
    });

    const referralAgents = await this.prisma.referralAgent.findMany({
      where: { organizationId: user.organizationId, status: 'ACTIVE' },
      select: { id: true, agentCode: true, fullName: true },
      orderBy: { fullName: 'asc' },
      take: 100,
    });

    return { leads, recentCalls, categories, referralAgents };
  }

  async lookupByPhone(user: AuthUser, rawPhone: string) {
    const cleanDigits = rawPhone.replace(/\D/g, '');
    const tail10 = cleanDigits.length >= 10 ? cleanDigits.slice(-10) : cleanDigits;
    if (!tail10 || tail10.length < 4) {
      return { customers: [], openLeads: [] };
    }

    const contactOr = buildPhoneContactOr(rawPhone);
    const leadPhoneOr = buildLeadPhoneOr(rawPhone);

    const customers = await this.prisma.customer.findMany({
      where: {
        organizationId: user.organizationId,
        mergedIntoId: null,
        status: { not: 'ARCHIVED' },
        contacts: {
          some: {
            OR: contactOr,
          },
        },
      },
      select: {
        id: true,
        customerCode: true,
        fullName: true,
        customerType: true,
        panMasked: true,
        dobSelfMasked: true,
        referralAgent: { select: { id: true, fullName: true } },
        contacts: {
          select: { id: true, phone: true, phoneNormalized: true, email: true, isPrimary: true },
        },
        addresses: {
          select: { id: true, line1: true, city: true, state: true, pincode: true, isPrimary: true },
        },
        assets: {
          select: {
            id: true,
            assetCode: true,
            assetType: true,
            displayName: true,
            registrationNumber: true,
            make: true,
            model: true,
            propertyAddress: true,
          },
        },
        policies: {
          select: {
            id: true,
            policyNumber: true,
            status: true,
            expiryDate: true,
            totalPolicyAmount: true,
            category: { select: { code: true, name: true } },
            provider: { select: { name: true } },
          },
          orderBy: { expiryDate: 'desc' },
          take: 10,
        },
        insuranceCases: {
          select: {
            id: true,
            caseNumber: true,
            stage: true,
            category: { select: { code: true, name: true } },
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
      },
      take: 12,
    });

    const openLeads = await this.prisma.lead.findMany({
      where: {
        organizationId: user.organizationId,
        stage: { notIn: ['CONVERTED', 'LOST', 'CANCELLED'] },
        OR: leadPhoneOr,
      },
      select: {
        id: true,
        leadNumber: true,
        prospectName: true,
        prospectPhone: true,
        stage: true,
        productCategoryCode: true,
      },
      take: 10,
    });

    return { customers, openLeads };
  }

  async completeEntry(
    user: AuthUser,
    input: z.infer<typeof completeEntrySchema>,
    correlationId?: string,
  ) {
    const phoneNorm = normalizeIndianPhone(input.phone) || input.phone.trim();
    const cleanEmail = input.email ? input.email.trim().toLowerCase() : null;
    const cleanPan = input.pan ? input.pan.trim().toUpperCase() : null;
    const cleanReg = input.registrationNumber
      ? input.registrationNumber.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
      : null;

    const category = await this.prisma.insuranceCategory.findUnique({
      where: { code: input.productCategoryCode },
    });
    if (!category) {
      throw new BadRequestException(`Unknown insurance category: ${input.productCategoryCode}`);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Resolve or create Customer (enforce unique normalized phone per org)
      let customerId = input.customerId || null;
      if (customerId) {
        const existingCust = await tx.customer.findFirst({
          where: { id: customerId, organizationId: user.organizationId },
        });
        if (!existingCust) throw new BadRequestException('Selected customer not found in organization');
      } else {
        const existingContact = await tx.customerContact.findFirst({
          where: {
            phoneNormalized: phoneNorm,
            customer: {
              organizationId: user.organizationId,
              mergedIntoId: null,
              status: { not: 'ARCHIVED' },
            },
          },
          select: { customerId: true },
        });
        if (existingContact) {
          customerId = existingContact.customerId;
        }
      }
      if (!customerId) {
        const customerCode = await nextSequenceNumber(tx, user.organizationId, 'IVY-CUST');
        const panEncrypted = cleanPan ? (this.encryption.encrypt(cleanPan) as any) : undefined;
        const createdCust = await tx.customer.create({
          data: {
            organizationId: user.organizationId,
            customerCode,
            fullName: input.fullName.trim(),
            panEncrypted,
            panMasked: cleanPan ? maskPan(cleanPan) : null,
            panHash: cleanPan ? sha256Text(cleanPan) : null,
            dobSelfMasked: input.dobSelf || null,
            contacts: {
              create: {
                label: 'PRIMARY',
                phone: input.phone.trim(),
                phoneNormalized: phoneNorm,
                email: cleanEmail,
                isPrimary: true,
              },
            },
            ...(input.addressLine1
              ? {
                  addresses: {
                    create: {
                      label: 'PRIMARY',
                      line1: input.addressLine1.trim(),
                      city: input.city?.trim() || null,
                      state: input.state?.trim() || null,
                      pincode: input.pincode?.trim() || null,
                      isPrimary: true,
                    },
                  },
                }
              : {}),
          },
        });
        customerId = createdCust.id;
      }

      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });

      // 2. Resolve or create Asset (optional, deduplicated per customer + normalized reg)
      const attrs = (input.requirementAttributes || {}) as Record<string, any>;
      const resolvedReg =
        cleanReg ||
        (typeof attrs.registrationNumber === 'string' && attrs.registrationNumber.trim()
          ? normalizeVehicleNumber(attrs.registrationNumber)
          : null);
      const resolvedMake =
        input.make?.trim() || (typeof attrs.make === 'string' && attrs.make.trim() ? attrs.make.trim() : null);
      const resolvedModel =
        input.model?.trim() || (typeof attrs.model === 'string' && attrs.model.trim() ? attrs.model.trim() : null);
      const resolvedYear = attrs.manufacturingYear ? Number(attrs.manufacturingYear) || null : null;
      const resolvedFuel =
        typeof attrs.fuelType === 'string' && attrs.fuelType.trim() ? attrs.fuelType.trim() : null;
      const resolvedPropAddress =
        input.propertyAddress?.trim() ||
        (typeof attrs.propertyAddress === 'string' && attrs.propertyAddress.trim() ? attrs.propertyAddress.trim() : null) ||
        (typeof attrs.riskAddress === 'string' && attrs.riskAddress.trim() ? attrs.riskAddress.trim() : null);
      const resolvedPropType =
        typeof attrs.propertyType === 'string' && attrs.propertyType.trim() ? attrs.propertyType.trim() : null;
      const resolvedSqFt = attrs.builtUpAreaSqFt ? Number(attrs.builtUpAreaSqFt) || null : null;
      const resolvedDisplayName =
        input.assetDisplayName?.trim() ||
        ([resolvedMake, resolvedModel].filter(Boolean).join(' ') || null) ||
        resolvedReg ||
        resolvedPropAddress ||
        `${category.name} Asset`;

      let assetId = input.assetId || null;
      if (!assetId && (resolvedReg || input.assetDisplayName || resolvedPropAddress || resolvedMake || resolvedModel)) {
        const existingAsset = resolvedReg
          ? await tx.insuredAsset.findFirst({
              where: { customerId, registrationNumberNorm: resolvedReg },
            })
          : null;
        if (existingAsset) {
          await tx.insuredAsset.update({
            where: { id: existingAsset.id },
            data: {
              displayName:
                resolvedMake || resolvedModel ? [resolvedMake, resolvedModel].filter(Boolean).join(' ') : existingAsset.displayName,
              make: resolvedMake ?? existingAsset.make,
              model: resolvedModel ?? existingAsset.model,
              manufacturingYear: resolvedYear ?? existingAsset.manufacturingYear,
              fuelType: resolvedFuel ?? existingAsset.fuelType,
              propertyAddress: resolvedPropAddress ?? existingAsset.propertyAddress,
              propertyType: resolvedPropType ?? existingAsset.propertyType,
              attributes: Object.keys(attrs).length > 0 ? (attrs as any) : existingAsset.attributes,
            },
          });
          assetId = existingAsset.id;
        } else {
          const assetCode = await nextSequenceNumber(tx, user.organizationId, 'AST');
          const createdAsset = await tx.insuredAsset.create({
            data: {
              customerId,
              assetCode,
              assetType: input.assetType || (resolvedPropAddress ? 'PROPERTY' : resolvedReg ? 'VEHICLE' : 'OTHER'),
              displayName: resolvedDisplayName,
              registrationNumber: resolvedReg,
              registrationNumberNorm: resolvedReg,
              make: resolvedMake,
              model: resolvedModel,
              manufacturingYear: resolvedYear,
              fuelType: resolvedFuel,
              propertyAddress: resolvedPropAddress,
              propertyType: resolvedPropType,
              attributes: Object.keys(attrs).length > 0 ? (attrs as any) : undefined,
            },
          });
          assetId = createdAsset.id;
        }
      }

      // 3. Create Lead + Insurance Case
      const leadNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-LEAD');
      const outcomeStageMap: Record<string, string> = {
        NO_ANSWER: 'CONTACT_ATTEMPTED',
        BUSY: 'CONTACT_ATTEMPTED',
        ANSWERED: 'CONTACTED',
        INTERESTED: 'QUALIFIED',
        DOCUMENTS_REQUESTED: 'DOCUMENTS_PENDING',
        QUOTATION_REQUESTED: 'QUOTATION_IN_PROGRESS',
        NOT_INTERESTED: 'LOST',
        DO_NOT_CONTACT: 'CANCELLED',
      };
      const leadStage = (outcomeStageMap[input.outcome] || 'CONTACTED') as any;

      const lead = await tx.lead.create({
        data: {
          organizationId: user.organizationId,
          branchId: user.branchId ?? null,
          customerId,
          referralAgentId: input.referralAgentId ?? null,
          assignedToId: user.userId,
          leadNumber,
          source: input.source,
          priority: input.priority,
          stage: leadStage,
          prospectName: customer.fullName,
          prospectPhone: input.phone.trim(),
          prospectPhoneNorm: phoneNorm,
          prospectEmail: cleanEmail,
          productCategoryCode: input.productCategoryCode,
          requirementSummary: input.requirementSummary?.trim() || null,
          requirementAttributes: input.requirementAttributes as any,
          nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null,
        },
      });

      const caseNumber = await nextSequenceNumber(tx, user.organizationId, 'INS');
      const insuranceCase = await tx.insuranceCase.create({
        data: {
          organizationId: user.organizationId,
          branchId: user.branchId ?? null,
          caseNumber,
          customerId,
          originatingLeadId: lead.id,
          referralAgentId: input.referralAgentId ?? null,
          assignedToId: user.userId,
          categoryId: category.id,
          primaryAssetId: assetId,
          stage: 'REQUIREMENTS',
          priority: input.priority,
          nextAction: input.outcome,
          remarks: input.requirementSummary?.trim() || null,
          nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null,
          activities: {
            create: {
              actorUserId: user.userId,
              eventType: 'CASE_CREATED_TELECALLING',
              summary: `Case created from one-page telecalling intake (${input.outcome})`,
              relatedEntity: 'Lead',
              relatedId: lead.id,
            },
          },
        },
      });

      // 3b. Persist Telecalling dynamic requirements into InsuranceRequest
      const reqNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-REQ');
      await tx.insuranceRequest.create({
        data: {
          requestNumber: reqNumber,
          insuranceCaseId: insuranceCase.id,
          customerId,
          leadId: lead.id,
          categoryId: category.id,
          assetId,
          assignedToId: user.userId,
          status: 'OPEN',
          requestedIdv: attrs.requestedIdv ? Number(attrs.requestedIdv) || undefined : undefined,
          ncbPercent:
            attrs.ncbPercent !== undefined && attrs.ncbPercent !== ''
              ? Number(attrs.ncbPercent)
              : undefined,
          requirements: Object.keys(attrs).length > 0 ? (attrs as any) : {},
        },
      });

      // 4. Log Call + FollowUp/WorkTask
      const callLog = await tx.callLog.create({
        data: {
          leadId: lead.id,
          customerId,
          insuranceCaseId: insuranceCase.id,
          actorUserId: user.userId,
          phoneDialed: input.phone.trim(),
          outcome: input.outcome,
          notes: input.notes?.trim() || null,
        },
      });

      if (input.nextFollowUpAt) {
        const followUpDate = new Date(input.nextFollowUpAt);
        await tx.followUp.create({
          data: {
            leadId: lead.id,
            customerId,
            assignedToId: user.userId,
            scheduledAt: followUpDate,
            notes: input.notes?.trim() || `Follow-up (${input.outcome})`,
          },
        });
        const taskNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-TSK');
        await tx.workTask.create({
          data: {
            taskNumber,
            branchId: user.branchId ?? null,
            assignedToId: user.userId,
            title: `Follow-up: ${customer.fullName} (${input.phone.trim()})`,
            description: input.notes?.trim() || `Case ${caseNumber} • ${input.outcome}`,
            taskType: 'CALLBACK',
            priority: input.priority,
            dueAt: followUpDate,
            leadId: lead.id,
            customerId,
          },
        });
      }

      return { customer, assetId, lead, insuranceCase, callLog };
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'TELECALL_COMPLETE_ENTRY',
      entityType: 'InsuranceCase',
      entityId: result.insuranceCase.id,
      newValues: {
        caseNumber: result.insuranceCase.caseNumber,
        customerCode: result.customer.customerCode,
        leadNumber: result.lead.leadNumber,
      },
      correlationId,
    });

    return result;
  }

  async getDraft(user: AuthUser, leadId?: string) {
    const draft = await this.prisma.telecallingDraft.findFirst({
      where: { userId: user.userId, leadId: leadId ?? null },
    });
    return draft;
  }

  async saveDraft(user: AuthUser, input: ReturnType<typeof telecallingDraftSchema.parse>) {
    const existing = await this.prisma.telecallingDraft.findFirst({
      where: { userId: user.userId, leadId: input.leadId ?? null },
    });
    if (existing) {
      return this.prisma.telecallingDraft.update({
        where: { id: existing.id },
        data: {
          customerId: input.customerId ?? existing.customerId,
          payload: input.payload as any,
        },
      });
    }
    return this.prisma.telecallingDraft.create({
      data: {
        userId: user.userId,
        leadId: input.leadId ?? null,
        customerId: input.customerId ?? null,
        payload: input.payload as any,
      },
    });
  }

  async logCall(
    user: AuthUser,
    input: ReturnType<typeof logCallSchema.parse>,
    correlationId?: string,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const callLog = await tx.callLog.create({
        data: {
          leadId: input.leadId ?? null,
          customerId: input.customerId ?? null,
          actorUserId: user.userId,
          phoneDialed: input.phoneDialed,
          outcome: input.outcome,
          durationSeconds: input.durationSeconds ?? null,
          notes: input.notes ?? null,
        },
      });

      if (input.leadId) {
        const outcomeStageMap: Record<string, string | undefined> = {
          NO_ANSWER: 'CONTACT_ATTEMPTED',
          BUSY: 'CONTACT_ATTEMPTED',
          ANSWERED: 'CONTACTED',
          INTERESTED: 'QUALIFIED',
          DOCUMENTS_REQUESTED: 'DOCUMENTS_PENDING',
          QUOTATION_REQUESTED: 'QUOTATION_IN_PROGRESS',
          NOT_INTERESTED: 'LOST',
          DO_NOT_CONTACT: 'CANCELLED',
        };
        const nextStage = outcomeStageMap[input.outcome];

        await tx.lead.update({
          where: { id: input.leadId },
          data: {
            stage: nextStage ?? undefined,
            assignedToId: input.assignToId ?? undefined,
            nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : undefined,
          },
        });

        await tx.leadActivity.create({
          data: {
            leadId: input.leadId,
            actorUserId: user.userId,
            activityType: 'CALL_LOGGED',
            summary: `Call (${input.outcome})${input.notes ? `: ${input.notes}` : ''}`,
          },
        });
      }

      if (input.nextFollowUpAt) {
        const followUpDate = new Date(input.nextFollowUpAt);
        await tx.followUp.create({
          data: {
            leadId: input.leadId ?? null,
            customerId: input.customerId ?? null,
            assignedToId: input.assignToId ?? user.userId,
            scheduledAt: followUpDate,
            notes: input.notes ?? `Follow-up from call outcome: ${input.outcome}`,
          },
        });
        const taskNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-TSK');
        await tx.workTask.create({
          data: {
            taskNumber,
            branchId: user.branchId ?? null,
            assignedToId: input.assignToId ?? user.userId,
            title: `Callback / Follow-up (${input.phoneDialed})`,
            description: input.notes ?? `Outcome: ${input.outcome}`,
            taskType: 'CALLBACK',
            priority: 'MEDIUM',
            dueAt: followUpDate,
            leadId: input.leadId ?? null,
            customerId: input.customerId ?? null,
          },
        });
      }

      return callLog;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'TELECALL_LOG',
      entityType: 'CallLog',
      entityId: result.id,
      newValues: { outcome: result.outcome, leadId: result.leadId },
      correlationId,
    });

    return result;
  }
}

@Controller('telecalling')
export class TelecallingController {
  constructor(private readonly telecallingService: TelecallingService) {}

  @RequirePermissions(Permissions.TELECALLING_USE)
  @Get('queue')
  async getQueue(@CurrentUser() user: AuthUser) {
    const data = await this.telecallingService.getQueue(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.TELECALLING_USE)
  @Get('lookup-phone')
  async lookupPhone(@CurrentUser() user: AuthUser, @Query('phone') phone = '') {
    const data = await this.telecallingService.lookupByPhone(user, phone);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.TELECALLING_USE)
  @Post('complete-entry')
  async completeEntry(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(completeEntrySchema, body);
    const data = await this.telecallingService.completeEntry(user, parsed, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.TELECALLING_USE)
  @Get('draft')
  async getDraft(@CurrentUser() user: AuthUser, @Query('leadId') leadId?: string) {
    const data = await this.telecallingService.getDraft(user, leadId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.TELECALLING_USE)
  @Put('draft')
  async saveDraft(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const parsed = parseWithZod(telecallingDraftSchema, body);
    const data = await this.telecallingService.saveDraft(user, parsed);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.TELECALLING_USE)
  @Post('call-logs')
  async logCall(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(logCallSchema, body);
    const data = await this.telecallingService.logCall(user, parsed, req.correlationId);
    return { success: true, data };
  }
}

@Module({
  controllers: [TelecallingController],
  providers: [TelecallingService],
})
export class TelecallingModule {}
