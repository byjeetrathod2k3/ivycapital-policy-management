import crypto from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Injectable,
  Module,
  NotFoundException,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module.js';
import { Public } from './auth.guards.js';
import { nextSequenceNumber } from '@ivy/database';
import { addMoney, calculateOutstandingBalance, roundMoney, toDecimal } from '@ivy/utilities';

@Injectable()
export class WebhooksService {
  constructor(private readonly prisma: PrismaService) {}

  verifySignature(payload: unknown, signatureHeader?: string) {
    const secret = process.env.WEBHOOK_SECRET;
    if (!secret) {
      if (process.env.NODE_ENV === 'production') {
        throw new UnauthorizedException('Webhook signature verification is not configured');
      }
      return;
    }
    if (!signatureHeader) {
      throw new UnauthorizedException('Missing x-webhook-signature header');
    }
    const expected = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(payload ?? {}))
      .digest('hex');
    const sigBuf = Buffer.from(signatureHeader.replace(/^sha256=/, ''), 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
  }

  async handlePaymentWebhook(body: {
    eventId?: string;
    invoiceId?: string;
    amount?: string | number;
    paymentMode?: string;
    referenceNumber?: string;
    status?: string;
  }) {
    if (!body?.eventId || !body?.invoiceId || !body?.amount) {
      throw new BadRequestException('eventId, invoiceId, and amount are required');
    }
    const idempKey = `WEBHOOK_PAYMENT:${body.eventId}`;
    const alreadyProcessed = await this.prisma.outboxEvent.findUnique({
      where: { idempotencyKey: idempKey },
      select: { id: true },
    });
    if (alreadyProcessed) {
      return { deduplicated: true, eventId: body.eventId };
    }

    const payAmount = toDecimal(body.amount);
    if (payAmount.lte(0)) {
      throw new BadRequestException('Payment amount must be > 0');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${body.invoiceId}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id: body.invoiceId } });
      if (!inv) throw new NotFoundException('Invoice not found');

      if (payAmount.gt(toDecimal(inv.outstandingAmount.toString()))) {
        throw new BadRequestException('Webhook payment exceeds invoice outstanding balance');
      }

      const receiptNumber = await nextSequenceNumber(tx, inv.organizationId, 'IVY-RCPT');
      const payment = await tx.payment.create({
        data: {
          receiptNumber,
          invoiceId: inv.id,
          customerId: inv.customerId,
          amount: roundMoney(payAmount),
          paymentMode: body.paymentMode || 'ONLINE',
          paymentInputSource: 'WEBHOOK',
          referenceNumber: body.referenceNumber || body.eventId,
          receivedDate: new Date(),
          status: 'VERIFIED',
          verifiedAt: new Date(),
        },
      });

      const newPaid = addMoney(inv.paidAmount.toString(), roundMoney(payAmount));
      const newOutstanding = calculateOutstandingBalance(
        inv.totalAmount.toString(),
        [newPaid],
        [inv.creditedAmount.toString()],
      );
      const nextStatus = toDecimal(newOutstanding).eq(0) ? 'PAID' : 'PARTIALLY_PAID';

      await tx.invoice.update({
        where: { id: inv.id },
        data: {
          paidAmount: newPaid,
          outstandingAmount: newOutstanding,
          status: nextStatus,
          version: { increment: 1 },
        },
      });

      await tx.outboxEvent.create({
        data: {
          eventType: nextStatus === 'PAID' ? 'INVOICE_PAID' : 'WEBHOOK_PAYMENT_RECORDED',
          aggregateType: 'Invoice',
          aggregateId: inv.id,
          idempotencyKey: idempKey,
          status: nextStatus === 'PAID' ? 'PENDING' : 'PROCESSED',
          processedAt: nextStatus === 'PAID' ? null : new Date(),
          payload: {
            organizationId: inv.organizationId,
            invoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            customerId: inv.customerId,
            insuranceCaseId: inv.insuranceCaseId,
            policyId: inv.policyId,
          },
        },
      });

      return { deduplicated: false, paymentId: payment.id, invoiceStatus: nextStatus };
    });
  }

  async handleWhatsAppWebhook(body: {
    providerMsgId?: string;
    status?: string;
    errorMessage?: string;
  }) {
    if (!body?.providerMsgId || !body?.status) {
      throw new BadRequestException('providerMsgId and status are required');
    }
    const updated = await this.prisma.communicationLog.updateMany({
      where: { providerMessageId: body.providerMsgId },
      data: {
        status: body.status.toUpperCase(),
        errorMessage: body.errorMessage ?? null,
      },
    });
    return { updatedCount: updated.count };
  }
}

@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Public()
  @Post('payments')
  async paymentWebhook(
    @Body() body: any,
    @Headers('x-webhook-signature') signature?: string,
  ) {
    this.webhooksService.verifySignature(body, signature);
    const data = await this.webhooksService.handlePaymentWebhook(body);
    return { success: true, data };
  }

  @Public()
  @Post('whatsapp')
  async whatsappWebhook(
    @Body() body: any,
    @Headers('x-webhook-signature') signature?: string,
  ) {
    this.webhooksService.verifySignature(body, signature);
    const data = await this.webhooksService.handleWhatsAppWebhook(body);
    return { success: true, data };
  }
}

@Module({
  controllers: [WebhooksController],
  providers: [WebhooksService],
})
export class WebhooksModule {}
