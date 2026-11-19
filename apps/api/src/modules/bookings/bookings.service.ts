import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import {
  bookingMachine,
  canTransition,
  type BookingState,
  type CreateBookingInput,
  type Role,
} from '@buraidah/contracts';
import { halalas, applyBasisPoints } from '@buraidah/money';
import { InjectDb } from '../../db/db.module';
import type { Database, Db } from '../../db/schema';
import { AppError, conflict, forbidden, notFound, badRequest } from '../../common/errors';
import { writeAudit, enqueueOutbox } from '../../common/audit';
import {
  findIdempotentReplay,
  requireIdempotencyKey,
  requestHash,
  saveIdempotent,
} from '../../common/idempotency';
import { PricingService } from '../pricing/pricing.service';
import { SettingsService, SETTING_KEYS } from '../settings/settings.service';
import type { AuthUser } from '../../common/auth-context';
import { loadConfig } from '../../config';
import { ObjectStorageService } from '../../common/storage';

interface BookingRow {
  id: string;
  booking_number: string;
  customer_id: string;
  status: BookingState;
  subtotal_halalas: number;
  discount_halalas: number;
  tax_halalas: number;
  total_halalas: number;
  slot_start: Date;
  slot_end: Date;
  duration_minutes: number;
  address_id: string | null;
  zone_id: string | null;
  notes: string | null;
  completion_code: string | null;
  pricing_hash: string;
  created_at: Date;
  completed_at: Date | null;
  cancelled_at: Date | null;
}

