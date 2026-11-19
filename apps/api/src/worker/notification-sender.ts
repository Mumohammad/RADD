import { createHmac } from 'node:crypto';
import type { WorkerConfig } from './config';
import { logger } from '../common/logger';

export interface NotificationDelivery {
  notificationId: string | null;
  eventId: string;
  channel: 'sms' | 'ops';
  templateKey: string;
  recipientPhone: string | null;
  critical: boolean;
  data: Record<string, unknown>;
  idempotencyKey: string;
}

export interface NotificationSender {
  readonly name: string;
  send(delivery: NotificationDelivery): Promise<{ providerReference: string }>;
}

/**
 * The gateway is an internal adapter boundary for SMS/FCM delivery, not an SMS
 * provider itself. It receives no secrets other than the signed request and is
 * expected to enforce provider-level idempotency using the supplied key.
 */
export class HttpNotificationSender implements NotificationSender {
  readonly name = 'http';

  constructor(
    private readonly url: string,
    private readonly secret: string,
    private readonly timeoutMs = 10_000,
  ) {}

  async send(delivery: NotificationDelivery): Promise<{ providerReference: string }> {
    const timestamp = Math.floor(Date.now() / 1000);
    const rawBody = JSON.stringify({
      id: delivery.idempotencyKey,
      notificationId: delivery.notificationId,
      eventId: delivery.eventId,
      channel: delivery.channel,
      templateKey: delivery.templateKey,
      locale: 'ar',
      critical: delivery.critical,
      recipient: delivery.recipientPhone ? { phone: delivery.recipientPhone } : null,
      data: delivery.data,
    });
    const signature = createHmac('sha256', this.secret)
      .update(`${timestamp}.${rawBody}`)
      .digest('hex');

    const response = await fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-buraidah-timestamp': String(timestamp),
        'x-buraidah-signature': `t=${timestamp},v1=${signature}`,
        'x-buraidah-idempotency-key': delivery.idempotencyKey,
      },
      body: rawBody,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      throw new Error(`Notification gateway returned ${response.status}: ${detail}`);
    }
    const payload = (await response.json().catch(() => ({}))) as {
      providerReference?: unknown;
    };
    return {
      providerReference:
        typeof payload.providerReference === 'string' && payload.providerReference.length > 0
          ? payload.providerReference
          : `gateway_${delivery.idempotencyKey}`,
    };
  }
}

export class LogNotificationSender implements NotificationSender {
  readonly name = 'log';

  async send(delivery: NotificationDelivery): Promise<{ providerReference: string }> {
    // Never log the recipient phone, template payload or message body.
    logger.info(
      {
        eventId: delivery.eventId,
        notificationId: delivery.notificationId,
        channel: delivery.channel,
        templateKey: delivery.templateKey,
        critical: delivery.critical,
      },
      'notification delivery (log adapter)',
    );
    return { providerReference: `log_${delivery.notificationId ?? delivery.eventId}` };
  }
}

export function createNotificationSender(config: WorkerConfig): NotificationSender {
  if (config.NOTIFICATION_PUSH_ADAPTER === 'http') {
    return new HttpNotificationSender(
      config.NOTIFICATION_GATEWAY_URL,
      config.NOTIFICATION_GATEWAY_SECRET,
    );
  }
  if (config.isProduction) {
    throw new Error('The log notification adapter cannot run in production');
  }
  return new LogNotificationSender();
}
