import { Injectable } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { bookingMachine, canTransition, type BookingState } from '@buraidah/contracts';
import { InjectDb } from '../../db/db.module';
import type { Database, Db } from '../../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { writeAudit, enqueueOutbox } from '../../common/audit';
import type { AuthUser } from '../../common/auth-context';
import { BookingsService } from '../bookings/bookings.service';
import { SettingsService, SETTING_KEYS } from '../settings/settings.service';

const ACTIVE_BOOKING_STATUSES: BookingState[] = [
  'confirmed',
  'assigned',
  'en_route',
  'arrived',
  'in_progress',
  'issue_reported',
];

@Injectable()
export class AdminService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly bookings: BookingsService,
    private readonly settings: SettingsService,
  ) {}

  async scopedZoneIds(actor: AuthUser): Promise<string[] | null> {
    if (actor.role !== 'dispatcher') return null;
    const rows = await this.db
      .selectFrom('dispatcher_zones')
      .select('zone_id')
      .where('user_id', '=', actor.id)
      .execute();
    return rows.map((row) => row.zone_id);
  }

  async listBookings(
    actor: AuthUser,
    filters: {
      status?: string;
      from?: string;
      to?: string;
      q?: string;
      zoneId?: string;
      limit?: number;
    },
  ) {
    const zones = await this.scopedZoneIds(actor);
    if (zones && zones.length === 0) return { total: 0, items: [] };
    let query = this.db
      .selectFrom('bookings')
      .leftJoin('zones', 'zones.id', 'bookings.zone_id')
      .select([
        'bookings.id',
        'bookings.booking_number',
        'bookings.status',
        'bookings.total_halalas',
        'bookings.slot_start',
        'bookings.slot_end',
        'bookings.duration_minutes',
        'bookings.created_at',
        'zones.name_ar as zone_name',
        'bookings.customer_id',
      ])
      .orderBy('bookings.slot_start', 'asc')
      .limit(Math.min(filters.limit ?? 100, 200));
    if (filters.status) query = query.where('bookings.status', '=', filters.status as BookingState);
    if (filters.zoneId) query = query.where('bookings.zone_id', '=', filters.zoneId);
    if (filters.from) query = query.where('bookings.slot_start', '>=', new Date(filters.from));
    if (filters.to) query = query.where('bookings.slot_start', '<=', new Date(filters.to));
    if (filters.q) {
      query = query.where((eb) =>
        eb.or([eb('bookings.booking_number', 'ilike', `%${filters.q}%`)]),
      );
    }
    if (zones) query = query.where('bookings.zone_id', 'in', zones);
    const rows = await query.execute();
    return {
      total: rows.length,
      items: rows.map((row) => ({
        id: row.id,
        bookingNumber: row.booking_number,
        status: row.status,
        totalHalalas: row.total_halalas,
        slotStart: row.slot_start,
        slotEnd: row.slot_end,
        durationMinutes: row.duration_minutes,
        zoneNameAr: row.zone_name,
        createdAt: row.created_at,
      })),
    };
  }

  async detail(actor: AuthUser, bookingId: string) {
    const zones = await this.scopedZoneIds(actor);
    if (zones) {
      const booking = await this.db
        .selectFrom('bookings')
        .select('zone_id')
        .where('id', '=', bookingId)
        .executeTakeFirst();
      if (!booking) throw notFound('Booking not found');
      if (!booking.zone_id || !zones.includes(booking.zone_id))
        throw forbidden('This booking is outside your zones');
    }
    const detail = await this.bookings.detailFor(bookingId, actor);
    const assignment = await this.db
      .selectFrom('staff_assignments')
      .innerJoin('crews', 'crews.id', 'staff_assignments.crew_id')
      .select([
        'staff_assignments.id',
        'staff_assignments.crew_id',
        'crews.name_ar as crew_name',
        'staff_assignments.starts_at',
        'staff_assignments.ends_at',
        'staff_assignments.status',
      ])
      .where('staff_assignments.booking_id', '=', bookingId)
      .where('staff_assignments.status', '=', 'active')
      .execute();
    return {
      ...detail,
      assignments: assignment.map((row) => ({
        id: row.id,
        crewId: row.crew_id,
        crewNameAr: row.crew_name,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        status: row.status,
      })),
    };
  }

  private async transition(
    trx: Transaction<Database>,
    booking: { id: string; status: BookingState },
    to: BookingState,
    actor: AuthUser,
    reason: string | undefined,
    metadata: Record<string, unknown> = {},
  ) {
    const check = canTransition(bookingMachine, booking.status, to, actor.role, reason);
    if (!check.ok)
      throw conflict(
        (check.code ?? 'ILLEGAL_TRANSITION') as never,
        check.message ?? 'Illegal transition',
      );
    await trx
      .updateTable('bookings')
      .set({
        status: to,
        ...(to === 'cancelled_by_company' ? { cancelled_at: new Date() } : {}),
        ...(to === 'completed' ? { completed_at: new Date() } : {}),
      })
      .where('id', '=', booking.id)
      .execute();
    await trx
      .insertInto('state_transitions')
      .values({
        entity_type: 'booking',
        entity_id: booking.id,
        from_state: booking.status,
        to_state: to,
        actor_user_id: actor.id,
        actor_role: actor.role,
        reason: reason ?? null,
        metadata,
      })
      .execute();
  }

  async assign(
    actor: AuthUser,
    bookingId: string,
    input: { crewId: string; startsAt: string; reason?: string },
    requestId: string,
  ) {
    const zones = await this.scopedZoneIds(actor);
    return this.db.transaction().execute(async (trx) => {
      const booking = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', bookingId)
        .forUpdate()
        .executeTakeFirst();
      if (!booking) throw notFound('Booking not found');
      if (zones && (!booking.zone_id || !zones.includes(booking.zone_id)))
        throw forbidden('This booking is outside your zones');
      if (booking.status !== 'confirmed')
        throw conflict('ILLEGAL_TRANSITION', 'Only confirmed bookings can be assigned');

      const crew = await trx
        .selectFrom('crews')
        .selectAll()
        .where('id', '=', input.crewId)
        .where('active', '=', true)
        .executeTakeFirst();
      if (!crew) throw notFound('Crew not found');
      if (crew.zone_id !== booking.zone_id)
        throw badRequest('VALIDATION_ERROR', 'The crew does not work in this zone');

      const members = await trx
        .selectFrom('crew_members')
        .select('staff_id')
        .where('crew_id', '=', crew.id)
        .execute();
      if (members.length === 0) throw badRequest('VALIDATION_ERROR', 'The crew has no staff');
      const start = booking.slot_start;
      const end = new Date(
        Math.max(booking.slot_end.getTime(), new Date(input.startsAt).getTime()),
      );

      // The database exclusion constraint is the final guard against overlapping crew jobs.
      try {
        for (const member of members) {
          await trx
            .insertInto('staff_assignments')
            .values({
              booking_id: booking.id,
              crew_id: crew.id,
              staff_id: member.staff_id,
              starts_at: start,
              ends_at: end,
            })
            .execute();
        }
      } catch (error) {
        if ((error as { code?: string }).code === '23P01') {
          throw conflict('SLOT_UNAVAILABLE', 'This crew already has an overlapping job');
        }
        throw error;
      }

      const completionCode = String(randomInt(0, 1_000_000)).padStart(6, '0');
      await trx
        .updateTable('bookings')
        .set({ completion_code: completionCode })
        .where('id', '=', booking.id)
        .execute();
      await this.transition(trx, booking, 'assigned', actor, input.reason ?? 'assignment', {
        crewId: crew.id,
      });

      const checklistItems = [
        ['arrival', 'تأكيد الوصول والسلامة', 'before', false],
        ['photo_before', 'تصوير الموقع قبل التنظيف', 'before', true],
        ['requirements', 'فحص المتطلبات والملاحظات', 'before', false],
        ['photo_after', 'تصوير النتيجة بعد التنظيف', 'after', true],
        ['customer_review', 'مراجعة العميل والملاحظات', 'after', false],
      ] as const;
      for (const [key, label, phase, photoRequired] of checklistItems) {
        await trx
          .insertInto('job_checklists')
          .values({
            booking_id: booking.id,
            item_key: key,
            label_ar: label,
            phase,
            photo_required: photoRequired,
          })
          .onConflict((oc) => oc.columns(['booking_id', 'item_key']).doNothing())
          .execute();
      }

      await enqueueOutbox(trx, {
        eventType: 'booking.assigned',
        aggregateType: 'booking',
        aggregateId: booking.id,
        payload: { bookingId: booking.id, crewId: crew.id },
        dedupeKey: `booking-assigned:${booking.id}:${crew.id}`,
      });
      await writeAudit(trx, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'booking.assigned',
        entityType: 'booking',
        entityId: booking.id,
        requestId,
        metadata: { crewId: crew.id, reason: input.reason ?? null },
      });
      return { bookingId: booking.id, crewId: crew.id, status: 'assigned' as const };
    });
  }

  async unassign(actor: AuthUser, bookingId: string, reason: string, requestId: string) {
    return this.db.transaction().execute(async (trx) => {
      const booking = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', bookingId)
        .forUpdate()
        .executeTakeFirst();
      if (!booking) throw notFound('Booking not found');
      if (booking.status !== 'assigned')
        throw conflict('ILLEGAL_TRANSITION', 'This booking is not assigned');
      await trx
        .updateTable('staff_assignments')
        .set({ status: 'cancelled' })
        .where('booking_id', '=', booking.id)
        .where('status', '=', 'active')
        .execute();
      await this.transition(trx, booking, 'confirmed', actor, reason);
      await writeAudit(trx, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'booking.unassigned',
        entityType: 'booking',
        entityId: booking.id,
        requestId,
        metadata: { reason },
      });
      return { bookingId: booking.id, status: 'confirmed' as const };
    });
  }

  async cancelBooking(actor: AuthUser, bookingId: string, reason: string, requestId: string) {
    return this.db.transaction().execute(async (trx) => {
      const booking = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', bookingId)
        .forUpdate()
        .executeTakeFirst();
      if (!booking) throw notFound('Booking not found');
      await this.transition(trx, booking, 'cancelled_by_company', actor, reason);
      await trx
        .updateTable('staff_assignments')
        .set({ status: 'cancelled' })
        .where('booking_id', '=', booking.id)
        .where('status', '=', 'active')
        .execute();
      await trx
        .updateTable('payment_intents')
        .set({ status: 'cancelled' })
        .where('booking_id', '=', booking.id)
        .where('status', 'in', ['pending', 'requires_action'])
        .execute();
      await enqueueOutbox(trx, {
        eventType: 'booking.cancelled_by_company',
        aggregateType: 'booking',
        aggregateId: booking.id,
        payload: { bookingId: booking.id, reason },
        dedupeKey: `booking-company-cancel:${booking.id}`,
      });
      await writeAudit(trx, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'booking.cancelled_by_company',
        entityType: 'booking',
        entityId: booking.id,
        requestId,
        metadata: { reason },
      });
      return { bookingId: booking.id, status: 'cancelled_by_company' as const };
    });
  }

  async transitionBooking(
    actor: AuthUser,
    bookingId: string,
    to: string,
    reason: string | undefined,
    requestId: string,
  ) {
    return this.db.transaction().execute(async (trx) => {
      const booking = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', bookingId)
        .forUpdate()
        .executeTakeFirst();
      if (!booking) throw notFound('Booking not found');
      if (['cancelled_by_customer', 'cancelled_by_company', 'refunded'].includes(to)) {
        throw conflict(
          'ILLEGAL_TRANSITION',
          'Use the cancellation or refund endpoints for this transition',
        );
      }
      await this.transition(trx, booking, to as BookingState, actor, reason);
      await writeAudit(trx, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'booking.transition',
        entityType: 'booking',
        entityId: booking.id,
        requestId,
        metadata: { from: booking.status, to, reason: reason ?? null },
      });
      return { bookingId: booking.id, status: to };
    });
  }

  async dispatcherReschedule(
    actor: AuthUser,
    bookingId: string,
    input: { slotStart: string; slotHoldId?: string; reason: string },
  ) {
    return this.db.transaction().execute(async (trx) => {
      const booking = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', bookingId)
        .forUpdate()
        .executeTakeFirst();
      if (!booking) throw notFound('Booking not found');
      if (!ACTIVE_BOOKING_STATUSES.includes(booking.status)) {
        throw conflict('ILLEGAL_TRANSITION', 'This booking cannot be rescheduled');
      }
      const start = new Date(input.slotStart);
      if (Number.isNaN(start.getTime())) throw badRequest('VALIDATION_ERROR', 'Invalid slot start');
      const durationMs = booking.slot_end.getTime() - booking.slot_start.getTime();
      const end = new Date(start.getTime() + durationMs);
      // New hold first, then swap, in one transaction (MVP-044).
      try {
        const hold = await trx
          .insertInto('slot_holds')
          .values({
            customer_id: booking.customer_id,
            zone_id: booking.zone_id ?? '',
            slot_start: start,
            slot_end: end,
            expires_at: new Date(Date.now() + 5 * 60_000),
            status: 'converted',
            booking_id: booking.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        void hold;
      } catch (error) {
        if ((error as { code?: string }).code === '23P01') {
          throw conflict('SLOT_UNAVAILABLE', 'The new time conflicts with another hold or booking');
        }
        throw error;
      }
      await trx
        .updateTable('bookings')
        .set({ slot_start: start, slot_end: end })
        .where('id', '=', booking.id)
        .execute();
      await trx
        .updateTable('staff_assignments')
        .set({ status: 'cancelled' })
        .where('booking_id', '=', booking.id)
        .where('status', '=', 'active')
        .execute();
      if (booking.status === 'assigned') {
        await this.transition(trx, booking, 'confirmed', actor, input.reason);
      }
      await trx
        .insertInto('state_transitions')
        .values({
          entity_type: 'booking',
          entity_id: booking.id,
          from_state: booking.status,
          to_state: booking.status,
          actor_user_id: actor.id,
          actor_role: actor.role,
          reason: `dispatcher_reschedule: ${input.reason}`,
          metadata: { newSlotStart: start.toISOString() },
        })
        .execute();
      await enqueueOutbox(trx, {
        eventType: 'booking.rescheduled',
        aggregateType: 'booking',
        aggregateId: booking.id,
        payload: { bookingId: booking.id, slotStart: start.toISOString() },
        dedupeKey: `booking-rescheduled-admin:${booking.id}:${start.toISOString()}`,
      });
      await writeAudit(trx, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'booking.rescheduled',
        entityType: 'booking',
        entityId: booking.id,
        metadata: { reason: input.reason, newSlotStart: start.toISOString() },
      });
      return { bookingId: booking.id, slotStart: start, slotEnd: end };
    });
  }

  private queueQuery(zones: string[] | null) {
    let query = this.db
      .selectFrom('bookings')
      .select(['id', 'booking_number', 'status', 'slot_start', 'total_halalas'])
      .orderBy('slot_start', 'asc')
      .limit(100);
    if (zones) query = query.where('zone_id', 'in', zones);
    return query;
  }

  async queues(actor: AuthUser) {
    const zones = await this.scopedZoneIds(actor);
    if (zones && zones.length === 0) {
      return {
        unassigned: [],
        late: [],
        quoteRequests: [],
        paymentFailed: [],
        openIssues: [],
        atRisk: [],
      };
    }
    const now = new Date();
    const unassigned = await this.queueQuery(zones).where('status', '=', 'confirmed').execute();
    const late = await this.queueQuery(zones)
      .where('status', 'in', ['assigned', 'en_route'])
      .where('slot_start', '<', now)
      .execute();
    const quoteRequests = await this.queueQuery(zones)
      .where('status', '=', 'quote_requested')
      .execute();
    const paymentFailed = await this.queueQuery(zones)
      .where('status', '=', 'payment_failed')
      .execute();
    const issues = await this.queueQuery(zones).where('status', '=', 'issue_reported').execute();
    const atRisk = await this.queueQuery(zones)
      .where('status', '=', 'confirmed')
      .where('slot_start', '<', new Date(now.getTime() + 24 * 60 * 60 * 1000))
      .execute();
    const map = (rows: typeof unassigned) =>
      rows.map((row) => ({
        id: row.id,
        bookingNumber: row.booking_number,
        status: row.status,
        slotStart: row.slot_start,
        totalHalalas: row.total_halalas,
      }));
    return {
      unassigned: map(unassigned),
      late: map(late),
      quoteRequests: map(quoteRequests),
      paymentFailed: map(paymentFailed),
      openIssues: map(issues),
      atRisk: map(atRisk),
    };
  }

  async suggestions(actor: AuthUser, bookingId: string) {
    const booking = await this.db
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', bookingId)
      .executeTakeFirst();
    if (!booking) throw notFound('Booking not found');
    const zones = await this.scopedZoneIds(actor);
    if (zones && (!booking.zone_id || !zones.includes(booking.zone_id)))
      throw forbidden('This booking is outside your zones');
    const crews = await this.db
      .selectFrom('crews')
      .selectAll()
      .where('zone_id', '=', booking.zone_id ?? '')
      .where('active', '=', true)
      .execute();
    const skills = await this.db
      .selectFrom('booking_items')
      .innerJoin('services', 'services.id', 'booking_items.service_id')
      .select('services.required_skill')
      .where('booking_items.booking_id', '=', bookingId)
      .execute();
    const requiredSkills = skills
      .map((row) => row.required_skill)
      .filter((skill): skill is string => Boolean(skill));
    const active = await this.db
      .selectFrom('staff_assignments')
      .select(['crew_id', sql<number>`count(*)::int`.as('jobs')])
      .where('status', '=', 'active')
      .where('starts_at', '>', new Date())
      .groupBy('crew_id')
      .execute();
    return crews
      .filter((crew) => requiredSkills.every((skill) => crew.skills.includes(skill)))
      .map((crew) => ({
        crewId: crew.id,
        nameAr: crew.name_ar,
        workload: active.find((row) => row.crew_id === crew.id)?.jobs ?? 0,
        travelRank: 0,
        hardFiltersPassed: true,
      }))
      .sort((a, b) => a.workload - b.workload);
  }

  async crews() {
    const rows = await this.db
      .selectFrom('crews')
      .innerJoin('zones', 'zones.id', 'crews.zone_id')
      .leftJoin('vehicles', 'vehicles.id', 'crews.vehicle_id')
      .select([
        'crews.id',
        'crews.name_ar',
        'crews.skills',
        'crews.active',
        'zones.name_ar as zone_name',
        'vehicles.plate as vehicle_plate',
      ])
      .orderBy('crews.name_ar')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      nameAr: row.name_ar,
      skills: row.skills,
      active: row.active,
      zoneNameAr: row.zone_name,
      vehiclePlate: row.vehicle_plate,
    }));
  }

  async staff() {
    const rows = await this.db
      .selectFrom('staff_profiles')
      .innerJoin('users', 'users.id', 'staff_profiles.user_id')
      .select([
        'users.id',
        'staff_profiles.employee_code',
        'staff_profiles.full_name_ar',
        'staff_profiles.skills',
        'staff_profiles.active',
        'users.phone',
      ])
      .orderBy('staff_profiles.full_name_ar')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      employeeCode: row.employee_code,
      nameAr: row.full_name_ar,
      skills: row.skills,
      active: row.active,
      phoneLast4: row.phone?.slice(-4) ?? null,
    }));
  }

  async createCrew(
    actor: AuthUser,
    input: {
      nameAr: string;
      zoneId: string;
      vehicleId?: string;
      skills: string[];
      staffIds: string[];
    },
    requestId: string,
  ) {
    return this.db.transaction().execute(async (trx) => {
      const crew = await trx
        .insertInto('crews')
        .values({
          name_ar: input.nameAr,
          zone_id: input.zoneId,
          vehicle_id: input.vehicleId ?? null,
          skills: input.skills,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      for (const staffId of input.staffIds) {
        await trx
          .insertInto('crew_members')
          .values({ crew_id: crew.id, staff_id: staffId })
          .execute();
      }
      await writeAudit(trx, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'crew.created',
        entityType: 'crew',
        entityId: crew.id,
        requestId,
        metadata: { zoneId: input.zoneId, staffCount: input.staffIds.length },
      });
      return { id: crew.id };
    });
  }

  async addAvailability(
    actor: AuthUser,
    crewId: string,
    slots: Array<{ startsAt: string; endsAt: string }>,
  ) {
    const crew = await this.db
      .selectFrom('crews')
      .select('id')
      .where('id', '=', crewId)
      .executeTakeFirst();
    if (!crew) throw notFound('Crew not found');
    const values = slots.map((slot) => ({
      crew_id: crewId,
      starts_at: new Date(slot.startsAt),
      ends_at: new Date(slot.endsAt),
    }));
    try {
      await this.db.insertInto('availability_slots').values(values).execute();
    } catch (error) {
      if ((error as { code?: string }).code === '23P01') {
        throw conflict('SLOT_UNAVAILABLE', 'One of these shifts overlaps an existing shift');
      }
      throw error;
    }
    await writeAudit(this.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'crew.availability_added',
      entityType: 'crew',
      entityId: crewId,
      metadata: { count: values.length },
    });
    return { added: values.length };
  }

  async auditLogs(limit = 100) {
    const rows = await this.db
      .selectFrom('audit_logs')
      .leftJoin('users', 'users.id', 'audit_logs.actor_user_id')
      .select([
        'audit_logs.id',
        'audit_logs.action',
        'audit_logs.entity_type',
        'audit_logs.entity_id',
        'audit_logs.actor_role',
        'audit_logs.request_id',
        'audit_logs.created_at',
        'users.email as actor_email',
      ])
      .orderBy('audit_logs.created_at', 'desc')
      .limit(Math.min(limit, 500))
      .execute();
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      actorRole: row.actor_role,
      actorEmail: row.actor_email,
      requestId: row.request_id,
      createdAt: row.created_at,
    }));
  }

  async updateSetting(
    actor: AuthUser,
    key: string,
    value: unknown,
    reason: string,
    requestId: string,
  ) {
    return this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('system_settings')
        .select('value')
        .where('key', '=', key)
        .executeTakeFirst();
      if (!existing) throw notFound('Unknown setting');
      await trx
        .updateTable('system_settings')
        .set({ value: JSON.stringify(value), updated_by: actor.id, updated_at: new Date() })
        .where('key', '=', key)
        .execute();
      await writeAudit(trx, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'settings.updated',
        entityType: 'system_setting',
        entityId: null,
        requestId,
        metadata: { key, previous: existing.value, next: value, reason },
      });
      return { key, value, reason };
    });
  }

  async updateFlag(
    actor: AuthUser,
    key: string,
    enabled: boolean,
    reason: string,
    requestId: string,
  ) {
    return this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('feature_flags')
        .select('enabled')
        .where('key', '=', key)
        .executeTakeFirst();
      if (!existing) throw notFound('Unknown feature flag');
      await trx
        .updateTable('feature_flags')
        .set({ enabled, updated_by: actor.id, updated_at: new Date() })
        .where('key', '=', key)
        .execute();
      await writeAudit(trx, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'feature_flag.updated',
        entityType: 'feature_flag',
        entityId: null,
        requestId,
        metadata: { key, previous: existing.enabled, next: enabled, reason },
      });
      return { key, enabled };
    });
  }

  async settingsView() {
    return {
      settings: await this.settings.listSettings(),
      flags: await this.db
        .selectFrom('feature_flags')
        .select(['key', 'enabled', 'description_ar'])
        .orderBy('key')
        .execute(),
    };
  }

  async overview() {
    const today = new Date();
    const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
    const counts = await this.db
      .selectFrom('bookings')
      .select(['status', sql<number>`count(*)::int`.as('count')])
      .where('slot_start', '<', tomorrow)
      .groupBy('status')
      .execute();
    const revenue = await this.db
      .selectFrom('ledger_entries')
      .select(({ fn }) => [fn.sum<number>('amount_halalas').as('net')])
      .executeTakeFirst();
    const openTickets = await this.db
      .selectFrom('support_tickets')
      .select(sql<number>`count(*)::int`.as('count'))
      .where('status', 'in', ['open', 'pending_customer'])
      .executeTakeFirst();
    const pendingRefunds = await this.db
      .selectFrom('refunds')
      .select(sql<number>`count(*)::int`.as('count'))
      .where('status', 'in', ['requested', 'approved', 'processing'])
      .executeTakeFirst();
    return {
      statusCounts: Object.fromEntries(counts.map((row) => [row.status, row.count])),
      ledgerNetHalalas: revenue?.net ?? 0,
      openTickets: openTickets?.count ?? 0,
      pendingRefunds: pendingRefunds?.count ?? 0,
      generatedAt: new Date().toISOString(),
    };
  }

  async metrics() {
    const total = await this.db
      .selectFrom('bookings')
      .select(sql<number>`count(*)::int`.as('count'))
      .executeTakeFirst();
    const paid = await this.db
      .selectFrom('bookings')
      .select(sql<number>`count(*)::int`.as('count'))
      .where('status', 'not in', [
        'draft',
        'awaiting_payment',
        'quote_requested',
        'payment_failed',
        'quote_declined',
      ])
      .executeTakeFirst();
    const completed = await this.db
      .selectFrom('bookings')
      .select(sql<number>`count(*)::int`.as('count'))
      .where('status', '=', 'completed')
      .executeTakeFirst();
    const cancelled = await this.db
      .selectFrom('bookings')
      .select(sql<number>`count(*)::int`.as('count'))
      .where('status', 'in', ['cancelled_by_customer', 'cancelled_by_company'])
      .executeTakeFirst();
    const quotes = await this.db
      .selectFrom('quotes')
      .select(['status', sql<number>`count(*)::int`.as('count')])
      .groupBy('status')
      .execute();
    const accepted = quotes.find((row) => row.status === 'accepted')?.count ?? 0;
    const sent = quotes
      .filter((row) => row.status !== 'draft')
      .reduce((sum, row) => sum + row.count, 0);
    const refunds = await this.db
      .selectFrom('refunds')
      .select(sql<number>`count(*)::int`.as('count'))
      .executeTakeFirst();
    const repeat = await this.db
      .selectFrom('bookings')
      .select('customer_id')
      .groupBy('customer_id')
      .having(({ fn }) => fn.countAll(), '>', 1)
      .execute();
    return {
      bookingConversionBps: total?.count
        ? Math.round(((paid?.count ?? 0) * 10000) / total.count)
        : 0,
      quoteAcceptanceBps: sent ? Math.round((accepted * 10000) / sent) : 0,
      completionRateBps: total?.count
        ? Math.round(((completed?.count ?? 0) * 10000) / total.count)
        : 0,
      cancellationRateBps: total?.count
        ? Math.round(((cancelled?.count ?? 0) * 10000) / total.count)
        : 0,
      refundRateBps: total?.count ? Math.round(((refunds?.count ?? 0) * 10000) / total.count) : 0,
      repeatCustomerCount: repeat.length,
      onTimeArrivalBps: null,
      averageJobDurationMinutes: null,
      paymentSuccessBps: null,
      supportFirstResponseMinutes: null,
      noteAr:
        'المؤشرات المحسوبة من الأحداث فقط. المؤشرات الفارغة تحتاج بيانات تشغيل حقيقية ولم تُختلق.',
    };
  }

  async reviewQueue() {
    const rows = await this.db
      .selectFrom('reviews')
      .selectAll()
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      bookingId: row.booking_id,
      rating: row.rating,
      comment: row.comment,
      status: row.status,
      createdAt: row.created_at,
    }));
  }

  async moderateReview(
    actor: AuthUser,
    reviewId: string,
    status: 'published' | 'rejected',
    requestId: string,
  ) {
    const review = await this.db
      .selectFrom('reviews')
      .select('id')
      .where('id', '=', reviewId)
      .executeTakeFirst();
    if (!review) throw notFound('Review not found');
    await this.db
      .updateTable('reviews')
      .set({ status, moderated_by: actor.id })
      .where('id', '=', reviewId)
      .execute();
    await writeAudit(this.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'review.moderated',
      entityType: 'review',
      entityId: reviewId,
      requestId,
      metadata: { status },
    });
    return { id: reviewId, status };
  }

  async zonesPausedSetting(actor: AuthUser, paused: boolean, reason: string, requestId: string) {
    return this.updateSetting(actor, SETTING_KEYS.killSwitchZonesPaused, paused, reason, requestId);
  }

  async systemUserId(): Promise<string | null> {
    return this.settings.get<string | null>('system_user_id', null);
  }

  randomId(): string {
    return randomUUID();
  }
}
