import { sql } from 'kysely';
import type { Db } from '../db/schema';
import { logger } from '../common/logger';
import { nextAttemptAt, planEvent, retryDelaySeconds, type EventPlan } from './notification-plan';
import type { NotificationDelivery, NotificationSender } from './notification-sender';
import { deliveryAttemptsTotal, outboxEventsTotal, pollDuration } from './metrics';

export interface ClaimedEvent {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  dedupe_key: string;
  attempts: number;
}

interface BookingContext {
  id: string;
  booking_number: string;
  customer_id: string;
  status: string;
  slot_start: Date;
  total_halalas: number;
  phone: string | null;
  preferred_language: 'ar' | 'en';
}

export interface WorkerDependencies {
  db: Db;
  sender: NotificationSender;
  maxAttempts: number;
}

const DELIVERY_KEYS = [
  'bookingId',
  'intentId',
  'refundId',
  'quoteId',
  'receiptNumber',
  'slotStart',
  'amountHalalas',
  'type',
  'budget',
  'expected',
  'received',
  'rating',
] as const;

function payloadValue(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function safeDetails(payload: Record<string, unknown>): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  for (const key of DELIVERY_KEYS) {
    if (payload[key] !== undefined) details[key] = payload[key];
  }
  return details;
}

function bookingIdFor(event: ClaimedEvent): string | null {
  if (event.aggregate_type === 'booking') return event.aggregate_id;
  return payloadValue(event.payload, 'bookingId');
}

async function loadBooking(db: Db, bookingId: string): Promise<BookingContext | null> {
  return (
    (await db
      .selectFrom('bookings')
      .innerJoin('users', 'users.id', 'bookings.customer_id')
      .leftJoin('customer_profiles', 'customer_profiles.user_id', 'users.id')
      .select([
        'bookings.id',
        'bookings.booking_number',
        'bookings.customer_id',
        'bookings.status',
        'bookings.slot_start',
        'bookings.total_halalas',
        'users.phone',
        sql<'ar' | 'en'>`coalesce(customer_profiles.preferred_language, 'ar')`.as(
          'preferred_language',
        ),
      ])
      .where('bookings.id', '=', bookingId)
      .executeTakeFirst()) ?? null
  );
}

function customerData(
  event: ClaimedEvent,
  booking: BookingContext | null,
): Record<string, unknown> {
  if (booking?.status === 'support') {
    return {
      eventType: event.event_type,
      ticketNumber: booking.booking_number,
      ...safeDetails(event.payload),
    };
  }
  return {
    eventType: event.event_type,
    ...(booking
      ? {
          bookingId: booking.id,
          bookingNumber: booking.booking_number,
          status: booking.status,
          slotStart: booking.slot_start.toISOString(),
          totalHalalas: booking.total_halalas,
        }
      : {}),
    currency: 'SAR',
    ...safeDetails(event.payload),
  };
}

async function prepareCustomerDelivery(
  db: Db,
  event: ClaimedEvent,
  plan: EventPlan,
  booking: BookingContext,
): Promise<NotificationDelivery | null> {
  if (!booking.phone) {
    throw new Error(`Customer ${booking.customer_id} has no phone number`);
  }
  const preferences = await db
    .selectFrom('notification_preferences')
    .select(['sms_fallback_enabled'])
    .where('user_id', '=', booking.customer_id)
    .executeTakeFirst();
  if (!plan.critical && preferences?.sms_fallback_enabled === false) {
    logger.info(
      { eventId: event.id, userId: booking.customer_id, template: plan.templateKey },
      'non-critical notification suppressed by preferences',
    );
    return null;
  }

  const data = customerData(event, booking);
  let notification = await db
    .selectFrom('notifications')
    .select(['id', 'status'])
    .where('outbox_event_id', '=', event.id)
    .where('user_id', '=', booking.customer_id)
    .where('channel', '=', 'sms')
    .executeTakeFirst();
  if (!notification) {
    notification = await db
      .insertInto('notifications')
      .values({
        user_id: booking.customer_id,
        channel: 'sms',
        template_key: plan.templateKey,
        payload: data,
        critical: plan.critical,
        outbox_event_id: event.id,
      })
      .returning(['id', 'status'])
      .executeTakeFirstOrThrow();
  }
  if (notification.status === 'sent') return null;

  return {
    notificationId: notification.id,
    eventId: event.id,
    channel: 'sms',
    templateKey: plan.templateKey,
    recipientPhone: booking.phone,
    critical: plan.critical,
    data,
    idempotencyKey: `outbox:${event.id}:notification:${notification.id}`,
  };
}

async function resolveRecipients(
  db: Db,
  event: ClaimedEvent,
  plan: EventPlan,
): Promise<{ customer: BookingContext | null; notifyOps: boolean }> {
  if (plan.supportRecipient) {
    const ticket = await db
      .selectFrom('support_tickets')
      .innerJoin('users', 'users.id', 'support_tickets.customer_id')
      .select(['support_tickets.ticket_number', 'support_tickets.customer_id', 'users.phone'])
      .where('support_tickets.id', '=', event.aggregate_id)
      .executeTakeFirst();
    if (!ticket) throw new Error(`Support ticket ${event.aggregate_id} does not exist`);
    const authorId = payloadValue(event.payload, 'authorId');
    const customerWrote = authorId === ticket.customer_id;
    return {
      customer: customerWrote
        ? null
        : {
            id: ticket.customer_id,
            booking_number: ticket.ticket_number,
            customer_id: ticket.customer_id,
            status: 'support',
            slot_start: new Date(0),
            total_halalas: 0,
            phone: ticket.phone,
            preferred_language: 'ar',
          },
      notifyOps: customerWrote,
    };
  }

  const bookingId = bookingIdFor(event);
  const booking = bookingId ? await loadBooking(db, bookingId) : null;
  if (plan.notifyCustomer && !booking) {
    throw new Error(`Booking ${bookingId ?? 'unknown'} does not exist`);
  }
  return { customer: booking, notifyOps: plan.notifyOps };
}

