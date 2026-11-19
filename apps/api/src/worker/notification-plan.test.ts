import { describe, expect, it } from 'vitest';
import { nextAttemptAt, planEvent, retryDelaySeconds } from './notification-plan';

describe('notification event plan', () => {
  it('routes customer booking events to SMS', () => {
    expect(planEvent('booking.confirmed')).toEqual({
      notifyCustomer: true,
      notifyOps: false,
      templateKey: 'booking_confirmed',
      critical: true,
    });
    expect(planEvent('booking.in_progress').critical).toBe(false);
  });

  it('routes operational alerts and reviews to the ops channel', () => {
    expect(planEvent('alert.notification_delivery_failed')).toMatchObject({
      notifyCustomer: false,
      notifyOps: true,
      critical: true,
      templateKey: 'alert_notification_delivery_failed',
    });
    expect(planEvent('review.submitted')).toMatchObject({
      notifyOps: true,
      notifyCustomer: false,
    });
  });

  it('marks support events for recipient resolution from the ticket author', () => {
    expect(planEvent('support.message_added')).toMatchObject({
      supportRecipient: true,
      templateKey: 'support_message_added',
      critical: false,
    });
  });

  it('never silently drops an unknown event', () => {
    expect(planEvent('something.new')).toMatchObject({
      notifyOps: true,
      templateKey: 'unhandled_event',
    });
  });
});

describe('notification retry backoff', () => {
  it('backs off exponentially and caps at one hour', () => {
    expect(retryDelaySeconds(1)).toBe(30);
    expect(retryDelaySeconds(2)).toBe(60);
    expect(retryDelaySeconds(4)).toBe(240);
    expect(retryDelaySeconds(20)).toBe(3_600);
  });

  it('computes the next attempt from the supplied clock', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    expect(nextAttemptAt(2, now).toISOString()).toBe('2026-01-01T00:01:00.000Z');
  });
});