@Injectable()
export class BookingsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly pricing: PricingService,
    private readonly settings: SettingsService,
    private readonly storage: ObjectStorageService,
  ) {}

  async create(
    user: AuthUser,
    input: CreateBookingInput,
    idempotencyHeader: string | undefined,
    requestId: string,
  ) {
    const key = requireIdempotencyKey(idempotencyHeader);
    const idempotency = {
      userId: user.id,
      endpoint: 'POST /bookings',
      key,
      requestHash: requestHash(input),
    };
    const replay = await findIdempotentReplay<unknown>(this.db, idempotency);
    if (replay) return replay.body;

    if (await this.settings.killSwitch('bookings')) {
      throw new AppError(503, 'KILL_SWITCH_ACTIVE', 'Bookings are paused right now');
    }

    const computation = await this.pricing.compute({
      userId: user.id,
      items: input.items,
      addressId: input.addressId,
      ...(input.promotionCode ? { promotionCode: input.promotionCode } : {}),
    });
    if (computation.result.pricingHash !== input.pricingHash) {
      throw conflict('PRICE_CHANGED', 'The price changed. Review the new total before confirming.');
    }

    const targetStatus: BookingState = computation.result.quoteRequired
      ? 'quote_requested'
      : 'awaiting_payment';
    const slotStart = new Date(input.slotStart);
    if (Number.isNaN(slotStart.getTime()))
      throw badRequest('VALIDATION_ERROR', 'Invalid slot start');

    let booking: BookingRow;
    try {
      booking = await this.db.transaction().execute(async (trx) => {
        const hold = await trx
          .selectFrom('slot_holds')
          .selectAll()
          .where('id', '=', input.slotHoldId)
          .where('customer_id', '=', user.id)
          .forUpdate()
          .executeTakeFirst();
        if (!hold) throw badRequest('VALIDATION_ERROR', 'Slot hold not found');
        if (hold.status !== 'active' || hold.expires_at.getTime() < Date.now()) {
          throw conflict('SLOT_UNAVAILABLE', 'The slot hold expired. Choose a time again.');
        }
        if (hold.slot_start.getTime() !== slotStart.getTime()) {
          throw badRequest('VALIDATION_ERROR', 'The booking time does not match the slot hold');
        }
        if (computation.zoneId && hold.zone_id !== computation.zoneId) {
          throw badRequest('ADDRESS_OUT_OF_ZONE', 'The address is outside the held service zone');
        }

        const address = await sql<{
          id: string;
          label: string;
          district: string;
          street: string;
          building: string | null;
          notes: string | null;
          access_notes: string | null;
          lat: number | null;
          lng: number | null;
          zone_id: string | null;
          zone_name: string | null;
        }>`
          SELECT a.id, a.label, a.district, a.street, a.building, a.notes, a.access_notes,
                 ST_Y(a.geom) AS lat, ST_X(a.geom) AS lng, a.zone_id, z.name_ar AS zone_name
          FROM addresses a LEFT JOIN zones z ON z.id = a.zone_id
          WHERE a.id = ${input.addressId} AND a.customer_id = ${user.id} AND a.deleted_at IS NULL
        `.execute(trx);
        const snapshot = address.rows[0];
        if (!snapshot) throw notFound('Address not found');

        const policy = await this.db
          .selectFrom('services')
          .innerJoin(
            'cancellation_policies',
            'cancellation_policies.id',
            'services.cancellation_policy_id',
          )
          .select([
            'cancellation_policies.slug',
            'cancellation_policies.free_cancel_hours',
            'cancellation_policies.company_cancel_refund_bps',
            'cancellation_policies.late_cancel_refund_bps',
          ])
          .where('services.id', '=', input.items[0]!.serviceId)
          .executeTakeFirst();

        const seq = await sql<{
          nextval: string;
        }>`SELECT nextval('booking_number_seq') AS nextval`.execute(trx);
        const bookingNumber = `B-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${seq.rows[0]!.nextval}`;

        const inserted = await trx
          .insertInto('bookings')
          .values({
            booking_number: bookingNumber,
            customer_id: user.id,
            status: targetStatus,
            subtotal_halalas: computation.result.subtotalHalalas,
            discount_halalas: computation.result.discountHalalas,
            tax_halalas: computation.result.taxHalalas,
            total_halalas: computation.result.totalHalalas,
            address_id: snapshot.id,
            zone_id: hold.zone_id,
            slot_start: hold.slot_start,
            slot_end: hold.slot_end,
            duration_minutes: computation.result.durationMinutes,
            promotion_id: computation.promotionId,
            pricing_hash: computation.result.pricingHash,
            client_request_id: key,
            cancellation_policy_snapshot: policy ? { ...policy } : {},
            notes: input.notes ?? null,
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        let sort = 0;
        for (const line of computation.result.lines) {
          await trx
            .insertInto('booking_items')
            .values({
              booking_id: inserted.id,
              service_id: line.serviceId,
              kind: line.kind,
              description_ar: line.descriptionAr,
              quantity: line.quantity,
              unit_price_halalas: line.unitPriceHalalas,
              line_total_halalas: line.lineTotalHalalas,
              tax_bps: line.taxBps,
              option_snapshot: JSON.stringify(
                input.items.find((item) => item.serviceId === line.serviceId)?.optionIds ?? [],
              ),
              addon_snapshot: JSON.stringify(
                input.items.find((item) => item.serviceId === line.serviceId)?.addOnIds ?? [],
              ),
              sort: sort++,
            })
            .execute();
        }

        await sql`
          INSERT INTO booking_addresses (booking_id, snapshot, geom)
          VALUES (${inserted.id}, ${JSON.stringify({
            label: snapshot.label,
            district: snapshot.district,
            street: snapshot.street,
            building: snapshot.building,
            notes: snapshot.notes,
            accessNotes: snapshot.access_notes,
            lat: snapshot.lat,
            lng: snapshot.lng,
            zoneId: snapshot.zone_id,
            zoneNameAr: snapshot.zone_name,
          })}::jsonb,
          ${
            snapshot.lat !== null && snapshot.lng !== null
              ? sql`ST_SetSRID(ST_MakePoint(${snapshot.lng}, ${snapshot.lat}), 4326)`
              : sql`NULL`
          })
        `.execute(trx);

        if (computation.promotionId && computation.promotionCode) {
          await trx
            .insertInto('booking_promotions')
            .values({
              booking_id: inserted.id,
              promotion_id: computation.promotionId,
              code: computation.promotionCode,
              discount_halalas: computation.result.discountHalalas,
            })
            .execute();
          await trx
            .updateTable('promotions')
            .set((eb) => ({ uses: eb('uses', '+', 1) as never }))
            .where('id', '=', computation.promotionId)
            .execute();
        }

        await trx
          .updateTable('slot_holds')
          .set({ status: 'converted', booking_id: inserted.id })
          .where('id', '=', hold.id)
          .execute();

        await this.recordTransition(trx, {
          bookingId: inserted.id,
          from: 'draft',
          to: targetStatus,
          actor: user,
          reason: 'booking_created',
        });
        await enqueueOutbox(trx, {
          eventType: `booking.${targetStatus}`,
          aggregateType: 'booking',
          aggregateId: inserted.id,
          payload: { bookingId: inserted.id, status: targetStatus },
          dedupeKey: `booking-created:${inserted.id}`,
        });
        await writeAudit(trx, {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'booking.created',
          entityType: 'booking',
          entityId: inserted.id,
          requestId,
          metadata: { totalHalalas: computation.result.totalHalalas, status: targetStatus },
        });
        await saveIdempotent(trx, idempotency, {
          status: 201,
          body: {
            id: inserted.id,
            bookingNumber: inserted.booking_number,
            status: inserted.status,
          },
        });
        return inserted;
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === '23505') {
        const existing = await this.db
          .selectFrom('bookings')
          .selectAll()
          .where('customer_id', '=', user.id)
          .where('client_request_id', '=', key)
          .executeTakeFirst();
        if (existing) return this.detailFor(existing.id, user);
        throw conflict('CONFLICT', 'A duplicate request was detected');
      }
      throw error;
    }

    return this.detailFor(booking.id, user);
  }

  private async recordTransition(
    trx: Transaction<Database>,
    input: {
      bookingId: string;
      from: BookingState;
      to: BookingState;
      actor: AuthUser;
      reason?: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    const check = canTransition(
      bookingMachine,
      input.from,
      input.to,
      input.actor.role,
      input.reason,
    );
    if (!check.ok) {
      throw new AppError(
        409,
        (check.code ?? 'ILLEGAL_TRANSITION') as never,
        check.message ?? 'Illegal transition',
      );
    }
    await trx
      .insertInto('state_transitions')
      .values({
        entity_type: 'booking',
        entity_id: input.bookingId,
        from_state: input.from,
        to_state: input.to,
        actor_user_id: input.actor.id,
        actor_role: input.actor.role,
        reason: input.reason ?? null,
        metadata: input.metadata ?? {},
      })
      .execute();
    await trx
      .updateTable('bookings')
      .set({
        status: input.to,
        ...(input.to === 'completed' ? { completed_at: new Date() } : {}),
        ...(input.to.startsWith('cancelled') ? { cancelled_at: new Date() } : {}),
      })
      .where('id', '=', input.bookingId)
      .execute();
  }

  async listOwn(customerId: string) {
    const rows = await this.db
      .selectFrom('bookings')
      .select([
        'id',
        'booking_number',
        'status',
        'total_halalas',
        'slot_start',
        'duration_minutes',
        'created_at',
      ])
      .where('customer_id', '=', customerId)
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      bookingNumber: row.booking_number,
      status: row.status,
      totalHalalas: row.total_halalas,
      currency: 'SAR',
      slotStart: row.slot_start,
      durationMinutes: row.duration_minutes,
      createdAt: row.created_at,
    }));
  }

  async detailFor(bookingId: string, user: AuthUser) {
    const booking = await this.db
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Booking not found');
    const isAdmin =
      user.role === 'administrator' ||
      user.role === 'dispatcher' ||
      user.role === 'finance' ||
      user.role === 'support';
    if (!isAdmin && booking.customer_id !== user.id)
      throw forbidden('This booking belongs to another customer');

    const [items, address, transitions, quotes, photos, receipt, refunds] = await Promise.all([
      this.db
        .selectFrom('booking_items')
        .selectAll()
        .where('booking_id', '=', bookingId)
        .orderBy('sort')
        .execute(),
      sql<{
        snapshot: Record<string, unknown>;
      }>`SELECT snapshot FROM booking_addresses WHERE booking_id = ${bookingId}`.execute(this.db),
      this.db
        .selectFrom('state_transitions')
        .select(['from_state', 'to_state', 'actor_role', 'reason', 'created_at'])
        .where('entity_type', '=', 'booking')
        .where('entity_id', '=', bookingId)
        .orderBy('created_at')
        .execute(),
      this.db
        .selectFrom('quotes')
        .select([
          'id',
          'quote_number',
          'kind',
          'status',
          'total_halalas',
          'valid_until',
          'content_hash',
          'version',
        ])
        .where('booking_id', '=', bookingId)
        .orderBy('created_at', 'desc')
        .execute(),
      this.db
        .selectFrom('job_photos')
        .select(['id', 'phase', 'content_type', 'created_at', 'storage_key'])
        .where('booking_id', '=', bookingId)
        .where('scan_status', '=', 'clean')
        .execute(),
      this.db
        .selectFrom('invoices')
        .select(['id', 'number', 'kind', 'total_halalas', 'issued_at'])
        .where('booking_id', '=', bookingId)
        .where('kind', '=', 'receipt')
        .executeTakeFirst(),
      this.db
        .selectFrom('refunds')
        .select(['id', 'amount_halalas', 'status', 'created_at'])
        .where('booking_id', '=', bookingId)
        .execute(),
    ]);

    const allowedTransitions = bookingMachine.transitions
      .filter(
        (transition) => transition.from === booking.status && transition.actors.includes(user.role),
      )
      .map((transition) => transition.to);

    return {
      id: booking.id,
      bookingNumber: booking.booking_number,
      customerId: booking.customer_id,
      status: booking.status,
      currency: booking.currency,
      totals: {
        subtotalHalalas: booking.subtotal_halalas,
        discountHalalas: booking.discount_halalas,
        taxHalalas: booking.tax_halalas,
        totalHalalas: booking.total_halalas,
      },
      slotStart: booking.slot_start,
      slotEnd: booking.slot_end,
      durationMinutes: booking.duration_minutes,
      timeZone: 'Asia/Riyadh',
      address: address.rows[0]?.snapshot ?? null,
      notes: booking.notes,
      items: items.map((item) => ({
        id: item.id,
        kind: item.kind,
        serviceId: item.service_id,
        descriptionAr: item.description_ar,
        quantity: item.quantity,
        unitPriceHalalas: item.unit_price_halalas,
        lineTotalHalalas: item.line_total_halalas,
        taxBps: item.tax_bps,
      })),
      allowedTransitions,
      completionCode: user.role === 'customer' ? booking.completion_code : null,
      timeline: transitions.map((row) => ({
        from: row.from_state,
        to: row.to_state,
        actorRole: row.actor_role,
        reason: row.reason,
        at: row.created_at,
      })),
      quotes: quotes.map((quote) => ({
        id: quote.id,
        number: quote.quote_number,
        kind: quote.kind,
        status: quote.status,
        totalHalalas: quote.total_halalas,
        validUntil: quote.valid_until,
        contentHash: quote.content_hash,
        version: quote.version,
      })),
      photos: await Promise.all(
        photos.map(async (photo) => ({
          id: photo.id,
          phase: photo.phase,
          contentType: photo.content_type,
          at: photo.created_at,
          url: await this.storage.signedGetUrl(photo.storage_key),
        })),
      ),
      receipt: receipt
        ? {
            id: receipt.id,
            number: receipt.number,
            totalHalalas: receipt.total_halalas,
            issuedAt: receipt.issued_at,
            label: 'إيصال',
          }
        : null,
      refunds: refunds.map((refund) => ({
        id: refund.id,
        amountHalalas: refund.amount_halalas,
        status: refund.status,
        createdAt: refund.created_at,
      })),
      createdAt: booking.created_at,
    };
  }

  async cancelPreview(user: AuthUser, bookingId: string) {
    const booking = await this.getOwnBooking(bookingId, user.id);
    const paid = await this.db
      .selectFrom('ledger_entries')
      .select(({ fn }) => fn.sum<number>('amount_halalas').as('captured'))
      .where('booking_id', '=', booking.id)
      .where('kind', '=', 'capture')
      .executeTakeFirst();
    const captured = paid?.captured ?? 0;
    const policy = booking.cancellation_policy_snapshot as {
      free_cancel_hours?: number;
      late_cancel_refund_bps?: number;
    };
    const freeHours = policy.free_cancel_hours ?? 24;
    const hoursUntil = (booking.slot_start.getTime() - Date.now()) / 3_600_000;
    const bps = hoursUntil >= freeHours ? 10_000 : (policy.late_cancel_refund_bps ?? 0);
    const refund = applyBasisPoints(halalas(BigInt(captured)), bps);
    return {
      capturedHalalas: captured,
      refundHalalas: Number(refund),
      refundBps: bps,
      freeCancelHours: freeHours,
      noteAr:
        'هذا تقدير قابل للتغيير وفق سياسة الإلغاء ويخضع لمراجعة المالية. المبالغ المخصومة تغطي العمل المنفذ.',
    };
  }

  async cancel(user: AuthUser, bookingId: string, reason: string, requestId: string) {
    const booking = await this.getOwnBooking(bookingId, user.id);
    return this.db.transaction().execute(async (trx) => {
      const locked = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', booking.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (['completed', 'cancelled_by_customer', 'cancelled_by_company'].includes(locked.status)) {
        throw conflict('ILLEGAL_TRANSITION', 'This booking cannot be cancelled');
      }
      await this.recordTransition(trx, {
        bookingId: locked.id,
        from: locked.status,
        to: 'cancelled_by_customer',
        actor: user,
        reason,
      });
      await trx
        .updateTable('payment_intents')
        .set({ status: 'cancelled' })
        .where('booking_id', '=', locked.id)
        .where('status', 'in', ['pending', 'requires_action'])
        .execute();
      const captured = await trx
        .selectFrom('ledger_entries')
        .select(({ fn }) => fn.sum<number>('amount_halalas').as('captured'))
        .where('booking_id', '=', locked.id)
        .where('kind', '=', 'capture')
        .executeTakeFirst();
      const capturedAmount = captured?.captured ?? 0;
      if (capturedAmount > 0) {
        const preview = await this.cancelPreview(user, locked.id);
        if (preview.refundHalalas > 0) {
          await trx
            .insertInto('refunds')
            .values({
              booking_id: locked.id,
              payment_intent_id: (
                await trx
                  .selectFrom('payment_intents')
                  .select('id')
                  .where('booking_id', '=', locked.id)
                  .where('status', '=', 'captured')
                  .executeTakeFirstOrThrow()
              ).id,
              amount_halalas: preview.refundHalalas,
              status: 'requested',
              reason: `customer_cancel: ${reason}`,
              requested_by: user.id,
            })
            .execute();
        }
      }
      await enqueueOutbox(trx, {
        eventType: 'booking.cancelled_by_customer',
        aggregateType: 'booking',
        aggregateId: locked.id,
        payload: { bookingId: locked.id },
        dedupeKey: `booking-cancelled:${locked.id}`,
      });
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'booking.cancelled',
        entityType: 'booking',
        entityId: locked.id,
        requestId,
        metadata: { reason },
      });
      return { id: locked.id, status: 'cancelled_by_customer' as const };
    });
  }

  async reschedule(
    user: AuthUser,
    bookingId: string,
    input: { slotStart: string; slotHoldId: string; reason: string },
  ) {
    const booking = await this.getOwnBooking(bookingId, user.id);
    const start = new Date(input.slotStart);
    if (Number.isNaN(start.getTime())) throw badRequest('VALIDATION_ERROR', 'Invalid slot start');
    return this.db.transaction().execute(async (trx) => {
      const locked = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', booking.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (!['confirmed', 'assigned', 'issue_reported'].includes(locked.status)) {
        throw conflict('ILLEGAL_TRANSITION', 'This booking cannot be rescheduled');
      }
      const hold = await trx
        .selectFrom('slot_holds')
        .selectAll()
        .where('id', '=', input.slotHoldId)
        .where('customer_id', '=', user.id)
        .where('status', '=', 'active')
        .where('expires_at', '>', new Date())
        .forUpdate()
        .executeTakeFirst();
      if (!hold) throw conflict('SLOT_UNAVAILABLE', 'The new slot hold is no longer available');
      if (hold.slot_start.getTime() !== start.getTime()) {
        throw badRequest('VALIDATION_ERROR', 'The reschedule time does not match the hold');
      }
      if (hold.zone_id !== locked.zone_id)
        throw badRequest('ADDRESS_OUT_OF_ZONE', 'The new slot is in another zone');

      await trx
        .updateTable('bookings')
        .set({ slot_start: hold.slot_start, slot_end: hold.slot_end })
        .where('id', '=', locked.id)
        .execute();
      await trx
        .updateTable('slot_holds')
        .set({ status: 'converted', booking_id: locked.id })
        .where('id', '=', hold.id)
        .execute();
      await trx
        .updateTable('staff_assignments')
        .set({ status: 'cancelled' })
        .where('booking_id', '=', locked.id)
        .where('status', '=', 'active')
        .execute();
      if (locked.status === 'assigned') {
        await this.recordTransition(trx, {
          bookingId: locked.id,
          from: 'assigned',
          to: 'confirmed',
          actor: user,
          reason: `rescheduled: ${input.reason}`,
        });
      }
      await trx
        .insertInto('state_transitions')
        .values({
          entity_type: 'booking',
          entity_id: locked.id,
          from_state: locked.status,
          to_state: locked.status,
          actor_user_id: user.id,
          actor_role: user.role,
          reason: `rescheduled: ${input.reason}`,
          metadata: { newSlotStart: hold.slot_start.toISOString() },
        })
        .execute();
      await enqueueOutbox(trx, {
        eventType: 'booking.rescheduled',
        aggregateType: 'booking',
        aggregateId: locked.id,
        payload: { bookingId: locked.id, slotStart: hold.slot_start.toISOString() },
        dedupeKey: `booking-rescheduled:${locked.id}:${hold.id}`,
      });
      return {
        id: locked.id,
        slotStart: hold.slot_start,
        slotEnd: hold.slot_end,
        status: locked.status,
      };
    });
  }

  async getOwnBooking(bookingId: string, customerId: string) {
    const booking = await this.db
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Booking not found');
    if (booking.customer_id !== customerId)
      throw forbidden('This booking belongs to another customer');
    return booking;
  }

  allowedForRole(status: BookingState, role: Role): BookingState[] {
    return bookingMachine.transitions
      .filter((transition) => transition.from === status && transition.actors.includes(role))
      .map((transition) => transition.to);
  }

  /** Configuration that the customer app needs before sign-in. */
  async appConfig() {
    const config = loadConfig();
    const minVersion = await this.settings.get<string>(SETTING_KEYS.minAppVersion, '1.0.0');
    const consent = await this.db
      .selectFrom('consent_documents')
      .select(['kind', 'version', 'title_ar'])
      .where('status', '=', 'approved')
      .orderBy('created_at', 'desc')
      .execute();
    return {
      minAppVersion: minVersion,
      language: 'ar',
      timeZone: 'Asia/Riyadh',
      currency: 'SAR',
      paymentProvider: config.PAYMENT_PROVIDER,
      killSwitches: {
        bookings: await this.settings.killSwitch('bookings'),
        payments: await this.settings.killSwitch('payments'),
      },
      consentDocuments: consent,
      supportPhone: '+966500000000',
    };
  }
}
