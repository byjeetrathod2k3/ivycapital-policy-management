import fs from 'node:fs';
import path from 'node:path';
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
  Res,
} from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { CacheService } from '../common/cache.service.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { parseWithZod } from '../common/http-helpers.js';
import { Permissions } from '@ivy/permissions';
import { createQuotationSchema } from '@ivy/validation';
import { nextSequenceNumber } from '@ivy/database';
import { formatINR, roundMoney } from '@ivy/utilities';

@Injectable()
export class QuotationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly cache: CacheService,
  ) {}

  async listCategories(includeDisabled = false) {
    const cacheKey = `categories:${includeDisabled ? 'all' : 'enabled'}`;
    const cached = this.cache.get<any[]>(cacheKey);
    if (cached) return cached;
    const rows = await this.prisma.insuranceCategory.findMany({
      where: includeDisabled ? undefined : { isEnabled: true },
      include: {
        products: true,
        parent: { select: { id: true, code: true, name: true } },
        subcategories: { select: { id: true, code: true, name: true, isEnabled: true } },
      },
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
    });
    return this.cache.set(cacheKey, rows, 120_000);
  }

  async createCategory(user: AuthUser, body: any, correlationId?: string) {
    if (!body.code || !body.name) {
      throw new BadRequestException('Category code and name are required');
    }
    const cleanCode = String(body.code).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const existing = await this.prisma.insuranceCategory.findUnique({ where: { code: cleanCode } });
    if (existing) throw new BadRequestException(`Category ${cleanCode} already exists`);

    const created = await this.prisma.insuranceCategory.create({
      data: {
        parentId: body.parentId || null,
        code: cleanCode,
        name: String(body.name).trim(),
        description: body.description || null,
        icon: body.icon || null,
        displayOrder: Number(body.displayOrder || 0),
        isEnabled: body.isEnabled ?? true,
        fieldSchema: body.fieldSchema || [],
        requiredDocTypes: body.requiredDocTypes || [],
        comparisonAttributes: body.comparisonAttributes || ['netPremium', 'totalPolicyAmount'],
        renewalRules: body.renewalRules || {
          defaultMilestones: [45, 30, 15, 7, 1, 0],
          mandatory45DayReminder: true,
        },
        claimTypes: body.claimTypes || ['General Claim'],
        claimDocTypes: body.claimDocTypes || ['KYC_ID', 'CLAIM_EVIDENCE'],
        supportedProviderCodes: body.supportedProviderCodes || [],
      },
      include: { products: true },
    });

    await this.prisma.insuranceProduct.create({
      data: {
        categoryId: created.id,
        code: `${cleanCode}_STANDARD`,
        name: `${created.name} — Standard`,
        description: created.description,
        isActive: true,
      },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'INSURANCE_CATEGORY_CREATE',
      entityType: 'InsuranceCategory',
      entityId: created.id,
      newValues: { code: created.code, name: created.name },
      correlationId,
    });
    this.cache.invalidatePrefix('categories:');
    return created;
  }

  async updateCategory(id: string, body: any) {
    const updated = await this.prisma.insuranceCategory.update({
      where: { id },
      data: {
        parentId: body.parentId !== undefined ? body.parentId || null : undefined,
        name: body.name ?? undefined,
        description: body.description !== undefined ? body.description : undefined,
        icon: body.icon !== undefined ? body.icon : undefined,
        displayOrder: body.displayOrder !== undefined ? Number(body.displayOrder) : undefined,
        isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : undefined,
        fieldSchema: body.fieldSchema ?? undefined,
        requiredDocTypes: body.requiredDocTypes ?? undefined,
        comparisonAttributes: body.comparisonAttributes ?? undefined,
        renewalRules: body.renewalRules ?? undefined,
        claimTypes: body.claimTypes ?? undefined,
        claimDocTypes: body.claimDocTypes ?? undefined,
        supportedProviderCodes: body.supportedProviderCodes ?? undefined,
        version: body.fieldSchema || body.requiredDocTypes ? { increment: 1 } : undefined,
      },
    });
    this.cache.invalidatePrefix('categories:');
    return updated;
  }

  async listRequests(user: AuthUser, status?: string) {
    return this.prisma.insuranceRequest.findMany({
      where: {
        customer: { organizationId: user.organizationId },
        status: status || undefined,
      },
      include: {
        customer: { select: { id: true, customerCode: true, fullName: true } },
        category: true,
        asset: true,
        _count: { select: { submissions: true, quotations: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async createRequest(user: AuthUser, body: any, correlationId?: string) {
    if (!body.customerId || !body.categoryId) {
      throw new BadRequestException('customerId and categoryId are required');
    }
    const reqRecord = await this.prisma.$transaction(async (tx) => {
      const requestNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-REQ');
      return tx.insuranceRequest.create({
        data: {
          requestNumber,
          leadId: body.leadId || null,
          customerId: body.customerId,
          categoryId: body.categoryId,
          productId: body.productId || null,
          assetId: body.assetId || null,
          assignedToId: body.assignedToId || user.userId,
          status: 'OPEN',
          previousInsurer: body.previousInsurer || null,
          previousPolicyNo: body.previousPolicyNo || null,
          requestedIdv: body.requestedIdv ? String(body.requestedIdv) : null,
          ncbPercent: body.ncbPercent ? String(body.ncbPercent) : null,
          requirements: body.requirements ?? undefined,
        },
        include: { customer: true, category: true, asset: true },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'INSURANCE_REQUEST_CREATE',
      entityType: 'InsuranceRequest',
      entityId: reqRecord.id,
      newValues: { requestNumber: reqRecord.requestNumber },
      correlationId,
    });
    return reqRecord;
  }

  async listQuotations(user: AuthUser, requestId?: string) {
    return this.prisma.quotation.findMany({
      where: {
        insuranceRequest: { customer: { organizationId: user.organizationId } },
        insuranceRequestId: requestId || undefined,
      },
      include: {
        provider: true,
        insuranceRequest: {
          include: {
            customer: { select: { id: true, customerCode: true, fullName: true } },
            category: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async createQuotation(
    user: AuthUser,
    input: ReturnType<typeof createQuotationSchema.parse>,
    correlationId?: string,
  ) {
    const reqExists = await this.prisma.insuranceRequest.findFirst({
      where: {
        id: input.insuranceRequestId,
        customer: { organizationId: user.organizationId },
      },
    });
    if (!reqExists) throw new NotFoundException('Insurance request not found');

    const quote = await this.prisma.$transaction(async (tx) => {
      const quotationNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-QUO');
      const created = await tx.quotation.create({
        data: {
          quotationNumber,
          insuranceRequestId: input.insuranceRequestId,
          providerId: input.providerId,
          providerSubmissionId: input.providerSubmissionId ?? null,
          quotationRef: input.quotationRef ?? null,
          productName: input.productName,
          status: 'RECEIVED',
          netPremium: input.netPremium,
          taxAmount: input.taxAmount,
          totalPolicyAmount: input.totalPolicyAmount,
          sumInsured: input.sumInsured ?? null,
          idvAmount: input.idvAmount ?? null,
          deductibleAmount: input.deductibleAmount ?? null,
          validUntil: input.validUntil ? new Date(input.validUntil) : null,
          coverageSummary: (input.coverageSummary as any) ?? undefined,
          addOns: (input.addOns as any) ?? undefined,
          exclusions: (input.exclusions as any) ?? undefined,
          remarks: input.remarks ?? null,
        },
        include: { provider: true },
      });

      if (input.providerSubmissionId) {
        await tx.providerSubmission.update({
          where: { id: input.providerSubmissionId },
          data: { status: 'QUOTED' },
        });
      }
      return created;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'QUOTATION_CREATE',
      entityType: 'Quotation',
      entityId: quote.id,
      newValues: { quotationNumber: quote.quotationNumber, totalPolicyAmount: quote.totalPolicyAmount },
      correlationId,
    });
    return quote;
  }

  async reviseQuotation(user: AuthUser, id: string, body: any, correlationId?: string) {
    const prev = await this.prisma.quotation.findFirst({
      where: { id, insuranceRequest: { customer: { organizationId: user.organizationId } } },
    });
    if (!prev) throw new NotFoundException('Quotation not found');

    const revised = await this.prisma.$transaction(async (tx) => {
      await tx.quotation.update({
        where: { id: prev.id },
        data: { status: 'SUPERSEDED', isSelected: false },
      });
      const quotationNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-QUO');
      return tx.quotation.create({
        data: {
          quotationNumber,
          insuranceRequestId: prev.insuranceRequestId,
          providerId: prev.providerId,
          providerSubmissionId: prev.providerSubmissionId,
          versionNo: prev.versionNo + 1,
          quotationRef: body.quotationRef ?? prev.quotationRef,
          productName: body.productName ?? prev.productName,
          status: 'RECEIVED',
          netPremium: body.netPremium ?? prev.netPremium,
          taxAmount: body.taxAmount ?? prev.taxAmount,
          totalPolicyAmount: body.totalPolicyAmount ?? prev.totalPolicyAmount,
          sumInsured: body.sumInsured ?? prev.sumInsured,
          idvAmount: body.idvAmount ?? prev.idvAmount,
          deductibleAmount: body.deductibleAmount ?? prev.deductibleAmount,
          validUntil: body.validUntil ? new Date(body.validUntil) : prev.validUntil,
          coverageSummary: body.coverageSummary ?? prev.coverageSummary ?? undefined,
          addOns: body.addOns ?? prev.addOns ?? undefined,
          exclusions: body.exclusions ?? prev.exclusions ?? undefined,
          remarks: body.remarks ?? prev.remarks,
        },
        include: { provider: true },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'QUOTATION_REVISE',
      entityType: 'Quotation',
      entityId: revised.id,
      previousValues: { supersededId: prev.id, versionNo: prev.versionNo },
      newValues: { versionNo: revised.versionNo },
      correlationId,
    });

    return revised;
  }

  async compareQuotations(user: AuthUser, requestId: string) {
    const request = await this.prisma.insuranceRequest.findFirst({
      where: { id: requestId, customer: { organizationId: user.organizationId } },
      include: {
        customer: { select: { id: true, customerCode: true, fullName: true } },
        category: true,
        asset: true,
        quotations: {
          where: { status: { not: 'SUPERSEDED' } },
          include: { provider: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!request) throw new NotFoundException('Insurance request not found');
    return request;
  }

  async recordDecision(
    user: AuthUser,
    id: string,
    decision: 'ACCEPTED' | 'REJECTED',
    reason?: string,
    correlationId?: string,
  ) {
    const quote = await this.prisma.quotation.findFirst({
      where: { id, insuranceRequest: { customer: { organizationId: user.organizationId } } },
    });
    if (!quote) throw new NotFoundException('Quotation not found');

    const updated = await this.prisma.$transaction(async (tx) => {
      if (decision === 'ACCEPTED') {
        await tx.quotation.updateMany({
          where: { insuranceRequestId: quote.insuranceRequestId, id: { not: quote.id } },
          data: { isSelected: false },
        });
      }
      const q = await tx.quotation.update({
        where: { id: quote.id },
        data: {
          status: decision,
          isSelected: decision === 'ACCEPTED',
          customerDecisionAt: new Date(),
          decisionReason: reason || null,
        },
      });
      if (decision === 'ACCEPTED') {
        const reqRec = await tx.insuranceRequest.update({
          where: { id: quote.insuranceRequestId },
          data: { status: 'QUOTATION_ACCEPTED' },
        });
        if (reqRec.insuranceCaseId) {
          await tx.insuranceCase.update({
            where: { id: reqRec.insuranceCaseId },
            data: {
              stage: 'CUSTOMER_ACCEPTED',
              nextAction: 'Proceed with billing / payment & insurer policy issuance',
            },
          });
          await tx.caseActivity.create({
            data: {
              insuranceCaseId: reqRec.insuranceCaseId,
              actorUserId: user.userId,
              eventType: 'QUOTATION_ACCEPTED',
              summary: `Customer accepted quotation ${quote.quotationNumber} (${quote.productName})`,
              toStage: 'CUSTOMER_ACCEPTED',
              relatedEntity: 'Quotation',
              relatedId: quote.id,
            },
          });
        }
        // Auto-generate draft separated invoice if customerId exists and no invoice linked yet
        if (reqRec.customerId) {
          const existingInv = await tx.invoice.findFirst({
            where: { organizationId: user.organizationId, quotationId: quote.id },
            select: { id: true },
          });
          if (!existingInv) {
            const invoiceNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-INV');
            const netP = roundMoney(quote.netPremium.toString());
            const taxA = roundMoney(quote.taxAmount.toString());
            const totalP = roundMoney(quote.totalPolicyAmount.toString());
            await tx.invoice.create({
              data: {
                organizationId: user.organizationId,
                insuranceCaseId: reqRec.insuranceCaseId ?? null,
                customerId: reqRec.customerId,
                quotationId: quote.id,
                invoiceNumber,
                status: 'DRAFT',
                invoiceDate: new Date(),
                insurerNetPremium: netP,
                insurerTaxAmount: taxA,
                totalInsurerPolicyAmount: totalP,
                proposalDocCharges: '0.00',
                riskAssessmentCharges: '0.00',
                otherServiceCharges: '0.00',
                companyServiceSubtotal: '0.00',
                companyServiceTaxAmount: '0.00',
                totalAmount: totalP,
                paidAmount: '0.00',
                creditedAmount: '0.00',
                outstandingAmount: totalP,
                notes: `Auto-generated from accepted quotation ${quote.quotationNumber}`,
              },
            });
          }
        }
        await tx.outboxEvent.create({
          data: {
            eventType: 'QUOTATION_ACCEPTED',
            aggregateType: 'Quotation',
            aggregateId: quote.id,
            idempotencyKey: `QUOTATION_ACCEPTED:${quote.id}`,
            payload: {
              quotationId: quote.id,
              insuranceRequestId: quote.insuranceRequestId,
              organizationId: user.organizationId,
            },
          },
        });
      }
      return q;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: `QUOTATION_${decision}`,
      entityType: 'Quotation',
      entityId: quote.id,
      newValues: { decision, reason },
      correlationId,
    });
    return updated;
  }

  async buildComparisonPdf(user: AuthUser, requestId: string): Promise<Buffer> {
    const data = await this.compareQuotations(user, requestId);
    const org = await this.prisma.organization.findUnique({ where: { id: user.organizationId } });

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const logoCandidates = [
        path.resolve(process.cwd(), 'logo.png'),
        path.resolve(process.cwd(), 'apps/web/public/brand/logo.png'),
      ];
      const logoPath = logoCandidates.find((p) => fs.existsSync(p));
      if (logoPath) {
        doc.image(logoPath, { width: 120 });
        doc.moveDown(0.5);
      }
      doc.fontSize(16).fillColor('#1E293B').text(`${org?.name || 'Ivy Capital'} — Quotation Comparison`);
      doc.fontSize(9).fillColor('#64748B').text(org?.tagline || 'Investing in Values with You');
      doc.moveDown();

      doc.fontSize(11).fillColor('#0F172A').text(`Request: ${data.requestNumber}`);
      doc.text(`Customer: ${data.customer.fullName} (${data.customer.customerCode})`);
      doc.text(`Category: ${data.category.name}`);
      if (data.asset) {
        doc.text(`Asset: ${data.asset.displayName} ${data.asset.registrationNumber || ''}`);
      }
      doc.moveDown();

      if (data.quotations.length === 0) {
        doc.text('No quotations recorded for this request.');
      } else {
        for (const q of data.quotations) {
          doc
            .fontSize(11)
            .fillColor('#1D4ED8')
            .text(`${q.provider.name} — ${q.productName} (${q.quotationNumber})`);
          doc
            .fontSize(9.5)
            .fillColor('#0F172A')
            .text(
              `Net Premium: ${formatINR(q.netPremium.toString())} | Tax: ${formatINR(q.taxAmount.toString())} | Total Policy Amount: ${formatINR(q.totalPolicyAmount.toString())}`,
            );
          doc.text(
            `IDV: ${q.idvAmount ? formatINR(q.idvAmount.toString()) : 'N/A'} | Sum Insured: ${q.sumInsured ? formatINR(q.sumInsured.toString()) : 'N/A'} | Deductible: ${q.deductibleAmount ? formatINR(q.deductibleAmount.toString()) : 'N/A'}`,
          );
          if (Array.isArray(q.addOns) && q.addOns.length > 0) {
            doc.text(`Add-ons: ${(q.addOns as string[]).join(', ')}`);
          }
          if (Array.isArray(q.exclusions) && q.exclusions.length > 0) {
            doc.text(`Exclusions: ${(q.exclusions as string[]).join(', ')}`);
          }
          doc.text(`Status: ${q.status}${q.isSelected ? ' (SELECTED)' : ''}`);
          doc.moveDown(0.75);
        }
      }

      doc.end();
    });
  }
}

@Controller()
export class QuotationsController {
  constructor(private readonly quotationsService: QuotationsService) {}

  @RequirePermissions(Permissions.QUOTATIONS_READ)
  @Get('insurance-categories')
  async listCategories(@Query('all') all?: string) {
    const data = await this.quotationsService.listCategories(all === 'true');
    return { success: true, data };
  }

  @RequirePermissions(Permissions.ADMIN_SETTINGS)
  @Post('insurance-categories')
  async createCategory(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    const data = await this.quotationsService.createCategory(user, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.ADMIN_SETTINGS)
  @Patch('insurance-categories/:id')
  async updateCategory(@Param('id') id: string, @Body() body: any) {
    const data = await this.quotationsService.updateCategory(id, body);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.QUOTATIONS_READ)
  @Get('insurance-requests')
  async listRequests(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    const data = await this.quotationsService.listRequests(user, status);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.QUOTATIONS_MANAGE)
  @Post('insurance-requests')
  async createRequest(@CurrentUser() user: AuthUser, @Body() body: any, @Req() req: any) {
    const data = await this.quotationsService.createRequest(user, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.QUOTATIONS_READ)
  @Get('quotations')
  async listQuotations(@CurrentUser() user: AuthUser, @Query('requestId') requestId?: string) {
    const data = await this.quotationsService.listQuotations(user, requestId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.QUOTATIONS_MANAGE)
  @Post('quotations')
  async createQuotation(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(createQuotationSchema, body);
    const data = await this.quotationsService.createQuotation(user, parsed, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.QUOTATIONS_MANAGE)
  @Post('quotations/:id/revise')
  async reviseQuotation(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.quotationsService.reviseQuotation(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.QUOTATIONS_READ)
  @Get('quotations/compare')
  async compare(@CurrentUser() user: AuthUser, @Query('requestId') requestId: string) {
    const data = await this.quotationsService.compareQuotations(user, requestId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.QUOTATIONS_READ)
  @Get('quotations/compare-pdf')
  async comparePdf(
    @CurrentUser() user: AuthUser,
    @Query('requestId') requestId: string,
    @Res() res: any,
  ) {
    const pdf = await this.quotationsService.buildComparisonPdf(user, requestId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="ivy-capital-quote-comparison.pdf"`);
    res.send(pdf);
  }

  @RequirePermissions(Permissions.QUOTATIONS_MANAGE)
  @Post('quotations/:id/decision')
  async decision(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { decision: 'ACCEPTED' | 'REJECTED'; reason?: string },
    @Req() req: any,
  ) {
    const data = await this.quotationsService.recordDecision(
      user,
      id,
      body.decision,
      body.reason,
      req.correlationId,
    );
    return { success: true, data };
  }
}

@Module({
  controllers: [QuotationsController],
  providers: [QuotationsService],
  exports: [QuotationsService],
})
export class QuotationsModule {}
