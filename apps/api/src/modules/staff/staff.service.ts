import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { bookingMachine, canTransition, type StaffEventInput } from '@buraidah/contracts';
import { InjectDb } from '../../db/db.module';
import type { Database, Db } from '../../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { writeAudit, enqueueOutbox } from '../../common/audit';
import type { AuthUser } from '../../common/auth-context';
import { detectImageType, ObjectStorageService } from '../../common/storage';
import { SettingsService } from '../settings/settings.service';

const JOB_WINDOW_BEFORE_MS = 2 * 60 * 60 * 1000;
const JOB_WINDOW_AFTER_MS = 2 * 60 * 60 * 1000;

@Injectable()
export class StaffService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly storage: ObjectStorageService,
  ) {}

  private async assignment(userId: string, bookingId: string) {
    return this.db
      .selectFrom('staff_assignments')
      .selectAll()
      .where('booking_id', '=', bookingId)
      .where('staff_id', '=', userId)
      .where('status', '=', 'active')
      .executeTakeFirst();
  }

  private window(booking: { slot_start: Date; slot_end: Date }): {
    open: boolean;
    opensAt: Date;
    closesAt: Date;
  } {
    const opensAt = new Date(booking.slot_start.getTime() - JOB_WINDOW_BEFORE_MS);
    const closesAt = new Date(booking.slot_end.getTime() + JOB_WINDOW_AFTER_MS);
    const now = Date.now();
    return { open: now >= opensAt.getTime() && now <= closesAt.getTime(), opensAt, closesAt };
  }

  async jobs(user: AuthUser, scope: 'today' | 'upcoming' | 'all') {
    let query = this.db
      .selectFrom('staff_assignments')
      .innerJoin('bookings', 'bookings.id', 'staff_assignments.booking_id')
      .select([
        'bookings.id',
        'bookings.booking_number',
        'bookings.status',
        'bookings.slot_start',
        'bookings.slot_end',
        'bookings.duration_minutes',
      ])
      .where('staff_assignments.staff_id', '=', user.id)
      .where('staff_assignments.status', '=', 'active')
      .orderBy('bookings.slot_start', 'asc');
    const now = new Date();
    if (scope === 'upcoming') query = query.where('bookings.slot_start', '>=', now);
    if (scope === 'today') {
      const start = new Date(
        `${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(now)}T00:00:00+03:00`,
      );
      query = query
        .where('bookings.slot_start', '>=', start)
        .where('bookings.slot_start', '<', new Date(start.getTime() + 24 * 60 * 60 * 1000));
    }
    const rows = await query.execute();
    return rows.map((row) => ({
      id: row.id,
      bookingNumber: row.booking_number,
      status: row.status,
      slotStart: row.slot_start,
      slotEnd: row.slot_end,
      durationMinutes: row.duration_minutes,
      window: this.window({ slot_start: row.slot_start, slot_end: row.slot_end }),
    }));
  }

  async jobDetail(user: AuthUser, bookingId: string) {
    const assignment = await this.assignment(user.id, bookingId);
    if (!assignment) throw forbidden('This job is not assigned to you');
    const booking = await this.db
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Job not found');
    const window = this.window(booking);
    const items = await this.db
      .selectFrom('booking_items')
      .select(['description_ar', 'quantity', 'kind'])
      .where('booking_id', '=', bookingId)
      .orderBy('sort')
      .execute();
    const checklist = await this.db
      .selectFrom('job_checklists')
      .select(['id', 'item_key', 'label_ar', 'phase', 'photo_required', 'done', 'done_at'])
      .where('booking_id', '=', bookingId)
      .orderBy('sort')
      .execute();
    const photos = await this.db
      .selectFrom('job_photos')
      .select(['id', 'phase', 'content_type', 'created_at', 'storage_key'])
      .where('booking_id', '=', bookingId)
      .where('scan_status', '=', 'clean')
      .execute();

    let address: Record<string, unknown> | null = null;
    let customerPhone: string | null = null;
    if (window.open) {
      const snapshot = await sql<{ snapshot: Record<string, unknown> }>`
        SELECT snapshot FROM booking_addresses WHERE booking_id = ${bookingId}
      `.execute(this.db);
      address = snapshot.rows[0]?.snapshot ?? null;
      const customer = await this.db
        .selectFrom('bookings')
        .innerJoin('users', 'users.id', 'bookings.customer_id')
        .select('users.phone')
        .where('bookings.id', '=', bookingId)
        .executeTakeFirst();
      customerPhone = customer?.phone ?? null;
      // Every read of personal data in the job window is logged (MVP-079).
      for (const field of ['address', 'phone']) {
        await this.db
          .insertInto('personal_data_access_logs')
          .values({
            actor_user_id: user.id,
            booking_id: bookingId,
            field,
            purpose: 'job_execution',
          })
          .execute();
      }
    }

    return {
      id: booking.id,
      bookingNumber: booking.booking_number,
      status: booking.status,
      slotStart: booking.slot_start,
      slotEnd: booking.slot_end,
      durationMinutes: booking.duration_minutes,
      notes: booking.notes,
      items: items.map((item) => ({
        descriptionAr: item.description_ar,
        quantity: item.quantity,
        kind: item.kind,
      })),
      checklist: checklist.map((item) => ({
        id: item.id,
        key: item.item_key,
        labelAr: item.label_ar,
        phase: item.phase,
        photoRequired: item.photo_required,
        done: item.done,
        doneAt: item.done_at,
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
      jobWindow: window,
      address,
      customerPhone,
      contactVisible: window.open,
      rulesAr: window.open
        ? 'لا تشارك عنوان العميل أو رقمه خارج نافذة العمل. لا تطلب أي مبلغ نقدي.'
        : 'سيظهر العنوان ورقم العميل عند اقتراب موعد العمل. تواصل مع المشرف عند الحاجة.',
    };
  }

  private async bookingForStaff(user: AuthUser, bookingId: string) {
    const assignment = await this.assignment(user.id, bookingId);
    if (!assignment) throw forbidden('This job is not assigned to you');
    const booking = await this.db
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Job not found');
    return booking;
  }

  async transition(
    user: AuthUser,
    bookingId: string,
    input: {
      to: 'en_route' | 'arrived' | 'in_progress' | 'completed';
      completionCode?: string;
      note?: string;
    },
  ) {
    const booking = await this.bookingForStaff(user, bookingId);
    const check = canTransition(bookingMachine, booking.status, input.to, 'staff', input.note);
    if (!check.ok)
      throw conflict(
        (check.code ?? 'ILLEGAL_TRANSITION') as never,
        check.message ?? 'Illegal transition',
      );

    if (input.to === 'in_progress') {
      const photos = await this.db
        .selectFrom('job_photos')
        .select('id')
        .where('booking_id', '=', bookingId)
        .where('phase', '=', 'before')
        .where('scan_status', '=', 'clean')
        .executeTakeFirst();
      const required = await this.db
        .selectFrom('job_checklists')
        .select('id')
        .where('booking_id', '=', bookingId)
        .where('phase', '=', 'before')
        .where('photo_required', '=', true)
        .executeTakeFirst();
      if (required && !photos)
        throw conflict('ILLEGAL_TRANSITION', 'Upload a before photo before starting the job');
    }
    if (input.to === 'completed') {
      const after = await this.db
        .selectFrom('job_photos')
        .select('id')
        .where('booking_id', '=', bookingId)
        .where('phase', '=', 'after')
        .where('scan_status', '=', 'clean')
        .executeTakeFirst();
      if (!after)
        throw conflict('ILLEGAL_TRANSITION', 'Upload an after photo before completing the job');
      if (!booking.completion_code || input.completionCode !== booking.completion_code) {
        throw conflict('ILLEGAL_TRANSITION', 'The customer completion code is required');
      }
      const outstanding = await this.db
        .selectFrom('job_checklists')
        .select('id')
        .where('booking_id', '=', bookingId)
        .where('done', '=', false)
        .executeTakeFirst();
      if (outstanding)
        throw conflict('ILLEGAL_TRANSITION', 'Complete the checklist before finishing');
    }

    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('bookings')
        .set({
          status: input.to,
          ...(input.to === 'completed' ? { completed_at: new Date() } : {}),
        })
        .where('id', '=', bookingId)
        .execute();
      await trx
        .insertInto('state_transitions')
        .values({
          entity_type: 'booking',
          entity_id: bookingId,
          from_state: booking.status,
          to_state: input.to,
          actor_user_id: user.id,
          actor_role: 'staff',
          reason: input.note ?? null,
          metadata: {},
        })
        .execute();
      if (input.to === 'completed') {
        await trx
          .updateTable('staff_assignments')
          .set({ status: 'completed' })
          .where('booking_id', '=', bookingId)
          .where('status', '=', 'active')
          .execute();
      }
      await enqueueOutbox(trx, {
        eventType: `booking.${input.to}`,
        aggregateType: 'booking',
        aggregateId: bookingId,
        payload: { bookingId },
        dedupeKey: `booking-${input.to}:${bookingId}`,
      });
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: 'staff',
        action: `job.${input.to}`,
        entityType: 'booking',
        entityId: bookingId,
        requestId: undefined,
      });
    });
    return { id: bookingId, status: input.to };
  }

  async updateChecklist(user: AuthUser, bookingId: string, key: string, done: boolean) {
    await this.bookingForStaff(user, bookingId);
    const item = await this.db
      .selectFrom('job_checklists')
      .select(['id'])
      .where('booking_id', '=', bookingId)
      .where('item_key', '=', key)
      .executeTakeFirst();
    if (!item) throw notFound('Checklist item not found');
    await this.db
      .updateTable('job_checklists')
      .set({ done, done_by: done ? user.id : null, done_at: done ? new Date() : null })
      .where('id', '=', item.id)
      .execute();
    return { key, done };
  }

  async addPhoto(
    user: AuthUser,
    bookingId: string,
    input: {
      phase: 'before' | 'after' | 'damage';
      file: Express.Multer.File | undefined;
    },
  ) {
    const assignment = await this.assignment(user.id, bookingId);
    if (!assignment) throw forbidden('This job is not assigned to you');
    if (!input.file?.buffer?.length) {
      throw badRequest('VALIDATION_ERROR', 'A photo file is required');
    }
    if (input.file.size > 10 * 1024 * 1024) {
      throw badRequest('VALIDATION_ERROR', 'Photo exceeds the 10 MB limit');
    }
    const detected = detectImageType(input.file.buffer);
    if (!detected) {
      throw badRequest('VALIDATION_ERROR', 'Only JPEG, PNG or WebP photos are accepted');
    }
    if (input.file.mimetype && !input.file.mimetype.startsWith('image/')) {
      throw badRequest('VALIDATION_ERROR', 'The uploaded file is not an image');
    }

    const scan = await this.storage.scan(input.file.buffer);
    if (scan === 'infected') {
      throw badRequest('VALIDATION_ERROR', 'The photo failed the security scan');
    }

    // The key is always minted here. A caller cannot choose or overwrite an object path.
    const storageKey = `bookings/${bookingId}/${randomUUID()}.${detected.extension}`;
    await this.storage.putObject({
      key: storageKey,
      body: input.file.buffer,
      contentType: detected.contentType,
    });

    let photo: { id: string; scan_status: 'pending' | 'clean' | 'infected' };
    try {
      photo = await this.db
        .insertInto('job_photos')
        .values({
          booking_id: bookingId,
          phase: input.phase,
          storage_key: storageKey,
          content_type: detected.contentType,
          size_bytes: input.file.size,
          scan_status: 'clean',
          uploaded_by: user.id,
        })
        .returning(['id', 'scan_status'])
        .executeTakeFirstOrThrow();
    } catch (error) {
      await this.storage.deleteObject(storageKey);
      throw error;
    }

    await writeAudit(this.db, {
      actorUserId: user.id,
      actorRole: 'staff',
      action: 'job.photo_uploaded',
      entityType: 'job_photo',
      entityId: photo.id,
      metadata: {
        bookingId,
        phase: input.phase,
        contentType: detected.contentType,
        sizeBytes: input.file.size,
        scanStatus: photo.scan_status,
      },
    });
    return {
      id: photo.id,
      scanStatus: photo.scan_status,
      contentType: detected.contentType,
      sizeBytes: input.file.size,
      url: await this.storage.signedGetUrl(storageKey),
      noteAr: 'تم رفع الصورة وفحصها. لا تشارك رابط الصورة خارج التطبيق.',
    };
  }

  async addEvent(user: AuthUser, bookingId: string, input: StaffEventInput) {
    const booking = await this.bookingForStaff(user, bookingId);
    const event = await this.db
      .insertInto('job_events')
      .values({
        booking_id: bookingId,
        staff_id: user.id,
        type: input.type,
        note: input.note,
        photo_key: input.photoKey ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (
      ['extra_work', 'damage', 'safety_concern', 'access_refused', 'cannot_complete'].includes(
        input.type,
      )
    ) {
      if (['arrived', 'in_progress'].includes(booking.status)) {
        await this.db.transaction().execute(async (trx) => {
          await trx
            .updateTable('bookings')
            .set({ status: 'issue_reported' })
            .where('id', '=', bookingId)
            .execute();
          await trx
            .insertInto('state_transitions')
            .values({
              entity_type: 'booking',
              entity_id: bookingId,
              from_state: booking.status,
              to_state: 'issue_reported',
              actor_user_id: user.id,
              actor_role: 'staff',
              reason: input.note,
              metadata: { eventType: input.type },
            })
            .execute();
          await this.opsAlert(trx, bookingId, input);
        });
      }
    }
    await enqueueOutbox(this.db, {
      eventType: 'job.event_reported',
      aggregateType: 'booking',
      aggregateId: bookingId,
      payload: { bookingId, type: input.type },
      dedupeKey: `job-event:${event.id}`,
    });
    return { id: event.id, type: input.type };
  }

  private async opsAlert(trx: Transaction<Database>, bookingId: string, input: StaffEventInput) {
    await enqueueOutbox(trx, {
      eventType: `alert.job_${input.type}`,
      aggregateType: 'booking',
      aggregateId: bookingId,
      payload: { bookingId, type: input.type },
      dedupeKey: `alert-job-${input.type}:${bookingId}`,
    });
  }

  async customerCall(user: AuthUser, bookingId: string) {
    const booking = await this.bookingForStaff(user, bookingId);
    const window = this.window(booking);
    if (!window.open) throw forbidden('The call link is only available inside the job window');
    const customer = await this.db
      .selectFrom('bookings')
      .innerJoin('users', 'users.id', 'bookings.customer_id')
      .select('users.phone')
      .where('bookings.id', '=', bookingId)
      .executeTakeFirst();
    if (!customer?.phone) throw notFound('Customer phone is unavailable');
    await this.db
      .insertInto('personal_data_access_logs')
      .values({
        actor_user_id: user.id,
        booking_id: bookingId,
        field: 'phone',
        purpose: 'job_call',
      })
      .execute();
    return { tel: `tel:${customer.phone}`, expiresAt: window.closesAt };
  }

  async jobWindowSettings() {
    return {
      beforeMinutes: await this.settings.getNumber('job_window_before_minutes', 120),
      afterMinutes: await this.settings.getNumber('job_window_after_minutes', 120),
      noteAr: 'العنوان والهاتف يظهران فقط داخل نافذة العمل.',
    };
  }
}
