export interface EventPlan {
  notifyCustomer: boolean;
  notifyOps: boolean;
  templateKey: string;
  critical: boolean;
  /** Support events resolve the recipient from the ticket author. */
  supportRecipient?: boolean;
}

const BOOKING_TEMPLATES: Record<string, { templateKey: string; critical: boolean }> = {
  'booking.awaiting_payment': { templateKey: 'booking_awaiting_payment', critical: true },
  'booking.confirmed': { templateKey: 'booking_confirmed', critical: true },
  'booking.assigned': { templateKey: 'booking_assigned', critical: true },
  'booking.en_route': { templateKey: 'booking_en_route', critical: true },
  'booking.arrived': { templateKey: 'booking_arrived', critical: true },
  'booking.in_progress': { templateKey: 'booking_in_progress', critical: false },
  'booking.completed': { templateKey: 'booking_completed', critical: true },
  'booking.cancelled_by_customer': {
    templateKey: 'booking_cancelled_by_customer',
    critical: true,
  },
  'booking.cancelled_by_company': {
    templateKey: 'booking_cancelled_by_company',
    critical: true,
  },
  'booking.payment_failed': { templateKey: 'booking_payment_failed', critical: true },
  'booking.rescheduled': { templateKey: 'booking_rescheduled', critical: true },
  'payment.pending': { templateKey: 'payment_pending', critical: true },
  'payment.captured': { templateKey: 'payment_captured', critical: true },
  'receipt.issued': { templateKey: 'receipt_issued', critical: false },
  'refund.completed': { templateKey: 'refund_completed', critical: true },
  'quote.sent': { templateKey: 'quote_sent', critical: true },
  'quote.accepted': { templateKey: 'quote_accepted', critical: true },
  'job.event_reported': { templateKey: 'job_event_reported', critical: true },
};

export function planEvent(eventType: string): EventPlan {
  if (eventType.startsWith('alert.')) {
    return {
      notifyCustomer: false,
      notifyOps: true,
      templateKey: eventType.replaceAll('.', '_'),
      critical: true,
    };
  }
  if (eventType === 'support.message_added') {
    return {
      notifyCustomer: true,
      notifyOps: true,
      templateKey: 'support_message_added',
      critical: false,
      supportRecipient: true,
    };
  }
  if (eventType === 'review.submitted') {
    return {
      notifyCustomer: false,
      notifyOps: true,
      templateKey: 'review_submitted',
      critical: false,
    };
  }
  const template = BOOKING_TEMPLATES[eventType];
  if (template) {
    return { notifyCustomer: true, notifyOps: false, ...template };
  }
  // Unknown events still reach an operator instead of being silently dropped.
  return {
    notifyCustomer: false,
    notifyOps: true,
    templateKey: 'unhandled_event',
    critical: false,
  };
}

/** Exponential backoff capped at one hour, based on the attempt that just failed. */
export function retryDelaySeconds(attempt: number): number {
  const safeAttempt = Math.max(1, Math.min(20, Math.trunc(attempt)));
  return Math.min(3_600, 30 * 2 ** (safeAttempt - 1));
}

export function nextAttemptAt(attempt: number, now: Date = new Date()): Date {
  return new Date(now.getTime() + retryDelaySeconds(attempt) * 1_000);
}
