import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { loadConfig } from '../config';

export interface ProviderIntent {
  providerIntentId: string;
  checkoutUrl: string;
  status: 'pending' | 'requires_action';
}

export interface ProviderRefund {
  providerRefundId: string;
  status: 'completed' | 'pending';
}

export interface PaymentWebhookEvent {
  eventId: string;
  type: 'payment.captured' | 'payment.failed' | 'refund.completed';
  providerIntentId: string;
  amountHalalas: number;
  currency: 'SAR';
  payload: Record<string, unknown>;
}

export interface PaymentProvider {
  readonly name: string;
  createIntent(input: {
    intentId: string;
    amountHalalas: number;
    currency: 'SAR';
    bookingReference: string;
  }): Promise<ProviderIntent>;
  refund(input: {
    providerIntentId: string;
    amountHalalas: number;
    refundReference: string;
  }): Promise<ProviderRefund>;
  verifyWebhook(rawBody: Buffer, signature: string | undefined): PaymentWebhookEvent;
}

const eventSchema = z.object({
  id: z.string().min(8),
  type: z.enum(['payment.captured', 'payment.failed', 'refund.completed']),
  providerIntentId: z.string().min(8),
  amountHalalas: z.number().int().min(0),
  currency: z.literal('SAR'),
  createdAt: z.string().optional(),
});

/**
 * Demo adapter (ADR-008). It cannot capture real money and refuses to load in
 * production. The checkout URL only opens a local confirmation page.
 */
export class DemoPaymentProvider implements PaymentProvider {
  readonly name = 'demo';
  private readonly secret: string;
  private readonly checkoutBaseUrl: string;

  constructor() {
    const config = loadConfig();
    if (config.isProduction) {
      throw new Error('DemoPaymentProvider refused to load in production (MVP-063)');
    }
    this.secret = config.DEMO_WEBHOOK_SECRET;
    this.checkoutBaseUrl = config.DEMO_CHECKOUT_BASE_URL;
  }

  async createIntent(input: {
    intentId: string;
    amountHalalas: number;
    currency: 'SAR';
    bookingReference: string;
  }): Promise<ProviderIntent> {
    return {
      providerIntentId: `demo_${input.intentId}`,
      checkoutUrl: `${this.checkoutBaseUrl}/${input.intentId}`,
      status: 'pending',
    };
  }

  async refund(input: {
    providerIntentId: string;
    amountHalalas: number;
    refundReference: string;
  }): Promise<ProviderRefund> {
    void input.providerIntentId;
    void input.amountHalalas;
    return { providerRefundId: `demo_rf_${input.refundReference}`, status: 'completed' };
  }

  sign(timestamp: number, rawBody: string): string {
    const signature = createHmac('sha256', this.secret)
      .update(`${timestamp}.${rawBody}`)
      .digest('hex');
    return `t=${timestamp},v1=${signature}`;
  }

  verifyWebhook(rawBody: Buffer, header: string | undefined): PaymentWebhookEvent {
    if (!header) throw new Error('Missing signature');
    const parts = new Map(
      header.split(',').map((part) => {
        const [key, value] = part.split('=');
        return [key?.trim() ?? '', value?.trim() ?? ''];
      }),
    );
    const timestamp = Number(parts.get('t'));
    const provided = parts.get('v1') ?? '';
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) {
      throw new Error('Signature timestamp outside tolerance');
    }
    const expected = createHmac('sha256', this.secret)
      .update(`${timestamp}.${rawBody.toString('utf8')}`)
      .digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('Bad signature');

    const parsed = eventSchema.parse(JSON.parse(rawBody.toString('utf8')));
    return {
      eventId: parsed.id,
      type: parsed.type,
      providerIntentId: parsed.providerIntentId,
      amountHalalas: parsed.amountHalalas,
      currency: parsed.currency,
      payload: parsed as unknown as Record<string, unknown>,
    };
  }

  /** Test/demo helper: build and sign an event for a known intent. */
  buildSignedEvent(
    input: { providerIntentId: string; amountHalalas: number; currency: 'SAR' },
    type: 'payment.captured' | 'payment.failed',
  ): { rawBody: string; signature: string; event: PaymentWebhookEvent } {
    const payload = {
      id: `evt_${randomUUID()}`,
      type,
      providerIntentId: input.providerIntentId,
      amountHalalas: input.amountHalalas,
      currency: input.currency,
      createdAt: new Date().toISOString(),
    };
    const rawBody = JSON.stringify(payload);
    const signature = this.sign(Math.floor(Date.now() / 1000), rawBody);
    return {
      rawBody,
      signature,
      event: {
        eventId: payload.id,
        type,
        providerIntentId: input.providerIntentId,
        amountHalalas: input.amountHalalas,
        currency: input.currency,
        payload,
      },
    };
  }
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
