import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type { SupportTicketInput, ReviewInput } from '@buraidah/contracts';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';
import { conflict, forbidden, notFound } from '../../common/errors';
import { writeAudit, enqueueOutbox } from '../../common/audit';
import type { AuthUser } from '../../common/auth-context';

@Injectable()
export class SupportService {
  constructor(@InjectDb() private readonly db: Db) {}

  async createTicket(user: AuthUser, input: SupportTicketInput) {
    if (input.bookingId) {
      const booking = await this.db
        .selectFrom('bookings')
        .select(['id', 'customer_id'])
        .where('id', '=', input.bookingId)
        .executeTakeFirst();
      if (!booking) throw notFound('Booking not found');
      if (booking.customer_id !== user.id)
        throw forbidden('This booking belongs to another customer');
    }
    const seq = await sql<{
      nextval: string;
    }>`SELECT nextval('ticket_number_seq') AS nextval`.execute(this.db);
    const ticket = await this.db
      .insertInto('support_tickets')
      .values({
        ticket_number: `T-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${seq.rows[0]!.nextval}`,
        booking_id: input.bookingId ?? null,
        customer_id: user.id,
        type: input.type,
        subject: input.subject,
        body: input.body,
        first_response_due_at: new Date(Date.now() + 4 * 60 * 60 * 1000),
      })
      .returning(['id', 'ticket_number', 'status', 'first_response_due_at'])
      .executeTakeFirstOrThrow();
    await writeAudit(this.db, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'support.ticket_created',
      entityType: 'support_ticket',
      entityId: ticket.id,
      metadata: { type: input.type },
    });
    return {
      id: ticket.id,
      ticketNumber: ticket.ticket_number,
      status: ticket.status,
      firstResponseDueAt: ticket.first_response_due_at,
    };
  }

  async listOwn(userId: string) {
    const rows = await this.db
      .selectFrom('support_tickets')
      .select([
        'id',
        'ticket_number',
        'type',
        'subject',
        'status',
        'created_at',
        'first_responded_at',
      ])
      .where('customer_id', '=', userId)
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      ticketNumber: row.ticket_number,
      type: row.type,
      subject: row.subject,
      status: row.status,
      createdAt: row.created_at,
      firstRespondedAt: row.first_responded_at,
    }));
  }

  async adminList(status?: string) {
    const rows = await this.db
      .selectFrom('support_tickets')
      .select([
        'id',
        'ticket_number',
        'booking_id',
        'type',
        'subject',
        'status',
        'priority',
        'first_response_due_at',
        'first_responded_at',
        'created_at',
      ])
      .$if(Boolean(status), (qb) => qb.where('status', '=', status as 'open'))
      .orderBy('created_at', 'asc')
      .limit(200)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      ticketNumber: row.ticket_number,
      bookingId: row.booking_id,
      type: row.type,
      subject: row.subject,
      status: row.status,
      priority: row.priority,
      firstResponseDueAt: row.first_response_due_at,
      firstRespondedAt: row.first_responded_at,
      createdAt: row.created_at,
    }));
  }

  async addMessage(user: AuthUser, ticketId: string, body: string) {
    const ticket = await this.db
      .selectFrom('support_tickets')
      .selectAll()
      .where('id', '=', ticketId)
      .executeTakeFirst();
    if (!ticket) throw notFound('Ticket not found');
    const isStaff = ['support', 'administrator'].includes(user.role);
    if (!isStaff && ticket.customer_id !== user.id)
      throw forbidden('This ticket belongs to another customer');
    await this.db
      .insertInto('ticket_messages')
      .values({ ticket_id: ticketId, author_id: user.id, body })
      .execute();
    if (isStaff) {
      await this.db
        .updateTable('support_tickets')
        .set({
          first_responded_at: ticket.first_responded_at ?? new Date(),
          status: ticket.status === 'open' ? 'pending_customer' : ticket.status,
        })
        .where('id', '=', ticketId)
        .execute();
    }
    await enqueueOutbox(this.db, {
      eventType: 'support.message_added',
      aggregateType: 'support_ticket',
      aggregateId: ticketId,
      payload: { ticketId, authorId: user.id },
      dedupeKey: `ticket-message:${randomUUID()}`,
    });
    return { added: true };
  }

  async messages(user: AuthUser, ticketId: string) {
    const ticket = await this.db
      .selectFrom('support_tickets')
      .select(['customer_id'])
      .where('id', '=', ticketId)
      .executeTakeFirst();
    if (!ticket) throw notFound('Ticket not found');
    if (!['support', 'administrator'].includes(user.role) && ticket.customer_id !== user.id) {
      throw forbidden('This ticket belongs to another customer');
    }
    return this.db
      .selectFrom('ticket_messages')
      .select(['id', 'body', 'created_at', 'author_id'])
      .where('ticket_id', '=', ticketId)
      .orderBy('created_at')
      .execute();
  }

  async closeTicket(user: AuthUser, ticketId: string, status: 'resolved' | 'closed') {
    const ticket = await this.db
      .selectFrom('support_tickets')
      .select('id')
      .where('id', '=', ticketId)
      .executeTakeFirst();
    if (!ticket) throw notFound('Ticket not found');
    await this.db
      .updateTable('support_tickets')
      .set({ status })
      .where('id', '=', ticketId)
      .execute();
    await writeAudit(this.db, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'support.ticket_status_changed',
      entityType: 'support_ticket',
      entityId: ticketId,
      metadata: { status },
    });
    return { id: ticketId, status };
  }

  async createReview(user: AuthUser, input: ReviewInput) {
    const booking = await this.db
      .selectFrom('bookings')
      .select(['id', 'customer_id', 'status'])
      .where('id', '=', input.bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Booking not found');
    if (booking.customer_id !== user.id)
      throw forbidden('This booking belongs to another customer');
    if (booking.status !== 'completed')
      throw conflict('ILLEGAL_TRANSITION', 'Reviews are allowed only after completion');
    const existing = await this.db
      .selectFrom('reviews')
      .select('id')
      .where('booking_id', '=', input.bookingId)
      .executeTakeFirst();
    if (existing) throw conflict('CONFLICT', 'This booking already has a review');
    const review = await this.db
      .insertInto('reviews')
      .values({
        booking_id: input.bookingId,
        customer_id: user.id,
        rating: input.rating,
        comment: input.comment ?? null,
      })
      .returning(['id', 'status'])
      .executeTakeFirstOrThrow();
    await enqueueOutbox(this.db, {
      eventType: 'review.submitted',
      aggregateType: 'review',
      aggregateId: review.id,
      payload: { reviewId: review.id, rating: input.rating },
      dedupeKey: `review:${review.id}`,
    });
    return { id: review.id, status: review.status, noteAr: 'تُنشر المراجعة بعد المراجعة اليدوية.' };
  }

  async preferences(userId: string) {
    const prefs = await this.db
      .selectFrom('notification_preferences')
      .selectAll()
      .where('user_id', '=', userId)
      .executeTakeFirst();
    if (!prefs)
      return {
        pushEnabled: true,
        smsFallbackEnabled: true,
        marketingEnabled: false,
        criticalAlwaysOn: true,
      };
    return {
      pushEnabled: prefs.push_enabled,
      smsFallbackEnabled: prefs.sms_fallback_enabled,
      marketingEnabled: prefs.marketing_enabled,
      criticalAlwaysOn: true,
    };
  }

  async updatePreferences(
    userId: string,
    input: { pushEnabled?: boolean; smsFallbackEnabled?: boolean; marketingEnabled?: boolean },
  ) {
    await this.db
      .insertInto('notification_preferences')
      .values({
        user_id: userId,
        push_enabled: input.pushEnabled ?? true,
        sms_fallback_enabled: input.smsFallbackEnabled ?? true,
        marketing_enabled: input.marketingEnabled ?? false,
      })
      .onConflict((oc) =>
        oc.column('user_id').doUpdateSet({
          ...(input.pushEnabled === undefined ? {} : { push_enabled: input.pushEnabled }),
          ...(input.smsFallbackEnabled === undefined
            ? {}
            : { sms_fallback_enabled: input.smsFallbackEnabled }),
          ...(input.marketingEnabled === undefined
            ? {}
            : { marketing_enabled: input.marketingEnabled }),
          updated_at: new Date(),
        }),
      )
      .execute();
    return this.preferences(userId);
  }
}
