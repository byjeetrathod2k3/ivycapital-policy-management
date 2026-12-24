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
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { EncryptionService } from '../common/encryption.service.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { parseWithZod, sanitizeCustomer } from '../common/http-helpers.js';
import { Permissions } from '@ivy/permissions';
import { createInvoiceSchema, recordPaymentSchema } from '@ivy/validation';
import {
  addMoney,
  calculateOutstandingBalance,
  calculateSeparatedInvoiceTotals,
  formatDateIST,
  formatINR,
  roundMoney,
  toCsvRow,
  toDecimal,
} from '@ivy/utilities';
import { nextSequenceNumber } from '@ivy/database';
import {
  renderServiceInvoicePdfBuffer,
  type InvoiceCompanyProfile,
} from './invoice-pdf.js';

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
  ) {}

  async listInvoices(user: AuthUser, status?: string) {
    return this.prisma.invoice.findMany({
      where: {
        organizationId: user.organizationId,
        status: status || undefined,
      },
      include: {
        customer: { select: { id: true, customerCode: true, fullName: true } },
        policy: { select: { id: true, policyNumber: true } },
        payments: {
          include: {
            documentLinks: {
              include: {
                document: {
                  select: {
                    id: true,
                    documentNumber: true,
                    title: true,
                    originalFileName: true,
                    mimeType: true,
                    sizeBytes: true,
                    status: true,
                  },
                },
              },
            },
          },
          orderBy: { receivedDate: 'desc' },
        },
        creditNotes: true,
      },
      orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
  }

  async getInvoice(user: AuthUser, id: string) {
    const inv = await this.prisma.invoice.findFirst({
      where: { id, organizationId: user.organizationId },
      include: {
        customer: { include: { contacts: true, addresses: true } },
        policy: { include: { provider: true } },
        lineItems: true,
        payments: {
          include: {
            documentLinks: {
              include: {
                document: {
                  select: {
                    id: true,
                    documentNumber: true,
                    title: true,
                    originalFileName: true,
                    mimeType: true,
                    sizeBytes: true,
                    status: true,
                  },
                },
              },
            },
          },
          orderBy: { receivedDate: 'desc' },
        },
        creditNotes: true,
      },
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    return { ...inv, customer: sanitizeCustomer(inv.customer) };
  }

  async createInvoice(
    user: AuthUser,
    input: ReturnType<typeof createInvoiceSchema.parse>,
    correlationId?: string,
  ) {
    const calc = calculateSeparatedInvoiceTotals({
      insurerNetPremium: input.insurerNetPremium,
      insurerTaxRatePercent: input.insurerTaxRatePercent,
      proposalDocCharges: input.proposalDocCharges,
      riskAssessmentCharges: input.riskAssessmentCharges,
      otherServiceCharges: input.otherServiceCharges,
      companyServiceTaxRatePercent: input.companyServiceTaxRatePercent,
      includeInsurerTotalInCompanyInvoice: input.includeInsurerTotalInCompanyInvoice,
    });

    const lineItems: Array<{
      category: string;
      description: string;
      unitAmount: string;
      taxRate: string;
      taxAmount: string;
      lineTotal: string;
    }> = [];

    if (input.includeInsurerTotalInCompanyInvoice && toDecimal(calc.insurerNetPremium).gt(0)) {
      lineItems.push({
        category: 'INSURER_PREMIUM',
        description: 'Insurer Net Insurance Premium (Pass-through)',
        unitAmount: calc.insurerNetPremium,
        taxRate: roundMoney(input.insurerTaxRatePercent),
        taxAmount: calc.insurerTaxAmount,
        lineTotal: calc.totalInsurerPolicyAmount,
      });
    }
    if (toDecimal(input.proposalDocCharges).gt(0)) {
      lineItems.push({
        category: 'PROPOSAL_DOC_CHARGES',
        description: 'Proposal & Documentation Charges',
        unitAmount: roundMoney(input.proposalDocCharges),
        taxRate: roundMoney(input.companyServiceTaxRatePercent),
        taxAmount: roundMoney(
          toDecimal(input.proposalDocCharges).times(toDecimal(input.companyServiceTaxRatePercent)).div(100),
        ),
        lineTotal: roundMoney(
          toDecimal(input.proposalDocCharges).times(
            toDecimal(1).plus(toDecimal(input.companyServiceTaxRatePercent).div(100)),
          ),
        ),
      });
    }
    if (toDecimal(input.riskAssessmentCharges).gt(0)) {
      lineItems.push({
        category: 'RISK_ASSESSMENT_CHARGES',
        description: 'Risk Assessment Charges',
        unitAmount: roundMoney(input.riskAssessmentCharges),
        taxRate: roundMoney(input.companyServiceTaxRatePercent),
        taxAmount: roundMoney(
          toDecimal(input.riskAssessmentCharges).times(toDecimal(input.companyServiceTaxRatePercent)).div(100),
        ),
        lineTotal: roundMoney(
          toDecimal(input.riskAssessmentCharges).times(
            toDecimal(1).plus(toDecimal(input.companyServiceTaxRatePercent).div(100)),
          ),
        ),
      });
    }
    if (toDecimal(input.otherServiceCharges).gt(0)) {
      lineItems.push({
        category: 'OTHER_SERVICE_CHARGES',
        description: 'Authorized Service & Advisory Charges',
        unitAmount: roundMoney(input.otherServiceCharges),
        taxRate: roundMoney(input.companyServiceTaxRatePercent),
        taxAmount: roundMoney(
          toDecimal(input.otherServiceCharges).times(toDecimal(input.companyServiceTaxRatePercent)).div(100),
        ),
        lineTotal: roundMoney(
          toDecimal(input.otherServiceCharges).times(
            toDecimal(1).plus(toDecimal(input.companyServiceTaxRatePercent).div(100)),
          ),
        ),
      });
    }

    const invoice = await this.prisma.$transaction(async (tx) => {
      const invDt = input.invoiceDate ? new Date(input.invoiceDate) : new Date();
      const istDt = new Date(invDt.getTime() + 330 * 60 * 1000);
      const y = istDt.getUTCFullYear();
      const m = istDt.getUTCMonth(); // 0-indexed (3 = April)
      const fyStart = m >= 3 ? y : y - 1;
      const fyCode = `${String(fyStart).slice(-2)}-${String(fyStart + 1).slice(-2)}`;
      const counter = await tx.sequenceCounter.upsert({
        where: {
          organizationId_prefix_fiscalYear: {
            organizationId: user.organizationId,
            prefix: 'IVY-FY-INV',
            fiscalYear: fyCode,
          },
        },
        create: {
          organizationId: user.organizationId,
          prefix: 'IVY-FY-INV',
          fiscalYear: fyCode,
          currentValue: 1,
        },
        update: { currentValue: { increment: 1 } },
      });
      const invoiceNumber = `IVY/${fyCode}/${String(counter.currentValue).padStart(3, '0')}`;
      return tx.invoice.create({
        data: {
          organizationId: user.organizationId,
          customerId: input.customerId,
          policyId: input.policyId ?? null,
          quotationId: input.quotationId ?? null,
          invoiceNumber,
          status: 'DRAFT',
          invoiceDate: input.invoiceDate ? new Date(input.invoiceDate) : new Date(),
          dueDate: input.dueDate ? new Date(input.dueDate) : null,
          insurerNetPremium: calc.insurerNetPremium,
          insurerTaxAmount: calc.insurerTaxAmount,
          totalInsurerPolicyAmount: calc.totalInsurerPolicyAmount,
          proposalDocCharges: roundMoney(input.proposalDocCharges),
          riskAssessmentCharges: roundMoney(input.riskAssessmentCharges),
          otherServiceCharges: roundMoney(input.otherServiceCharges),
          companyServiceSubtotal: calc.companyServiceSubtotal,
          companyServiceTaxAmount: calc.companyServiceTaxAmount,
          totalAmount: calc.totalCompanyInvoiceAmount,
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: calc.totalCompanyInvoiceAmount,
          notes: input.notes ?? null,
          lineItems: { create: lineItems },
        },
        include: { lineItems: true, customer: true },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'INVOICE_CREATE',
      entityType: 'Invoice',
      entityId: invoice.id,
      newValues: { invoiceNumber: invoice.invoiceNumber, totalAmount: invoice.totalAmount.toString() },
      correlationId,
    });

    return invoice;
  }

  async approveInvoice(user: AuthUser, id: string, correlationId?: string) {
    const inv = await this.prisma.invoice.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (!['DRAFT', 'PENDING_APPROVAL'].includes(inv.status)) {
      throw new BadRequestException(`Cannot approve invoice in status ${inv.status}`);
    }

    const res = await this.prisma.invoice.updateMany({
      where: { id, organizationId: user.organizationId, status: { in: ['DRAFT', 'PENDING_APPROVAL'] }, version: inv.version },
      data: {
        status: 'APPROVED',
        approvedById: user.userId,
        approvedAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (res.count !== 1) {
      throw new BadRequestException('Invoice state changed concurrently; please refresh');
    }
    const updated = await this.prisma.invoice.findUniqueOrThrow({ where: { id } });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'INVOICE_APPROVE',
      entityType: 'Invoice',
      entityId: id,
      previousValues: { status: inv.status },
      newValues: { status: 'APPROVED' },
      correlationId,
    });
    return updated;
  }

  async issueInvoice(user: AuthUser, id: string, correlationId?: string) {
    const inv = await this.prisma.invoice.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.status !== 'APPROVED') {
      throw new BadRequestException('Invoice must be APPROVED before issuance');
    }

    const res = await this.prisma.invoice.updateMany({
      where: { id, organizationId: user.organizationId, status: 'APPROVED', version: inv.version },
      data: {
        status: 'ISSUED',
        issuedAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (res.count !== 1) {
      throw new BadRequestException('Invoice state changed concurrently; please refresh');
    }
    const updated = await this.prisma.invoice.findUniqueOrThrow({ where: { id } });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'INVOICE_ISSUE',
      entityType: 'Invoice',
      entityId: id,
      correlationId,
    });
    return updated;
  }

  async recordPayment(
    user: AuthUser,
    input: ReturnType<typeof recordPaymentSchema.parse>,
    correlationId?: string,
  ) {
    const payAmount = toDecimal(input.amount);
    if (payAmount.lte(0)) {
      throw new BadRequestException('Payment amount must be greater than zero');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // Acquire PostgreSQL row-level FOR UPDATE lock to prevent concurrent double-payment race conditions
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${input.invoiceId}::uuid AND "organizationId" = ${user.organizationId}::uuid FOR UPDATE`;

      const inv = await tx.invoice.findFirst({
        where: { id: input.invoiceId, organizationId: user.organizationId },
        include: { payments: true, creditNotes: true },
      });
      if (!inv) throw new NotFoundException('Invoice not found');
      if (['DRAFT', 'CANCELLED', 'PAID'].includes(inv.status)) {
        throw new BadRequestException(`Cannot record payment against ${inv.status} invoice`);
      }
      if (payAmount.gt(toDecimal(inv.outstandingAmount.toString()))) {
        throw new BadRequestException('Payment amount exceeds current outstanding balance');
      }

      const receiptNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-RCPT');
      const payment = await tx.payment.create({
        data: {
          receiptNumber,
          invoiceId: inv.id,
          customerId: inv.customerId,
          amount: roundMoney(payAmount),
          paymentMode: input.paymentMode,
          paymentInputSource: input.paymentInputSource ?? null,
          referenceNumber: input.referenceNumber ?? null,
          receivedDate: input.receivedDate ? new Date(input.receivedDate) : new Date(),
          status: 'VERIFIED',
          recordedById: user.userId,
          verifiedById: user.userId,
          verifiedAt: new Date(),
          remarks: input.remarks ?? null,
        },
      });

      const newPaid = addMoney(inv.paidAmount.toString(), roundMoney(payAmount));
      const newOutstanding = calculateOutstandingBalance(
        inv.totalAmount.toString(),
        [newPaid],
        [inv.creditedAmount.toString()],
      );
      const nextStatus = toDecimal(newOutstanding).eq(0) ? 'PAID' : 'PARTIALLY_PAID';

      const updatedInvoice = await tx.invoice.update({
        where: { id: inv.id },
        data: {
          paidAmount: newPaid,
          outstandingAmount: newOutstanding,
          status: nextStatus,
          version: { increment: 1 },
        },
      });

      if (inv.policyId) {
        await tx.policy.update({
          where: { id: inv.policyId },
          data: {
            paymentReconciliationStatus: nextStatus === 'PAID' ? 'RECONCILED' : 'PARTIAL',
          },
        });
      }

      if (nextStatus === 'PAID') {
        await tx.outboxEvent.create({
          data: {
            eventType: 'INVOICE_PAID',
            aggregateType: 'Invoice',
            aggregateId: inv.id,
            idempotencyKey: `INVOICE_PAID:${inv.id}`,
            payload: {
              organizationId: user.organizationId,
              invoiceId: inv.id,
              invoiceNumber: inv.invoiceNumber,
              customerId: inv.customerId,
              insuranceCaseId: inv.insuranceCaseId,
              policyId: inv.policyId,
              assignedToId: user.userId,
            },
          },
        });
      }

      return { payment, invoice: updatedInvoice };
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'PAYMENT_RECORD',
      entityType: 'Payment',
      entityId: result.payment.id,
      newValues: {
        receiptNumber: result.payment.receiptNumber,
        amount: result.payment.amount.toString(),
        invoiceStatus: result.invoice.status,
      },
      correlationId,
    });

    return result;
  }

  async issueCreditNote(
    user: AuthUser,
    body: { invoiceId: string; amount: string; reason: string },
    correlationId?: string,
  ) {
    if (!body?.invoiceId || !body?.amount) {
      throw new BadRequestException('invoiceId and amount are required');
    }
    let amt: ReturnType<typeof toDecimal>;
    try {
      amt = toDecimal(body.amount);
    } catch {
      throw new BadRequestException('Invalid credit note amount');
    }
    if (amt.lte(0)) {
      throw new BadRequestException('Credit note amount must be > 0');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${body.invoiceId}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findFirst({
        where: { id: body.invoiceId, organizationId: user.organizationId },
      });
      if (!inv) throw new NotFoundException('Invoice not found');
      if (amt.gt(toDecimal(inv.outstandingAmount.toString()))) {
        throw new BadRequestException('Credit note amount must be <= outstanding balance');
      }

      const creditNoteNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-CN');
      const cn = await tx.creditNote.create({
        data: {
          creditNoteNumber,
          invoiceId: inv.id,
          amount: roundMoney(amt),
          reason: body.reason || 'Billing adjustment',
          issuedById: user.userId,
        },
      });
      const newCredited = addMoney(inv.creditedAmount.toString(), roundMoney(amt));
      const newOutstanding = calculateOutstandingBalance(
        inv.totalAmount.toString(),
        [inv.paidAmount.toString()],
        [newCredited],
      );
      const nextStatus = toDecimal(newOutstanding).eq(0) ? 'CREDITED' : inv.status;
      const updatedInvoice = await tx.invoice.update({
        where: { id: inv.id },
        data: {
          creditedAmount: newCredited,
          outstandingAmount: newOutstanding,
          status: nextStatus,
          version: { increment: 1 },
        },
      });
      return { creditNote: cn, invoice: updatedInvoice };
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CREDIT_NOTE_ISSUE',
      entityType: 'CreditNote',
      entityId: result.creditNote.id,
      newValues: { amount: result.creditNote.amount.toString() },
      correlationId,
    });

    return result;
  }

  async listPayments(user: AuthUser) {
    return this.prisma.payment.findMany({
      where: { invoice: { organizationId: user.organizationId } },
      include: {
        invoice: { select: { id: true, invoiceNumber: true, policyId: true, totalAmount: true, outstandingAmount: true } },
        customer: { select: { id: true, customerCode: true, fullName: true } },
        documentLinks: {
          include: {
            document: {
              select: {
                id: true,
                documentNumber: true,
                title: true,
                originalFileName: true,
                mimeType: true,
                sizeBytes: true,
                status: true,
              },
            },
          },
        },
      },
      orderBy: { receivedDate: 'desc' },
      take: 200,
    });
  }

  async reconciliationSummary(user: AuthUser) {
    const agg = await this.prisma.invoice.aggregate({
      where: { organizationId: user.organizationId, status: { not: 'CANCELLED' } },
      _count: { _all: true },
      _sum: {
        totalAmount: true,
        paidAmount: true,
        outstandingAmount: true,
        totalInsurerPolicyAmount: true,
        companyServiceSubtotal: true,
      },
    });

    return {
      invoiceCount: agg._count._all,
      totalInvoiced: roundMoney((agg._sum.totalAmount ?? 0).toString()),
      totalCollected: roundMoney((agg._sum.paidAmount ?? 0).toString()),
      totalOutstanding: roundMoney((agg._sum.outstandingAmount ?? 0).toString()),
      totalInsurerPremiumVolume: roundMoney((agg._sum.totalInsurerPolicyAmount ?? 0).toString()),
      recognizedCompanyServiceRevenue: roundMoney((agg._sum.companyServiceSubtotal ?? 0).toString()),
    };
  }

  async exportInvoicesCsv(user: AuthUser): Promise<string> {
    const invoices: any[] = [];
    let cursor: string | undefined;
    while (true) {
      const batch = await this.prisma.invoice.findMany({
        where: { organizationId: user.organizationId },
        include: {
          customer: { select: { id: true, customerCode: true, fullName: true } },
          policy: { select: { id: true, policyNumber: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 500,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (batch.length === 0) break;
      invoices.push(...batch);
      if (batch.length < 500) break;
      cursor = batch[batch.length - 1].id;
    }
    const header = toCsvRow([
      'Invoice Number',
      'Date',
      'Customer Code',
      'Customer Name',
      'Policy Number',
      'Status',
      'Insurer Net Premium',
      'Insurer Tax',
      'Total Policy Amount',
      'Company Service Subtotal',
      'Company Service Tax',
      'Total Invoice Amount',
      'Paid Amount',
      'Outstanding Amount',
    ]);
    const rows = invoices.map((inv) =>
      toCsvRow([
        inv.invoiceNumber,
        formatDateIST(inv.invoiceDate),
        inv.customer.customerCode,
        inv.customer.fullName,
        inv.policy?.policyNumber || '',
        inv.status,
        inv.insurerNetPremium.toString(),
        inv.insurerTaxAmount.toString(),
        inv.totalInsurerPolicyAmount.toString(),
        inv.companyServiceSubtotal.toString(),
        inv.companyServiceTaxAmount.toString(),
        inv.totalAmount.toString(),
        inv.paidAmount.toString(),
        inv.outstandingAmount.toString(),
      ]),
    );
    return [header, ...rows].join('\r\n');
  }

  async buildInvoicePdf(user: AuthUser, id: string): Promise<Buffer> {
    const inv = await this.prisma.invoice.findFirst({
      where: { id, organizationId: user.organizationId },
      include: {
        customer: { include: { addresses: true } },
        policy: { include: { provider: true } },
        lineItems: true,
      },
    });
    if (!inv) throw new NotFoundException('Invoice not found');

    const [org, profileSetting] = await Promise.all([
      this.prisma.organization.findUnique({ where: { id: user.organizationId } }),
      this.prisma.organizationSetting.findUnique({
        where: {
          organizationId_key: {
            organizationId: user.organizationId,
            key: 'INVOICE_COMPANY_PROFILE',
          },
        },
      }),
    ]);

    let decryptedPan: string | null = inv.customer.panMasked || null;
    if (inv.customer.panEncrypted) {
      try {
        decryptedPan = this.encryption.decrypt(inv.customer.panEncrypted as any);
      } catch {
        // fallback to masked PAN if key mismatch
      }
    }

    const primaryAddr = inv.customer.addresses.find((a) => a.isPrimary) || inv.customer.addresses[0];
    const addrLines: string[] = [];
    if (primaryAddr?.line1) addrLines.push(primaryAddr.line1);
    if (primaryAddr?.line2) addrLines.push(primaryAddr.line2);
    const cityStatePin = [primaryAddr?.city, primaryAddr?.state, primaryAddr?.pincode].filter(Boolean).join(' ');
    if (cityStatePin) addrLines.push(cityStatePin);

    const profileOverride = (profileSetting?.value || {}) as Partial<InvoiceCompanyProfile>;

    return renderServiceInvoicePdfBuffer({
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      customerName: inv.customer.fullName,
      customerAddressLines: addrLines,
      customerPan: decryptedPan,
      providerName: inv.policy?.provider?.name || null,
      policyNumber: inv.policy?.policyNumber || null,
      policyDueDate: inv.policy?.expiryDate || inv.dueDate || null,
      totalInsurerPolicyAmount: inv.totalInsurerPolicyAmount.toString(),
      proposalDocCharges: inv.proposalDocCharges.toString(),
      riskAssessmentCharges: inv.riskAssessmentCharges.toString(),
      otherServiceCharges: inv.otherServiceCharges.toString(),
      companyServiceTaxAmount: inv.companyServiceTaxAmount.toString(),
      totalAmount: inv.totalAmount.toString(),
      profile: {
        companyName: profileOverride.companyName || org?.name,
        address: profileOverride.address || org?.address || undefined,
        email: profileOverride.email || org?.email || undefined,
        jurisdiction: profileOverride.jurisdiction || org?.invoiceFooterNote || undefined,
        ...profileOverride,
      },
    });
  }

  async buildReceiptPdf(user: AuthUser, paymentId: string): Promise<Buffer> {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, invoice: { organizationId: user.organizationId } },
      include: { invoice: true, customer: true },
    });
    if (!payment) throw new NotFoundException('Payment receipt not found');
    const org = await this.prisma.organization.findUnique({ where: { id: user.organizationId } });

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const logoPath = [
        path.resolve(process.cwd(), 'logo.png'),
        path.resolve(process.cwd(), 'apps/web/public/brand/logo.png'),
      ].find((p) => fs.existsSync(p));
      if (logoPath) {
        doc.image(logoPath, { width: 120 });
        doc.moveDown(0.5);
      }
      doc.fontSize(16).fillColor('#0F172A').text(`${org?.name || 'Ivy Capital'} — Payment Receipt`);
      doc.fontSize(9).fillColor('#64748B').text(org?.tagline || 'Investing in Values with You');
      doc.moveDown();

      doc.fontSize(11).fillColor('#0F172A');
      doc.text(`Receipt Number: ${payment.receiptNumber}`);
      doc.text(`Received Date: ${formatDateIST(payment.receivedDate)}`);
      doc.text(`Customer: ${payment.customer.fullName} (${payment.customer.customerCode})`);
      doc.text(`Invoice Number: ${payment.invoice.invoiceNumber}`);
      doc.text(`Amount Received: ${formatINR(payment.amount.toString())}`);
      doc.text(`Payment Mode: ${payment.paymentMode}`);
      if (payment.referenceNumber) doc.text(`Reference Number: ${payment.referenceNumber}`);
      doc.text(`Remaining Invoice Balance: ${formatINR(payment.invoice.outstandingAmount.toString())}`);
      doc.end();
    });
  }
}

@Controller()
export class FinanceController {
  constructor(private readonly financeService: FinanceService) {}

  @RequirePermissions(Permissions.FINANCE_READ)
  @Get('invoices')
  async listInvoices(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    const data = await this.financeService.listInvoices(user, status);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_READ)
  @Get('invoices/:id')
  async getInvoice(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const data = await this.financeService.getInvoice(user, id);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_CREATE)
  @Post('invoices')
  async createInvoice(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(createInvoiceSchema, body);
    const data = await this.financeService.createInvoice(user, parsed, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_APPROVE)
  @Post('invoices/:id/approve')
  async approveInvoice(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: any) {
    const data = await this.financeService.approveInvoice(user, id, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_CREATE)
  @Post('invoices/:id/issue')
  async issueInvoice(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: any) {
    const data = await this.financeService.issueInvoice(user, id, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_READ)
  @Get('invoices/:id/pdf')
  async invoicePdf(@CurrentUser() user: AuthUser, @Param('id') id: string, @Res() res: any) {
    const pdf = await this.financeService.buildInvoicePdf(user, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="ivy-capital-invoice-${id}.pdf"`);
    res.send(pdf);
  }

  @RequirePermissions(Permissions.FINANCE_READ)
  @Get('payments')
  async listPayments(@CurrentUser() user: AuthUser) {
    const data = await this.financeService.listPayments(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_CREATE)
  @Post('payments')
  async recordPayment(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(recordPaymentSchema, body);
    const data = await this.financeService.recordPayment(user, parsed, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_READ)
  @Get('payments/:id/receipt-pdf')
  async receiptPdf(@CurrentUser() user: AuthUser, @Param('id') id: string, @Res() res: any) {
    const pdf = await this.financeService.buildReceiptPdf(user, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="ivy-capital-receipt-${id}.pdf"`);
    res.send(pdf);
  }

  @RequirePermissions(Permissions.FINANCE_APPROVE)
  @Post('credit-notes')
  async issueCreditNote(
    @CurrentUser() user: AuthUser,
    @Body() body: { invoiceId: string; amount: string; reason: string },
    @Req() req: any,
  ) {
    const data = await this.financeService.issueCreditNote(user, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_READ)
  @Get('finance/reconciliation')
  async reconciliation(@CurrentUser() user: AuthUser) {
    const data = await this.financeService.reconciliationSummary(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_EXPORT)
  @Get('finance/export')
  async exportCsv(@CurrentUser() user: AuthUser, @Res() res: any) {
    const csv = await this.financeService.exportInvoicesCsv(user);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ivy-capital-invoices.csv"');
    res.send(csv);
  }
}

@Module({
  controllers: [FinanceController],
  providers: [FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
