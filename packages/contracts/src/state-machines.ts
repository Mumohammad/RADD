/**
 * Four state machines as data (MVP-047). The database, API and tests all read
 * these definitions; no endpoint may hard-code a legal transition.
 */

export type Role =
  'customer' | 'staff' | 'dispatcher' | 'finance' | 'administrator' | 'support' | 'system';

export interface TransitionDefinition<S extends string> {
  readonly from: S;
  readonly to: S;
  readonly actors: readonly Role[];
  readonly reasonRequired?: boolean;
  readonly guard?: string;
}

export interface StateMachine<S extends string> {
  readonly name: string;
  readonly initial: S;
  readonly states: readonly S[];
  readonly terminal: readonly S[];
  readonly transitions: readonly TransitionDefinition<S>[];
}

export const bookingStates = [
  'draft',
  'quote_requested',
  'awaiting_payment',
  'confirmed',
  'assigned',
  'en_route',
  'arrived',
  'in_progress',
  'completed',
  'cancelled_by_customer',
  'cancelled_by_company',
  'payment_failed',
  'quote_declined',
  'issue_reported',
  'refund_pending',
  'refunded',
] as const;
export type BookingState = (typeof bookingStates)[number];

export const bookingMachine: StateMachine<BookingState> = {
  name: 'booking',
  initial: 'draft',
  states: bookingStates,
  terminal: [
    'completed',
    'cancelled_by_customer',
    'cancelled_by_company',
    'payment_failed',
    'quote_declined',
    'refunded',
  ],
  transitions: [
    {
      from: 'draft',
      to: 'awaiting_payment',
      actors: ['customer', 'system'],
      guard: 'kill_switch.booking_enabled',
    },
    {
      from: 'draft',
      to: 'quote_requested',
      actors: ['customer'],
      guard: 'service.pricing_model=quote_required',
    },
    { from: 'draft', to: 'cancelled_by_customer', actors: ['customer'], reasonRequired: true },
    {
      from: 'quote_requested',
      to: 'awaiting_payment',
      actors: ['system'],
      guard: 'quote.accepted',
    },
    {
      from: 'quote_requested',
      to: 'quote_declined',
      actors: ['customer', 'system'],
      reasonRequired: false,
    },
    {
      from: 'quote_requested',
      to: 'cancelled_by_customer',
      actors: ['customer'],
      reasonRequired: true,
    },
    {
      from: 'awaiting_payment',
      to: 'confirmed',
      actors: ['system'],
      guard: 'payment.captured_or_approved_terms',
    },
    {
      from: 'awaiting_payment',
      to: 'payment_failed',
      actors: ['system'],
      guard: 'attempts_exhausted',
    },
    {
      from: 'awaiting_payment',
      to: 'draft',
      actors: ['customer', 'system'],
      guard: 'intent_and_hold_cancelled',
    },
    {
      from: 'awaiting_payment',
      to: 'cancelled_by_customer',
      actors: ['customer'],
      reasonRequired: true,
    },
    {
      from: 'awaiting_payment',
      to: 'cancelled_by_company',
      actors: ['dispatcher', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'confirmed',
      to: 'assigned',
      actors: ['dispatcher', 'administrator'],
      guard: 'payment_confirmed_or_terms',
    },
    { from: 'confirmed', to: 'cancelled_by_customer', actors: ['customer'], reasonRequired: true },
    {
      from: 'confirmed',
      to: 'cancelled_by_company',
      actors: ['dispatcher', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'confirmed',
      to: 'issue_reported',
      actors: ['dispatcher', 'support', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'assigned',
      to: 'confirmed',
      actors: ['customer', 'dispatcher', 'administrator', 'system'],
      reasonRequired: true,
      guard: 'reschedule_new_hold',
    },
    { from: 'assigned', to: 'en_route', actors: ['staff'], guard: 'job.window_and_checklist' },
    { from: 'assigned', to: 'cancelled_by_customer', actors: ['customer'], reasonRequired: true },
    {
      from: 'assigned',
      to: 'cancelled_by_company',
      actors: ['dispatcher', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'assigned',
      to: 'issue_reported',
      actors: ['staff', 'dispatcher', 'support', 'administrator'],
      reasonRequired: true,
    },
    { from: 'en_route', to: 'arrived', actors: ['staff'] },
    {
      from: 'en_route',
      to: 'issue_reported',
      actors: ['staff', 'dispatcher', 'support', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'arrived',
      to: 'in_progress',
      actors: ['staff'],
      guard: 'job.start_photos_and_checklist',
      reasonRequired: false,
    },
    {
      from: 'arrived',
      to: 'issue_reported',
      actors: ['staff', 'dispatcher', 'support', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'in_progress',
      to: 'completed',
      actors: ['staff'],
      guard: 'job.completion_guards_and_approval',
    },
    {
      from: 'in_progress',
      to: 'issue_reported',
      actors: ['staff', 'dispatcher', 'support', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'issue_reported',
      to: 'assigned',
      actors: ['dispatcher', 'administrator'],
      guard: 'issue_resolved',
    },
    {
      from: 'issue_reported',
      to: 'cancelled_by_company',
      actors: ['dispatcher', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'issue_reported',
      to: 'refund_pending',
      actors: ['finance', 'administrator'],
      reasonRequired: true,
    },
    {
      from: 'cancelled_by_company',
      to: 'refund_pending',
      actors: ['finance', 'administrator'],
      guard: 'refund_matrix',
    },
    {
      from: 'cancelled_by_customer',
      to: 'refund_pending',
      actors: ['finance', 'administrator', 'customer'],
      guard: 'refund_matrix',
    },
    {
      from: 'refund_pending',
      to: 'refunded',
      actors: ['system', 'finance'],
      guard: 'refund.completed',
    },
    {
      from: 'refund_pending',
      to: 'completed',
      actors: ['finance', 'administrator'],
      guard: 'partial_refund_settled',
    },
    {
      from: 'payment_failed',
      to: 'refund_pending',
      actors: ['system', 'finance', 'administrator'],
      reasonRequired: true,
      guard: 'late_capture_slot_taken',
    },
    {
      from: 'completed',
      to: 'refund_pending',
      actors: ['finance', 'administrator'],
      reasonRequired: true,
      guard: 'refund_matrix',
    },
  ],
};

export const quoteStates = [
  'draft',
  'sent',
  'accepted',
  'declined',
  'expired',
  'withdrawn',
] as const;
export type QuoteState = (typeof quoteStates)[number];

export const quoteMachine: StateMachine<QuoteState> = {
  name: 'quote',
  initial: 'draft',
  states: quoteStates,
  terminal: ['accepted', 'declined', 'expired', 'withdrawn'],
  transitions: [
    {
      from: 'draft',
      to: 'sent',
      actors: ['dispatcher', 'administrator'],
      guard: 'quote.items_frozen_and_validated',
    },
    { from: 'draft', to: 'withdrawn', actors: ['dispatcher', 'administrator'] },
    { from: 'sent', to: 'accepted', actors: ['customer'], guard: 'quote.not_expired' },
    { from: 'sent', to: 'declined', actors: ['customer'], reasonRequired: true },
    { from: 'sent', to: 'expired', actors: ['system'] },
    {
      from: 'sent',
      to: 'withdrawn',
      actors: ['dispatcher', 'administrator'],
      reasonRequired: true,
    },
  ],
};

export const paymentStates = [
  'pending',
  'requires_action',
  'captured',
  'failed',
  'expired',
  'cancelled',
  'review_required',
] as const;
export type PaymentState = (typeof paymentStates)[number];

export const paymentMachine: StateMachine<PaymentState> = {
  name: 'payment_intent',
  initial: 'pending',
  states: paymentStates,
  terminal: ['captured', 'failed', 'expired', 'cancelled', 'review_required'],
  transitions: [
    { from: 'pending', to: 'requires_action', actors: ['system'] },
    {
      from: 'pending',
      to: 'captured',
      actors: ['system'],
      guard: 'webhook.verified_and_amount_matches',
    },
    { from: 'pending', to: 'failed', actors: ['system'], guard: 'provider.failure' },
    { from: 'pending', to: 'expired', actors: ['system', 'finance'] },
    { from: 'pending', to: 'cancelled', actors: ['system', 'finance', 'customer'] },
    {
      from: 'pending',
      to: 'review_required',
      actors: ['system'],
      guard: 'webhook.amount_currency_or_state_mismatch',
    },
    {
      from: 'requires_action',
      to: 'captured',
      actors: ['system'],
      guard: 'webhook.verified_and_amount_matches',
    },
    { from: 'requires_action', to: 'failed', actors: ['system'] },
    { from: 'requires_action', to: 'expired', actors: ['system', 'finance'] },
    { from: 'requires_action', to: 'cancelled', actors: ['system', 'finance'] },
    { from: 'requires_action', to: 'review_required', actors: ['system'] },
  ],
};

export const refundStates = [
  'requested',
  'approved',
  'processing',
  'completed',
  'failed',
  'rejected',
  'cancelled',
] as const;
export type RefundState = (typeof refundStates)[number];

export const refundMachine: StateMachine<RefundState> = {
  name: 'refund',
  initial: 'requested',
  states: refundStates,
  terminal: ['completed', 'failed', 'rejected', 'cancelled'],
  transitions: [
    {
      from: 'requested',
      to: 'approved',
      actors: ['finance', 'administrator'],
      guard: 'refund.second_approver_or_below_threshold',
    },
    {
      from: 'requested',
      to: 'rejected',
      actors: ['finance', 'administrator'],
      reasonRequired: true,
    },
    { from: 'requested', to: 'cancelled', actors: ['customer', 'finance', 'administrator'] },
    { from: 'approved', to: 'processing', actors: ['system', 'finance'] },
    {
      from: 'approved',
      to: 'cancelled',
      actors: ['finance', 'administrator'],
      reasonRequired: true,
    },
    { from: 'processing', to: 'completed', actors: ['system'], guard: 'provider.refund_confirmed' },
    { from: 'processing', to: 'failed', actors: ['system'], reasonRequired: true },
    {
      from: 'failed',
      to: 'processing',
      actors: ['finance', 'administrator'],
      guard: 'refund.retry_budget',
    },
  ],
};

export type MachineName = 'booking' | 'quote' | 'payment_intent' | 'refund';

export interface TransitionResult {
  ok: boolean;
  code?: 'ILLEGAL_TRANSITION' | 'ACTOR_NOT_ALLOWED' | 'REASON_REQUIRED';
  message?: string;
}

/** Validate a transition against the machine and the acting role. */
export function canTransition<S extends string>(
  machine: StateMachine<S>,
  from: string,
  to: string,
  actor: Role,
  reason?: string,
): TransitionResult {
  if (!machine.states.includes(from as S) || !machine.states.includes(to as S)) {
    return { ok: false, code: 'ILLEGAL_TRANSITION', message: `Unknown state ${from} -> ${to}` };
  }
  const transition = machine.transitions.find((item) => item.from === from && item.to === to);
  if (!transition) {
    return {
      ok: false,
      code: 'ILLEGAL_TRANSITION',
      message: `${machine.name}: ${from} -> ${to} is not allowed`,
    };
  }
  if (!transition.actors.includes(actor)) {
    return {
      ok: false,
      code: 'ACTOR_NOT_ALLOWED',
      message: `${actor} cannot move ${from} -> ${to}`,
    };
  }
  if (transition.reasonRequired && !reason?.trim()) {
    return {
      ok: false,
      code: 'REASON_REQUIRED',
      message: 'A reason is required for this transition',
    };
  }
  return { ok: true };
}

export const machines = {
  booking: bookingMachine,
  quote: quoteMachine,
  payment_intent: paymentMachine,
  refund: refundMachine,
} as const;

/** Stable state rank used so late/out-of-order webhooks never regress payment state. */
export const paymentStateRank: Record<PaymentState, number> = {
  pending: 0,
  requires_action: 1,
  captured: 3,
  failed: 3,
  expired: 3,
  cancelled: 3,
  review_required: 4,
};