async function markNotificationFailed(db: Db, id: string, error: string): Promise<void> {
  await db
    .updateTable('notifications')
    .set((eb) => ({
      status: 'failed',
      last_error: error.slice(0, 1_000),
      attempts: eb('attempts', '+', 1) as never,
    }))
    .where('id', '=', id)
    .execute();
}

async function markNotificationSent(db: Db, id: string, providerReference: string): Promise<void> {
  await db
    .updateTable('notifications')
    .set((eb) => ({
      status: 'sent',
      provider_reference: providerReference,
      last_error: null,
      sent_at: new Date(),
      attempts: eb('attempts', '+', 1) as never,
    }))
    .where('id', '=', id)
    .execute();
}

export async function processEvent(deps: WorkerDependencies, event: ClaimedEvent): Promise<void> {
  const { db, sender } = deps;
  const plan = planEvent(event.event_type);
  const { customer, notifyOps } = await resolveRecipients(db, event, plan);

  const deliveries: NotificationDelivery[] = [];
  if (plan.notifyCustomer && customer) {
    const delivery = await prepareCustomerDelivery(db, event, plan, customer);
    if (delivery) deliveries.push(delivery);
  }
  if (notifyOps) {
    deliveries.push({
      notificationId: null,
      eventId: event.id,
      channel: 'ops',
      templateKey: plan.templateKey,
      recipientPhone: null,
      critical: plan.critical,
      data: {
        eventType: event.event_type,
        aggregateType: event.aggregate_type,
        aggregateId: event.aggregate_id,
        ...safeDetails(event.payload),
      },
      idempotencyKey: `outbox:${event.id}:ops`,
    });
  }

  for (const delivery of deliveries) {
    try {
      const result = await sender.send(delivery);
      deliveryAttemptsTotal.inc({ channel: delivery.channel, result: 'sent' });
      if (delivery.notificationId) {
        await markNotificationSent(db, delivery.notificationId, result.providerReference);
      }
    } catch (error) {
      deliveryAttemptsTotal.inc({ channel: delivery.channel, result: 'failed' });
      const message = error instanceof Error ? error.message : 'Notification delivery failed';
      if (delivery.notificationId) {
        await markNotificationFailed(db, delivery.notificationId, message);
      }
      throw error;
    }
  }

  await db
    .updateTable('outbox_events')
    .set({ status: 'processed', processed_at: new Date(), last_error: null })
    .where('id', '=', event.id)
    .execute();
  outboxEventsTotal.inc({ result: 'processed' });
  logger.info(
    { eventId: event.id, eventType: event.event_type, deliveries: deliveries.length },
    'outbox event processed',
  );
}

export async function failEvent(deps: WorkerDependencies, event: ClaimedEvent, error: unknown) {
  const { db } = deps;
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
  if (event.attempts >= deps.maxAttempts) {
    await db.transaction().execute(async (trx) => {
      await trx
        .insertInto('dead_letter_events')
        .values({
          outbox_event_id: event.id,
          event_type: event.event_type,
          payload: event.payload,
          error: message,
        })
        .execute();
      await trx
        .updateTable('outbox_events')
        .set({ status: 'failed', last_error: message })
        .where('id', '=', event.id)
        .execute();
    });
    outboxEventsTotal.inc({ result: 'dead_letter' });
    logger.error(
      { eventId: event.id, eventType: event.event_type, attempts: event.attempts, err: error },
      'outbox event moved to dead letter',
    );
    return;
  }
  outboxEventsTotal.inc({ result: 'retry' });
  const availableAt = nextAttemptAt(event.attempts);
  await db
    .updateTable('outbox_events')
    .set({ status: 'pending', available_at: availableAt, last_error: message })
    .where('id', '=', event.id)
    .execute();
  logger.warn(
    {
      eventId: event.id,
      eventType: event.event_type,
      attempts: event.attempts,
      retryInSeconds: retryDelaySeconds(event.attempts),
      err: error,
    },
    'outbox event scheduled for retry',
  );
}

export async function claimOutboxEvents(
  db: Db,
  visibilitySeconds: number,
  limit = 20,
): Promise<ClaimedEvent[]> {
  const result = await sql<ClaimedEvent>`
    UPDATE outbox_events
    SET status = 'processing',
        attempts = attempts + 1,
        available_at = now() + make_interval(secs => ${visibilitySeconds})
    WHERE id IN (
      SELECT id
      FROM outbox_events
      WHERE status IN ('pending', 'processing')
        AND available_at <= now()
      ORDER BY created_at ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, event_type, aggregate_type, aggregate_id, payload, dedupe_key, attempts
  `.execute(db);
  return result.rows;
}

export async function runWorkerOnce(
  deps: WorkerDependencies,
  limit = 20,
  visibilitySeconds = 300,
): Promise<number> {
  const stopTimer = pollDuration.startTimer();
  try {
    const events = await claimOutboxEvents(deps.db, visibilitySeconds, limit);
    for (const event of events) {
      try {
        await processEvent(deps, event);
      } catch (error) {
        await failEvent(deps, event, error);
      }
    }
    return events.length;
  } finally {
    stopTimer();
  }
}
