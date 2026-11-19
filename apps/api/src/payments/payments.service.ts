import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { type Selectable, type Transaction } from 'kysely';
import {
  bookingMachine,
  canTransition,
  paymentStateRank,
  refundMachine,
  type RefundState,
} from '@buraidah/contracts';
import { InjectDb } from '../db/db.module';
import type { Database, Db, PaymentIntentsTable } from '../db/schema';
import { AppError, conflict, forbidden, notFound, unauthorized } from '../common/errors';
import { writeAudit, enqueueOutbox } from '../common/audit';
import {
  findIdempotentReplay,
  requireIdempotencyKey,
  requestHash,
  saveIdempotent,
} from '../common/idempotency';
import { loadConfig } from '../config';
import { PAYMENT_PROVIDER, type PaymentProvider, type PaymentWebhookEvent } from './provider';
import { SettingsService } from '../modules/settings/settings.service';
import type { AuthUser } from '../common/auth-context';
import { logger } from '../common/logger';

type IntentRow = Selectable<PaymentIntentsTable>;

@Injectable()
export class PaymentsService {
  private readonly config = loadConfig();

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly settings: SettingsService,
  ) {}

  async createIntent(user: AuthUser, bookingId: string, idempotencyHeader: string | undefined) {
    if (await this.settings.killSwitch('payments')) {
      throw new AppError(503, 'KILL_SWITCH_ACTIVE', 'Payments are paused right now');
    }
    const key = requireIdempotencyKey(idempotencyHeader);
    const idempotency = {
      userId: user.id,
      endpoint: `POST /bookings/${bookingId}/payment-intent`,
      key,
      requestHash: requestHash({ bookingId }),
    };
    const replay = await findIdempotentReplay<unknown>(this.db, idempotency);
    if (replay) return replay.body;

    const booking = await this.db
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', bookingId)
      .where('customer_id', '=', user.id)
      .executeTakeFirst();
    if (!booking) throw notFound('Booking not found');
    if (booking.status !== 'awaiting_payment') {
      throw conflict('ILLEGAL_TRANSITION', 'This booking is not awaiting payment');
    }
    if (booking.total_halalas <= 0)
      throw conflict('PAYMENT_MISMATCH', 'This booking has no payable balance');

    const existing = await this.db
      .selectFrom('payment_intents')
      .selectAll()
      .where('booking_id', '=', booking.id)
      .where('status', 'in', ['pending', 'requires_action'])
      .executeTakeFirst();
    if (existing) return this.intentResponse(existing);

    const intentId = randomUUID();
    const providerIntent = await this.provider.createIntent({
      intentId,
      amountHalalas: booking.total_halalas,
      currency: 'SAR',
      bookingReference: booking.booking_number,
    });
    const expiryMinutes = this.config.PAYMENT_INTENT_TTL_MINUTES;

    const inserted = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('payment_intents')
        .values({
          id: intentId,
          booking_id: booking.id,
          amount_halalas: booking.total_halalas,
          currency: 'SAR',
          status: providerIntent.status,
          provider: this.provider.name,
          provider_intent_id: providerIntent.providerIntentId,
          checkout_url: providerIntent.checkoutUrl,
          expires_at: new Date(Date.now() + expiryMinutes * 60_000),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await enqueueOutbox(trx, {
        eventType: 'payment.pending',
        aggregateType: 'payment_intent',
        aggregateId: row.id,
        payload: { intentId: row.id, bookingId: booking.id },
        dedupeKey: `payment-pending:${row.id}`,
      });
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'payment.intent_created',
        entityType: 'payment_intent',
        entityId: row.id,
        metadata: { bookingId: booking.id, amountHalalas: row.amount_halalas },
      });
      await saveIdempotent(trx, idempotency, { status: 201, body: this.intentResponse(row) });
      return row;
    });
    return this.intentResponse(inserted);
  }

  private intentResponse(row: IntentRow) {
    return {
      intentId: row.id,
      bookingId: row.booking_id,
      status: row.status,
      amountHalalas: row.amount_halalas,
      currency: row.currency,
      provider: row.provider,
      checkoutUrl: row.checkout_url,
      expiresAt: row.expires_at,
      attempts: row.attempts,
      noteAr: 'نجاح الدفع يُثبت فقط بعد تأكيد المزوّد. لا تعتمد شاشة النجاح وحدها.',
    };
  }

  async handleWebhook(providerName: string, rawBody: Buffer, signature: string | undefined) {
    if (providerName !== this.provider.name) throw notFound('Unknown payment provider');
    let event: PaymentWebhookEvent;
    try {
      event = this.provider.verifyWebhook(rawBody, signature);
    } catch {
      throw unauthorized('Invalid webhook signature');
    }

    return this.db.transaction().execute(async (trx) => {
      const insertedEvent = await trx
        .insertInto('payment_events')
        .values({
          provider: this.provider.name,
          provider_event_id: event.eventId,
          type: event.type,
          amount_halalas: event.amountHalalas,
          currency: event.currency,
          signature_verified: true,
          payload: JSON.stringify(event.payload),
        })
        .onConflict((oc) => oc.columns(['provider', 'provider_event_id']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!insertedEvent) return { received: true, duplicate: true };

      const intent = await trx
        .selectFrom('payment_intents')
        .selectAll()
        .where('provider_intent_id', '=', event.providerIntentId)
        .forUpdate()
        .executeTakeFirst();
      if (!intent) {
        await this.finishEvent(trx, insertedEvent.id, null, 'unknown_intent');
        return { received: true, outcome: 'unknown_intent' };
      }
      await trx
        .updateTable('payment_events')
        .set({ intent_id: intent.id })
        .where('id', '=', insertedEvent.id)
        .execute();

      if (event.amountHalalas !== intent.amount_halalas || event.currency !== intent.currency) {
        if (paymentStateRank[intent.status] < paymentStateRank.review_required) {
          await trx
            .updateTable('payment_intents')
            .set({ status: 'review_required' })
            .where('id', '=', intent.id)
            .execute();
        }
        await this.finishEvent(
          trx,
          insertedEvent.id,
          intent.id,
          'amount_currency_mismatch_requires_review',
        );
        await enqueueOutbox(trx, {
          eventType: 'alert.payment_mismatch',
          aggregateType: 'payment_intent',
          aggregateId: intent.id,
          payload: {
            intentId: intent.id,
            expected: intent.amount_halalas,
            received: event.amountHalalas,
          },
          dedupeKey: `payment-mismatch:${insertedEvent.id}`,
        });
        return { received: true, outcome: 'review_required' };
      }

      if (event.type === 'payment.failed') {
        if (intent.status === 'captured') {
          await this.finishEvent(trx, insertedEvent.id, intent.id, 'ignored_after_capture');
          return { received: true, outcome: 'ignored_after_capture' };
        }
        const attempts = intent.attempts + 1;
        await trx
          .insertInto('payment_attempts')
          .values({
            intent_id: intent.id,
            status: 'failed',
            amount_halalas: intent.amount_halalas,
            error_code: 'provider_declined',
          })
          .execute();
        if (attempts >= 3) {
          await trx
            .updateTable('payment_intents')
            .set({ status: 'failed', attempts })
            .where('id', '=', intent.id)
            .execute();
          await this.transitionBooking(trx, intent.booking_id, 'payment_failed', null);
          await enqueueOutbox(trx, {
            eventType: 'booking.payment_failed',
            aggregateType: 'booking',
            aggregateId: intent.booking_id,
            payload: { bookingId: intent.booking_id },
            dedupeKey: `payment-failed:${intent.id}`,
          });
        } else {
          await trx
            .updateTable('payment_intents')
            .set({ attempts })
            .where('id', '=', intent.id)
            .execute();
        }
        await this.finishEvent(
          trx,
          insertedEvent.id,
          intent.id,
          attempts >= 3 ? 'payment_failed' : 'retry_allowed',
        );
        return { received: true, outcome: attempts >= 3 ? 'payment_failed' : 'retry_allowed' };
      }

      if (event.type === 'payment.captured') {
        await this.capture(trx, intent, insertedEvent.id);
        return { received: true, outcome: 'captured' };
      }

      await this.finishEvent(trx, insertedEvent.id, intent.id, 'ignored');
      return { received: true, outcome: 'ignored' };
    });
  }

  private async capture(trx: Transaction<Database>, intent: IntentRow, eventId: string) {
    if (intent.status === 'captured') {
      await this.finishEvent(trx, eventId, intent.id, 'duplicate_capture');
      return;
    }
    // Late capture after failure/expiry: reinstate only if the slot is still free.
    const late = ['failed', 'expired', 'cancelled'].includes(intent.status);
    const booking = await trx
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', intent.booking_id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const taken = late
      ? await trx
          .selectFrom('bookings')
          .select('id')
          .where('id', '!=', booking.id)
          .where('zone_id', '=', booking.zone_id)
          .where('slot_start', '<', booking.slot_end)
          .where('slot_end', '>', booking.slot_start)
          .where('status', 'in', [
            'confirmed',
            'assigned',
            'en_route',
            'arrived',
            'in_progress',
            'issue_reported',
          ])
          .executeTakeFirst()
      : undefined;

    await trx
      .updateTable('payment_intents')
      .set({ status: 'captured', attempts: intent.attempts + 1 })
      .where('id', '=', intent.id)
      .execute();
    await trx
      .insertInto('payment_attempts')
      .values({
        intent_id: intent.id,
        status: 'captured',
        amount_halalas: intent.amount_halalas,
        provider_reference: intent.provider_intent_id,
      })
      .execute();
    await trx
      .insertInto('ledger_entries')
      .values({
        booking_id: intent.booking_id,
        intent_id: intent.id,
        kind: 'capture',
        amount_halalas: intent.amount_halalas,
        provider_reference: intent.provider_intent_id,
        note: 'captured payment',
      })
      .execute();

    if (taken) {
      await this.transitionBooking(trx, booking.id, 'refund_pending', 'late_capture_slot_taken');
      const systemUserId = await this.settings.get<string | null>('system_user_id', null);
      if (systemUserId) {
        await trx
          .insertInto('refunds')
          .values({
            booking_id: booking.id,
            payment_intent_id: intent.id,
            amount_halalas: intent.amount_halalas,
            status: 'approved',
            reason: 'late_capture_slot_taken',
            requested_by: systemUserId,
            approved_by: null,
          })
          .execute();
      }
      await enqueueOutbox(trx, {
        eventType: 'alert.late_capture_refund',
        aggregateType: 'booking',
        aggregateId: booking.id,
        payload: { bookingId: booking.id, intentId: intent.id },
        dedupeKey: `late-capture:${intent.id}`,
      });
      await this.finishEvent(trx, eventId, intent.id, 'late_capture_refund_required');
      return;
    }

    if (
      ['awaiting_payment', 'payment_failed', 'draft', 'quote_requested'].includes(booking.status)
    ) {
      await this.transitionBooking(trx, booking.id, 'confirmed', null);
    }
    await this.issueReceipt(trx, booking, intent);
    await trx
      .insertInto('state_transitions')
      .values({
        entity_type: 'payment_intent',
        entity_id: intent.id,
        from_state: intent.status,
        to_state: 'captured',
        actor_role: 'system',
        reason: 'verified_provider_webhook',
        metadata: {},
      })
      .execute();
    await this.finishEvent(trx, eventId, intent.id, 'captured');
    await enqueueOutbox(trx, {
      eventType: 'payment.captured',
      aggregateType: 'booking',
      aggregateId: booking.id,
      payload: { bookingId: booking.id, intentId: intent.id },
      dedupeKey: `payment-captured:${intent.id}`,
    });
  }

  /** System transition validated against the booking state machine. */
  private async transitionBooking(
    trx: Transaction<Database>,
    bookingId: string,
    to: 'confirmed' | 'payment_failed' | 'refund_pending',
    reason: string | null,
  ) {
    const booking = await trx
      .selectFrom('bookings')
      .select(['status'])
      .where('id', '=', bookingId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const check = canTransition(
      bookingMachine,
      booking.status,
      to,
      'system',
      reason ?? 'verified_payment',
    );
    if (!check.ok) {
      throw new AppError(
        409,
        'ILLEGAL_TRANSITION',
        `Booking cannot move ${booking.status} -> ${to}`,
      );
    }
    await trx.updateTable('bookings').set({ status: to }).where('id', '=', bookingId).execute();
    await trx
      .insertInto('state_transitions')
      .values({
        entity_type: 'booking',
        entity_id: bookingId,
        from_state: booking.status,
        to_state: to,
        actor_role: 'system',
        reason: reason ?? 'verified_payment',
        metadata: {},
      })
      .execute();
  }

  private async finishEvent(
    trx: Transaction<Database>,
    eventId: string,
    intentId: string | null,
    outcome: string,
  ) {
    await trx
      .updateTable('payment_events')
      .set({ processed_at: new Date(), outcome, ...(intentId ? { intent_id: intentId } : {}) })
      .where('id', '=', eventId)
      .execute();
    logger.info({ paymentEventId: eventId, outcome }, 'payment webhook processed');
  }

  private async issueReceipt(
    trx: Transaction<Database>,
    booking: {
      id: string;
      customer_id: string;
      subtotal_halalas: number;
      discount_halalas: number;
      tax_halalas: number;
      total_halalas: number;
      booking_number: string;
    },
    intent: IntentRow,
  ) {
    const existing = await trx
      .selectFrom('invoices')
      .select('id')
      .where('payment_intent_id', '=', intent.id)
      .where('kind', '=', 'receipt')
      .executeTakeFirst();
    if (existing) return;

    const sequence = await trx
      .selectFrom('invoice_sequences')
      .select(['next_number'])
      .where('series', '=', 'RCPT')
      .forUpdate()
      .executeTakeFirstOrThrow();
    const number = `RCPT-${new Date().getFullYear()}-${String(sequence.next_number).padStart(6, '0')}`;
    await trx
      .updateTable('invoice_sequences')
      .set({ next_number: sequence.next_number + 1, updated_at: new Date() })
      .where('series', '=', 'RCPT')
      .execute();

    const items = await trx
      .selectFrom('booking_items')
      .selectAll()
      .where('booking_id', '=', booking.id)
      .orderBy('sort')
      .execute();
    await trx
      .insertInto('invoices')
      .values({
        booking_id: booking.id,
        payment_intent_id: intent.id,
        series: 'RCPT',
        number,
        kind: 'receipt',
        subtotal_halalas: booking.subtotal_halalas,
        discount_halalas: booking.discount_halalas,
        tax_halalas: booking.tax_halalas,
        total_halalas: booking.total_halalas,
        buyer_snapshot: { customerRef: booking.customer_id },
        seller_snapshot: {
          nameAr: 'شركة خدمات بريدة المنزلية (بيانات تجريبية)',
          isSample: true,
          taxNumber: null,
          noteAr: 'إيصال وليس فاتورة ضريبية. لا يتم إصدار فاتورة ضريبية حتى اعتماد المحاسب.',
        },
        line_snapshot: JSON.stringify(
          items.map((item) => ({
            descriptionAr: item.description_ar,
            quantity: item.quantity,
            unitHalalas: item.unit_price_halalas,
            totalHalalas: item.line_total_halalas,
          })),
        ),
      })
      .onConflict((oc) => oc.doNothing())
      .execute();
    await enqueueOutbox(trx, {
      eventType: 'receipt.issued',
      aggregateType: 'invoice',
      aggregateId: booking.id,
      payload: { bookingId: booking.id, receiptNumber: number },
      dedupeKey: `receipt:${intent.id}`,
    });
  }

  async findIntent(intentId: string) {
    return this.db
      .selectFrom('payment_intents')
      .selectAll()
      .where('id', '=', intentId)
      .executeTakeFirst();
  }

  async receiptForBooking(user: AuthUser, bookingId: string) {
    const booking = await this.db
      .selectFrom('bookings')
      .select(['id', 'customer_id'])
      .where('id', '=', bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Booking not found');
    if (
      booking.customer_id !== user.id &&
      !['administrator', 'finance', 'support'].includes(user.role)
    ) {
      throw forbidden('This receipt belongs to another customer');
    }
    const invoice = await this.db
      .selectFrom('invoices')
      .selectAll()
      .where('booking_id', '=', bookingId)
      .where('kind', '=', 'receipt')
      .executeTakeFirst();
    if (!invoice) throw notFound('Receipt not issued yet');
    return {
      id: invoice.id,
      number: invoice.number,
      kind: 'receipt' as const,
      labelAr: 'إيصال',
      subtotalHalalas: invoice.subtotal_halalas,
      discountHalalas: invoice.discount_halalas,
      taxHalalas: invoice.tax_halalas,
      totalHalalas: invoice.total_halalas,
      currency: invoice.currency,
      issuedAt: invoice.issued_at,
      buyer: invoice.buyer_snapshot,
      seller: invoice.seller_snapshot,
      noteAr: 'هذا إيصال وليس فاتورة ضريبية. توليد الفواتير الضريبية يتطلب اعتماد المحاسب.',
    };
  }

  async requestRefund(
    user: AuthUser,
    bookingId: string,
    amountHalalas: number,
    reason: string,
    stepUpVerified: boolean,
  ) {
    void stepUpVerified;
    return this.db.transaction().execute(async (trx) => {
      const intent = await trx
        .selectFrom('payment_intents')
        .selectAll()
        .where('booking_id', '=', bookingId)
        .where('status', '=', 'captured')
        .forUpdate()
        .executeTakeFirst();
      if (!intent) throw notFound('No captured payment for this booking');
      const totals = await this.refundable(trx, intent.id);
      if (amountHalalas > totals.refundableHalalas) {
        throw conflict(
          'REFUND_EXCEEDS_CAPTURED',
          `Refundable amount is ${totals.refundableHalalas} halalas after captured, refunded and pending amounts`,
        );
      }
      const refund = await trx
        .insertInto('refunds')
        .values({
          booking_id: bookingId,
          payment_intent_id: intent.id,
          amount_halalas: amountHalalas,
          status: 'requested',
          reason,
          requested_by: user.id,
        })
        .returning(['id', 'status'])
        .executeTakeFirstOrThrow();
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'refund.requested',
        entityType: 'refund',
        entityId: refund.id,
        metadata: { bookingId, amountHalalas, reason },
      });
      return { id: refund.id, status: refund.status, refundableHalalas: totals.refundableHalalas };
    });
  }

  private async refundable(trx: Transaction<Database>, intentId: string) {
    const captured = await trx
      .selectFrom('ledger_entries')
      .select(({ fn }) => fn.sum<number>('amount_halalas').as('total'))
      .where('intent_id', '=', intentId)
      .where('kind', '=', 'capture')
      .executeTakeFirst();
    const refunded = await trx
      .selectFrom('refunds')
      .select(({ fn }) => fn.sum<number>('amount_halalas').as('total'))
      .where('payment_intent_id', '=', intentId)
      .where('status', 'in', ['requested', 'approved', 'processing', 'completed'])
      .executeTakeFirst();
    const capturedHalalas = captured?.total ?? 0;
    const heldHalalas = refunded?.total ?? 0;
    return { capturedHalalas, heldHalalas, refundableHalalas: capturedHalalas - heldHalalas };
  }

  async approveRefund(user: AuthUser, refundId: string, approve: boolean, reason: string) {
    return this.db.transaction().execute(async (trx) => {
      const refund = await trx
        .selectFrom('refunds')
        .selectAll()
        .where('id', '=', refundId)
        .forUpdate()
        .executeTakeFirst();
      if (!refund) throw notFound('Refund not found');
      if (refund.status !== 'requested')
        throw conflict('ILLEGAL_TRANSITION', 'This refund is not awaiting approval');
      if (refund.requested_by === user.id)
        throw conflict('REFUND_SELF_APPROVAL', 'Nobody may approve their own refund');

      if (!approve) {
        const check = canTransition(refundMachine, refund.status, 'rejected', user.role, reason);
        if (!check.ok) throw conflict('ILLEGAL_TRANSITION', check.message ?? 'Rejected');
        await trx
          .updateTable('refunds')
          .set({ status: 'rejected', approved_by: user.id })
          .where('id', '=', refund.id)
          .execute();
        await writeAudit(trx, {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'refund.rejected',
          entityType: 'refund',
          entityId: refund.id,
          metadata: { reason },
        });
        return { id: refund.id, status: 'rejected' as RefundState };
      }

      const threshold = await this.settings.getNumber(
        'refund_second_approver_threshold_halalas',
        50000,
      );
      if (refund.amount_halalas >= threshold && user.role !== 'administrator') {
        throw conflict(
          'REFUND_SELF_APPROVAL',
          'Refunds at or above the threshold need an administrator as second approver',
        );
      }
      await trx
        .updateTable('refunds')
        .set({ status: 'approved', approved_by: user.id })
        .where('id', '=', refund.id)
        .execute();

      const intent = await trx
        .selectFrom('payment_intents')
        .selectAll()
        .where('id', '=', refund.payment_intent_id)
        .executeTakeFirstOrThrow();
      const providerRefund = await this.provider.refund({
        providerIntentId: intent.provider_intent_id ?? '',
        amountHalalas: refund.amount_halalas,
        refundReference: refund.id,
      });
      await trx
        .updateTable('refunds')
        .set({
          status: providerRefund.status === 'completed' ? 'completed' : 'processing',
          provider_refund_id: providerRefund.providerRefundId,
          completed_at: providerRefund.status === 'completed' ? new Date() : null,
        })
        .where('id', '=', refund.id)
        .execute();
      if (providerRefund.status === 'completed') {
        await trx
          .insertInto('ledger_entries')
          .values({
            booking_id: refund.booking_id,
            intent_id: refund.payment_intent_id,
            refund_id: refund.id,
            kind: 'refund',
            amount_halalas: -refund.amount_halalas,
            provider_reference: providerRefund.providerRefundId,
            note: 'refund completed',
            created_by: user.id,
          })
          .execute();
        await this.issueCreditNote(trx, refund, user.id);
        const totals = await this.refundable(trx, refund.payment_intent_id);
        if (totals.refundableHalalas <= 0) {
          await trx
            .updateTable('bookings')
            .set({ status: 'refunded' })
            .where('id', '=', refund.booking_id)
            .execute();
        }
      }
      await enqueueOutbox(trx, {
        eventType: 'refund.completed',
        aggregateType: 'refund',
        aggregateId: refund.id,
        payload: {
          refundId: refund.id,
          bookingId: refund.booking_id,
          amountHalalas: refund.amount_halalas,
        },
        dedupeKey: `refund-completed:${refund.id}`,
      });
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'refund.approved',
        entityType: 'refund',
        entityId: refund.id,
        metadata: { amountHalalas: refund.amount_halalas, reason },
      });
      return {
        id: refund.id,
        status: providerRefund.status === 'completed' ? 'completed' : 'processing',
      };
    });
  }

  private async issueCreditNote(
    trx: Transaction<Database>,
    refund: { id: string; booking_id: string; payment_intent_id: string; amount_halalas: number },
    userId: string,
  ) {
    const existing = await trx
      .selectFrom('invoices')
      .select('id')
      .where('refund_id', '=', refund.id)
      .where('kind', '=', 'credit_note')
      .executeTakeFirst();
    if (existing) return;
    const receipt = await trx
      .selectFrom('invoices')
      .selectAll()
      .where('payment_intent_id', '=', refund.payment_intent_id)
      .where('kind', '=', 'receipt')
      .executeTakeFirst();
    const sequence = await trx
      .selectFrom('invoice_sequences')
      .select('next_number')
      .where('series', '=', 'CN')
      .forUpdate()
      .executeTakeFirstOrThrow();
    await trx
      .updateTable('invoice_sequences')
      .set({ next_number: sequence.next_number + 1 })
      .where('series', '=', 'CN')
      .execute();
    await trx
      .insertInto('invoices')
      .values({
        booking_id: refund.booking_id,
        payment_intent_id: refund.payment_intent_id,
        series: 'CN',
        number: `CN-${new Date().getFullYear()}-${String(sequence.next_number).padStart(6, '0')}`,
        kind: 'credit_note',
        subtotal_halalas: -refund.amount_halalas,
        discount_halalas: 0,
        tax_halalas: 0,
        total_halalas: -refund.amount_halalas,
        buyer_snapshot: receipt?.buyer_snapshot ?? {},
        seller_snapshot: receipt?.seller_snapshot ?? {},
        line_snapshot: JSON.stringify([
          { descriptionAr: 'استرداد', totalHalalas: -refund.amount_halalas },
        ]),
        related_invoice_id: receipt?.id ?? null,
        refund_id: refund.id,
      })
      .execute();
    await writeAudit(trx, {
      actorUserId: userId,
      actorRole: 'finance',
      action: 'credit_note.issued',
      entityType: 'refund',
      entityId: refund.id,
      metadata: { bookingId: refund.booking_id },
    });
  }

  async reconciliation(user: AuthUser) {
    const captured = await this.db
      .selectFrom('ledger_entries')
      .select(['id', 'booking_id', 'intent_id', 'amount_halalas'])
      .where('kind', '=', 'capture')
      .execute();
    const intents = await this.db
      .selectFrom('payment_intents')
      .select(['id', 'status', 'amount_halalas', 'provider_intent_id'])
      .where('provider', '=', this.provider.name)
      .execute();
    const details: Array<{ class: string; intentId: string | null; bookingId: string | null }> = [];
    for (const intent of intents) {
      if (intent.status === 'captured') {
        const entry = captured.find((row) => row.intent_id === intent.id);
        if (!entry) details.push({ class: 'missing_local', intentId: intent.id, bookingId: null });
      }
      if ((intent.status === 'pending' || intent.status === 'requires_action') && intent.id) {
        const age = await this.db
          .selectFrom('payment_intents')
          .select('created_at')
          .where('id', '=', intent.id)
          .executeTakeFirst();
        if (
          age &&
          Date.now() - age.created_at.getTime() > this.config.RECONCILE_AFTER_MINUTES * 60_000
        ) {
          details.push({ class: 'pending_too_long', intentId: intent.id, bookingId: null });
        }
      }
    }
    for (const entry of captured) {
      if (entry.intent_id && !intents.some((intent) => intent.id === entry.intent_id)) {
        details.push({
          class: 'missing_provider',
          intentId: entry.intent_id,
          bookingId: entry.booking_id,
        });
      }
    }
    const run = await this.db
      .insertInto('reconciliation_runs')
      .values({
        status: 'completed',
        finished_at: new Date(),
        matched: intents.filter(
          (intent) =>
            intent.status === 'captured' && captured.some((entry) => entry.intent_id === intent.id),
        ).length,
        mismatched: details.length,
        details: JSON.stringify(details),
      })
      .returning(['id', 'matched', 'mismatched', 'finished_at'])
      .executeTakeFirstOrThrow();
    await writeAudit(this.db, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'finance.reconciliation_run',
      entityType: 'reconciliation_run',
      entityId: run.id,
      metadata: { mismatched: details.length },
    });
    return {
      id: run.id,
      matched: run.matched,
      mismatched: run.mismatched,
      finishedAt: run.finished_at,
      details,
    };
  }

  async createComplimentaryBooking(user: AuthUser, bookingId: string, requestId: string) {
    return this.db.transaction().execute(async (trx) => {
      const booking = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', bookingId)
        .forUpdate()
        .executeTakeFirst();
      if (!booking) throw notFound('Booking not found');
      if (!['confirmed', 'awaiting_payment'].includes(booking.status)) {
        throw conflict(
          'ILLEGAL_TRANSITION',
          'Complimentary bookings must be confirmed or awaiting payment',
        );
      }
      await trx
        .updateTable('bookings')
        .set({
          payment_terms_approved: true,
          status: 'confirmed',
          total_halalas: 0,
          discount_halalas: booking.subtotal_halalas - booking.tax_halalas,
        })
        .where('id', '=', booking.id)
        .execute();
      await trx
        .insertInto('ledger_entries')
        .values({
          booking_id: booking.id,
          kind: 'complimentary',
          amount_halalas: 0,
          note: 'finance complimentary booking',
          created_by: user.id,
        })
        .execute();
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'booking.complimentary_created',
        entityType: 'booking',
        entityId: booking.id,
        requestId,
        metadata: { previousTotal: booking.total_halalas },
      });
      return { id: booking.id, status: 'confirmed', totalHalalas: 0 };
    });
  }

  async financeOverview() {
    const intents = await this.db
      .selectFrom('payment_intents')
      .select([
        'id',
        'booking_id',
        'status',
        'amount_halalas',
        'provider',
        'provider_intent_id',
        'created_at',
      ])
      .orderBy('created_at', 'desc')
      .limit(200)
      .execute();
    const refunds = await this.db
      .selectFrom('refunds')
      .select(['id', 'booking_id', 'amount_halalas', 'status', 'reason', 'created_at'])
      .orderBy('created_at', 'desc')
      .limit(200)
      .execute();
    const totals = await this.db
      .selectFrom('ledger_entries')
      .select(({ fn }) => [fn.sum<number>('amount_halalas').as('net')])
      .executeTakeFirst();
    return {
      intents: intents.map((row) => ({
        id: row.id,
        bookingId: row.booking_id,
        status: row.status,
        amountHalalas: row.amount_halalas,
        provider: row.provider,
        providerReference: row.provider_intent_id,
        createdAt: row.created_at,
      })),
      refunds: refunds.map((row) => ({
        id: row.id,
        bookingId: row.booking_id,
        amountHalalas: row.amount_halalas,
        status: row.status,
        reason: row.reason,
        createdAt: row.created_at,
      })),
      ledgerNetHalalas: totals?.net ?? 0,
    };
  }
}
