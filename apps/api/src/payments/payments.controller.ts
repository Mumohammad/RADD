import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { refundApproveSchema, refundRequestSchema } from '@buraidah/contracts';
import { loadConfig } from '../config';
import { AppError } from '../common/errors';
import {
  CurrentUser,
  Public,
  RequestId,
  RequirePermission,
  RequireStepUp,
  type AuthUser,
} from '../common/auth-context';
import { zodBody } from '../common/zod.pipe';
import { PaymentsService } from './payments.service';
import { DemoPaymentProvider, PAYMENT_PROVIDER } from './provider';
import { Inject } from '@nestjs/common';

const demoCompleteSchema = z.object({ outcome: z.enum(['captured', 'failed']) });
const refundBodySchema = refundRequestSchema.extend({ bookingId: z.string().uuid() });

@ApiTags('payments')
@Controller()
export class PaymentsController {
  private readonly config = loadConfig();

  constructor(
    private readonly payments: PaymentsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: DemoPaymentProvider,
  ) {}

  @Post('bookings/:id/payment-intent')
  @HttpCode(201)
  @RequirePermission('payment.initiate')
  createIntent(
    @Param('id') bookingId: string,
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.payments.createIntent(user, bookingId, key);
  }

  @Get('bookings/:id/receipt')
  @RequirePermission('invoice.read.own')
  receipt(@Param('id') bookingId: string, @CurrentUser() user: AuthUser) {
    return this.payments.receiptForBooking(user, bookingId);
  }

  @Public()
  @Post('webhooks/payments/:provider')
  @HttpCode(200)
  webhook(
    @Param('provider') provider: string,
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-demo-signature') signature: string | undefined,
  ) {
    if (!request.rawBody) throw new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Raw body required');
    return this.payments.handleWebhook(provider, request.rawBody, signature);
  }

  /** Demo checkout handoff. Refuses to exist in production. */
  @Public()
  @Post('demo/checkout/:intentId/complete')
  @HttpCode(200)
  async demoComplete(
    @Param('intentId') intentId: string,
    @Body(zodBody(demoCompleteSchema)) body: z.infer<typeof demoCompleteSchema>,
  ) {
    if (this.config.isProduction || this.config.PAYMENT_PROVIDER !== 'demo') {
      throw new AppError(404, 'NOT_FOUND', 'Not found');
    }
    const intent = await this.payments.findIntent(intentId);
    if (!intent || intent.status === 'captured' || !intent.provider_intent_id) {
      throw new AppError(404, 'NOT_FOUND', 'Payment intent not available');
    }
    const signed = this.provider.buildSignedEvent(
      {
        providerIntentId: intent.provider_intent_id,
        amountHalalas: intent.amount_halalas,
        currency: 'SAR',
      },
      body.outcome === 'captured' ? 'payment.captured' : 'payment.failed',
    );
    return this.payments.handleWebhook('demo', Buffer.from(signed.rawBody), signed.signature);
  }

  @Get('admin/payments')
  @RequirePermission('payment.read.all')
  overview() {
    return this.payments.financeOverview();
  }

  @Get('admin/refunds')
  @RequirePermission('payment.read.all')
  async refunds() {
    const data = await this.payments.financeOverview();
    return data.refunds;
  }

  @Post('admin/refunds')
  @HttpCode(201)
  @RequireStepUp()
  @RequirePermission('payment.refund')
  requestRefund(
    @Body(zodBody(refundBodySchema)) body: z.infer<typeof refundBodySchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.payments.requestRefund(user, body.bookingId, body.amountHalalas, body.reason, true);
  }

  @Post('admin/refunds/:id/approve')
  @HttpCode(200)
  @RequireStepUp()
  @RequirePermission('payment.refund')
  approveRefund(
    @Param('id') refundId: string,
    @Body(zodBody(refundApproveSchema)) body: z.infer<typeof refundApproveSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.payments.approveRefund(user, refundId, body.approve, body.reason);
  }

  @Post('admin/payments/reconcile')
  @HttpCode(200)
  @RequirePermission('payment.reconcile')
  reconcile(@CurrentUser() user: AuthUser) {
    return this.payments.reconciliation(user);
  }

  @Post('admin/bookings/:id/complimentary')
  @HttpCode(200)
  @RequireStepUp()
  @RequirePermission('comp_bookings.create')
  complimentary(
    @Param('id') bookingId: string,
    @CurrentUser() user: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.payments.createComplimentaryBooking(user, bookingId, requestId);
  }

  @Get('admin/finance/export')
  @RequirePermission('finance.export')
  @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="finance-export.csv"')
  async exportCsv() {
    const overview = await this.payments.financeOverview();
    const lines = ['type,id,booking_id,status,amount_halalas,created_at'];
    for (const intent of overview.intents) {
      lines.push(
        `payment_intent,${intent.id},${intent.bookingId},${intent.status},${intent.amountHalalas},${new Date(intent.createdAt).toISOString()}`,
      );
    }
    for (const refund of overview.refunds) {
      lines.push(
        `refund,${refund.id},${refund.bookingId},${refund.status},${refund.amountHalalas},${new Date(refund.createdAt).toISOString()}`,
      );
    }
    lines.push(`ledger_net,,,,-,${overview.ledgerNetHalalas},`);
    return lines.join('\n');
  }
}
