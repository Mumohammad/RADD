import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { CreateQuoteInput } from '@buraidah/contracts';
import { bookingMachine, canTransition, quoteMachine } from '@buraidah/contracts';
import { applyBasisPoints, halalas } from '@buraidah/money';
import { InjectDb } from '../../db/db.module';
import type { Database, Db } from '../../db/schema';
import { AppError, conflict, forbidden, notFound } from '../../common/errors';
import { writeAudit, enqueueOutbox } from '../../common/audit';
import type { AuthUser } from '../../common/auth-context';
import { SettingsService } from '../settings/settings.service';

@Injectable()
export class QuotesService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
  ) {}

  async create(user: AuthUser, input: CreateQuoteInput) {
    const booking = await this.db
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', input.bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Booking not found');
    if (input.kind === 'change_order') {
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        'Change-order payment is not enabled in the MVP; record the request as a support ticket and use a quote for a new booking',
      );
    }
    if (booking.status !== 'quote_requested')
      throw conflict('ILLEGAL_TRANSITION', 'This booking does not need a quote');

    const subtotal = input.lines.reduce((sum, line) => sum + line.quantity * line.unitHalalas, 0);
    const threshold = await this.settings.getNumber(
      'custom_quote_approval_threshold_halalas',
      200000,
    );
    const hasCustom = input.lines.some((line) => line.kind === 'custom');
    if (hasCustom && subtotal > threshold && user.role !== 'administrator') {
      throw forbidden('Custom quote lines above the approval threshold need an administrator');
    }
    const item = await this.db
      .selectFrom('booking_items')
      .select('tax_bps')
      .where('booking_id', '=', booking.id)
      .executeTakeFirst();
    const taxBps = item?.tax_bps ?? 0;
    const tax = Number(applyBasisPoints(halalas(BigInt(subtotal)), taxBps));
    const total = subtotal + tax;
    const contentHash = createHash('sha256')
      .update(JSON.stringify({ lines: input.lines, subtotal, tax, total, version: 1 }))
      .digest('hex');
    const validUntil = new Date(Date.now() + input.validForMinutes * 60_000);

    return this.db.transaction().execute(async (trx) => {
      const seq = await sql<{
        nextval: string;
      }>`SELECT nextval('quote_number_seq') AS nextval`.execute(trx);
      const quote = await trx
        .insertInto('quotes')
        .values({
          booking_id: booking.id,
          kind: 'quote',
          status: 'draft',
          quote_number: `Q-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${seq.rows[0]!.nextval}`,
          subtotal_halalas: subtotal,
          discount_halalas: 0,
          tax_halalas: tax,
          total_halalas: total,
          content_hash: contentHash,
          valid_until: validUntil,
          created_by: user.id,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      let sort = 0;
      for (const line of input.lines) {
        await trx
          .insertInto('quote_items')
          .values({
            quote_id: quote.id,
            service_id: line.serviceId ?? null,
            kind: line.kind,
            description_ar: line.descriptionAr,
            description_en: line.descriptionEn ?? null,
            quantity: line.quantity,
            unit_halalas: line.unitHalalas,
            line_total_halalas: line.quantity * line.unitHalalas,
            sort: sort++,
          })
          .execute();
      }
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'quote.created',
        entityType: 'quote',
        entityId: quote.id,
        metadata: { bookingId: booking.id, totalHalalas: total },
      });
      return this.quoteRow(quote);
    });
  }

  async send(user: AuthUser, quoteId: string) {
    return this.db.transaction().execute(async (trx) => {
      const quote = await trx
        .selectFrom('quotes')
        .selectAll()
        .where('id', '=', quoteId)
        .forUpdate()
        .executeTakeFirst();
      if (!quote) throw notFound('Quote not found');
      const check = canTransition(quoteMachine, quote.status, 'sent', user.role);
      if (!check.ok) throw conflict('ILLEGAL_TRANSITION', check.message ?? 'Illegal transition');
      const sent = await trx
        .updateTable('quotes')
        .set({ status: 'sent', sent_at: new Date() })
        .where('id', '=', quote.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await enqueueOutbox(trx, {
        eventType: 'quote.sent',
        aggregateType: 'booking',
        aggregateId: quote.booking_id,
        payload: { quoteId: quote.id, bookingId: quote.booking_id },
        dedupeKey: `quote-sent:${quote.id}`,
      });
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'quote.sent',
        entityType: 'quote',
        entityId: quote.id,
        metadata: { totalHalalas: quote.total_halalas },
      });
      return this.quoteRow(sent);
    });
  }

  async respond(
    user: AuthUser,
    quoteId: string,
    input: { decision: 'accept' | 'decline'; reason?: string; contentHash: string },
  ) {
    return this.db.transaction().execute(async (trx) => {
      const quote = await trx
        .selectFrom('quotes')
        .selectAll()
        .where('id', '=', quoteId)
        .forUpdate()
        .executeTakeFirst();
      if (!quote) throw notFound('Quote not found');
      const booking = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', quote.booking_id)
        .forUpdate()
        .executeTakeFirst();
      if (!booking || booking.customer_id !== user.id)
        throw forbidden('This quote belongs to another customer');
      if (quote.status !== 'sent')
        throw conflict('ILLEGAL_TRANSITION', 'This quote is not open for a response');
      if (quote.valid_until.getTime() < Date.now()) {
        await trx
          .updateTable('quotes')
          .set({ status: 'expired' })
          .where('id', '=', quote.id)
          .execute();
        throw conflict('ILLEGAL_TRANSITION', 'This quote expired');
      }
      if (quote.content_hash !== input.contentHash) {
        throw conflict('PRICE_CHANGED', 'The quote changed. Review it again.');
      }
      if (input.decision === 'decline') {
        const check = canTransition(
          quoteMachine,
          'sent',
          'declined',
          'customer',
          input.reason ?? 'declined',
        );
        if (!check.ok) throw conflict('ILLEGAL_TRANSITION', check.message ?? 'Illegal transition');
        await trx
          .updateTable('quotes')
          .set({ status: 'declined', declined_at: new Date() })
          .where('id', '=', quote.id)
          .execute();
        await this.bookingTransition(
          trx,
          booking.id,
          'quote_declined',
          user,
          input.reason ?? 'quote declined',
        );
        return { status: 'declined' as const };
      }
      await trx
        .updateTable('quotes')
        .set({
          status: 'accepted',
          accepted_at: new Date(),
          accepted_by: user.id,
          accepted_content_hash: input.contentHash,
        })
        .where('id', '=', quote.id)
        .execute();
      await trx
        .updateTable('bookings')
        .set({
          subtotal_halalas: quote.subtotal_halalas,
          discount_halalas: quote.discount_halalas,
          tax_halalas: quote.tax_halalas,
          total_halalas: quote.total_halalas,
          status: 'awaiting_payment',
        })
        .where('id', '=', booking.id)
        .execute();
      await trx.deleteFrom('booking_items').where('booking_id', '=', booking.id).execute();
      const items = await trx
        .selectFrom('quote_items')
        .selectAll()
        .where('quote_id', '=', quote.id)
        .orderBy('sort')
        .execute();
      for (const item of items) {
        if (!item.service_id) continue;
        await trx
          .insertInto('booking_items')
          .values({
            booking_id: booking.id,
            service_id: item.service_id,
            kind: 'quote',
            description_ar: item.description_ar,
            description_en: item.description_en,
            quantity: item.quantity,
            unit_price_halalas: item.unit_halalas,
            line_total_halalas: item.line_total_halalas,
            tax_bps:
              booking.tax_halalas > 0 && quote.subtotal_halalas > 0
                ? Math.round((quote.tax_halalas * 10000) / quote.subtotal_halalas)
                : 0,
            option_snapshot: '[]',
            addon_snapshot: '[]',
          })
          .execute();
      }
      await trx
        .insertInto('state_transitions')
        .values({
          entity_type: 'booking',
          entity_id: booking.id,
          from_state: booking.status,
          to_state: 'awaiting_payment',
          actor_user_id: user.id,
          actor_role: 'customer',
          reason: 'quote_accepted',
          metadata: { quoteId: quote.id, version: quote.version, contentHash: quote.content_hash },
        })
        .execute();
      await enqueueOutbox(trx, {
        eventType: 'quote.accepted',
        aggregateType: 'booking',
        aggregateId: booking.id,
        payload: { quoteId: quote.id, bookingId: booking.id },
        dedupeKey: `quote-accepted:${quote.id}`,
      });
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'quote.accepted',
        entityType: 'quote',
        entityId: quote.id,
        metadata: { bookingId: booking.id, totalHalalas: quote.total_halalas },
      });
      return {
        status: 'accepted' as const,
        bookingId: booking.id,
        totalHalalas: quote.total_halalas,
      };
    });
  }

  private async bookingTransition(
    trx: Transaction<Database>,
    bookingId: string,
    to: 'quote_declined',
    user: AuthUser,
    reason: string,
  ) {
    const booking = await trx
      .selectFrom('bookings')
      .select(['status'])
      .where('id', '=', bookingId)
      .executeTakeFirstOrThrow();
    const check = canTransition(bookingMachine, booking.status, to, 'customer', reason);
    if (!check.ok) throw conflict('ILLEGAL_TRANSITION', check.message ?? 'Illegal transition');
    await trx.updateTable('bookings').set({ status: to }).where('id', '=', bookingId).execute();
    await trx
      .insertInto('state_transitions')
      .values({
        entity_type: 'booking',
        entity_id: bookingId,
        from_state: booking.status,
        to_state: to,
        actor_user_id: user.id,
        actor_role: 'customer',
        reason,
        metadata: {},
      })
      .execute();
  }

  async listForBooking(user: AuthUser, bookingId: string) {
    const booking = await this.db
      .selectFrom('bookings')
      .select(['customer_id'])
      .where('id', '=', bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Booking not found');
    if (
      booking.customer_id !== user.id &&
      !['administrator', 'dispatcher', 'finance', 'support'].includes(user.role)
    ) {
      throw forbidden('This booking belongs to another customer');
    }
    const quotes = await this.db
      .selectFrom('quotes')
      .selectAll()
      .where('booking_id', '=', bookingId)
      .orderBy('created_at', 'desc')
      .execute();
    return quotes.map((quote) => this.quoteRow(quote));
  }

  private quoteRow(quote: {
    id: string;
    quote_number: string;
    status: string;
    subtotal_halalas: number;
    tax_halalas: number;
    total_halalas: number;
    content_hash: string;
    valid_until: Date;
    version: number;
    kind: string;
  }) {
    return {
      id: quote.id,
      number: quote.quote_number,
      status: quote.status,
      kind: quote.kind,
      subtotalHalalas: quote.subtotal_halalas,
      taxHalalas: quote.tax_halalas,
      totalHalalas: quote.total_halalas,
      contentHash: quote.content_hash,
      validUntil: quote.valid_until,
      version: quote.version,
      currency: 'SAR',
    };
  }
}
