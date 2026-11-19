import { afterEach, describe, expect, it } from 'vitest';
import { resetConfigForTests } from '../config';
import { DemoPaymentProvider } from './provider';

const ORIGINAL_ENV = process.env;

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  resetConfigForTests();
});

describe('demo payment adapter (MVP-063)', () => {
  it('round-trips a signed webhook and rejects tampering', async () => {
    const provider = new DemoPaymentProvider();
    const intent = await provider.createIntent({
      intentId: '11111111-1111-4111-8111-111111111111',
      amountHalalas: 17250,
      currency: 'SAR',
      bookingReference: 'B-SAMPLE',
    });
    expect(intent.checkoutUrl).toContain('11111111');
    const signed = provider.buildSignedEvent(
      { providerIntentId: intent.providerIntentId, amountHalalas: 17250, currency: 'SAR' },
      'payment.captured',
    );
    const event = provider.verifyWebhook(Buffer.from(signed.rawBody), signed.signature);
    expect(event.type).toBe('payment.captured');
    expect(event.amountHalalas).toBe(17250);

    const tampered = Buffer.from(signed.rawBody.replace('17250', '100'));
    expect(() => provider.verifyWebhook(tampered, signed.signature)).toThrow();
    expect(() => provider.verifyWebhook(Buffer.from(signed.rawBody), undefined)).toThrow();
  });

  it('refuses to load in production', () => {
    process.env = { ...ORIGINAL_ENV, NODE_ENV: 'production', PAYMENT_PROVIDER: 'demo' };
    resetConfigForTests();
    expect(() => new DemoPaymentProvider()).toThrow(/production/);
  });
});
