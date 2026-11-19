import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';
import { AppError, badRequest, notFound } from '../../common/errors';
import { SettingsService, SETTING_KEYS } from '../settings/settings.service';
import { CatalogService } from '../catalog/catalog.service';
import { PricingService } from '../pricing/pricing.service';
import { daySlotStarts, isPastLeadTime, overlaps, riyadhDayBounds } from '../../domain/slots';

interface WorkHours {
  open: string;
  close: string;
  days: number[];
}

@Injectable()
export class AvailabilityService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly catalog: CatalogService,
    private readonly pricing: PricingService,
  ) {}

  private async workHours(
    day: string,
  ): Promise<{ open: string; close: string; open_day: boolean }> {
    const settings = await this.settings.get<WorkHours>(SETTING_KEYS.workHours, {
      open: '09:00',
      close: '19:00',
      days: [0, 1, 2, 3, 4, 6],
    });
    const dayOfWeek = new Date(`${day}T12:00:00+03:00`).getUTCDay();
    const exception = await this.db
      .selectFrom('calendar_exceptions')
      .select(['kind', 'config'])
      .where('day', '=', day)
      .where('active', '=', true)
      .executeTakeFirst();
    if (exception?.kind === 'holiday' || exception?.kind === 'blackout') {
      return { open: settings.open, close: settings.close, open_day: false };
    }
    if (exception?.kind === 'ramadan_hours') {
      const config = exception.config as { open?: string; close?: string };
      return {
        open: config.open ?? settings.open,
        close: config.close ?? settings.close,
        open_day: settings.days.includes(dayOfWeek),
      };
    }
    return {
      open: settings.open,
      close: settings.close,
      open_day: settings.days.includes(dayOfWeek),
    };
  }

  async availability(
    userId: string,
    input: { date: string; serviceId: string; addressId: string },
  ) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date))
      throw badRequest('VALIDATION_ERROR', 'date must be yyyy-mm-dd');
    if (await this.settings.killSwitch('zones_paused'))
      return { date: input.date, slots: [], reason: 'zones_paused' };
    const zone = await this.pricing.resolveAddressZone(userId, input.addressId);
    const service = await this.db
      .selectFrom('services')
      .select(['id', 'duration_minutes', 'buffer_minutes'])
      .where('id', '=', input.serviceId)
      .where('status', '=', 'published')
      .executeTakeFirst();
    if (!service) throw notFound('Service not found');
    const offered = await this.catalog.serviceIdsInZone(service.id, zone.zoneId);
    if (!offered) return { date: input.date, slots: [], reason: 'service_not_in_zone' };

    const now = new Date();
    const horizonDays = await this.settings.getNumber(SETTING_KEYS.bookingHorizonDays, 30);
    const leadMinutes = await this.settings.getNumber(SETTING_KEYS.leadTimeMinutes, 120);
    const bounds = riyadhDayBounds(input.date);
    if (bounds.start.getTime() > now.getTime() + horizonDays * 24 * 60 * 60 * 1000) {
      return { date: input.date, slots: [], reason: 'beyond_horizon' };
    }

    const hours = await this.workHours(input.date);
    if (!hours.open_day) return { date: input.date, slots: [], reason: 'closed' };
    const duration = service.duration_minutes + service.buffer_minutes;
    const candidates = daySlotStarts({
      day: input.date,
      open: hours.open,
      close: hours.close,
      stepMinutes: 60,
      durationMinutes: duration,
    }).filter((start) => !isPastLeadTime(start, now, leadMinutes));
    if (candidates.length === 0) return { date: input.date, slots: [], reason: 'no_slots' };

    const shifts = await this.db
      .selectFrom('availability_slots')
      .innerJoin('crews', 'crews.id', 'availability_slots.crew_id')
      .select(['availability_slots.starts_at', 'availability_slots.ends_at'])
      .where('crews.zone_id', '=', zone.zoneId)
      .where('crews.active', '=', true)
      .where('availability_slots.status', '=', 'open')
      .where('availability_slots.starts_at', '<', bounds.end)
      .where('availability_slots.ends_at', '>', bounds.start)
      .execute();

    const bookings = await this.db
      .selectFrom('bookings')
      .select(['slot_start', 'slot_end'])
      .where('zone_id', '=', zone.zoneId)
      .where('slot_start', '>=', bounds.start)
      .where('slot_start', '<', bounds.end)
      .where('status', 'not in', [
        'cancelled_by_customer',
        'cancelled_by_company',
        'payment_failed',
        'quote_declined',
        'refunded',
      ])
      .execute();

    const holds = await this.db
      .selectFrom('slot_holds')
      .select(['slot_start', 'slot_end'])
      .where('zone_id', '=', zone.zoneId)
      .where('status', '=', 'active')
      .where('expires_at', '>', now)
      .where('slot_start', '>=', bounds.start)
      .where('slot_start', '<', bounds.end)
      .execute();

    const cap = await this.settings.getNumber(SETTING_KEYS.dailyCapGlobal, 15);
    const dayBookings = await this.db
      .selectFrom('bookings')
      .select(({ fn }) => fn.countAll<string>().as('count'))
      .where('slot_start', '>=', bounds.start)
      .where('slot_start', '<', bounds.end)
      .where('status', 'not in', [
        'draft',
        'awaiting_payment',
        'quote_requested',
        'cancelled_by_customer',
        'cancelled_by_company',
        'payment_failed',
        'quote_declined',
        'refunded',
      ])
      .executeTakeFirst();
    if (Number(dayBookings?.count ?? 0) >= cap)
      return { date: input.date, slots: [], reason: 'daily_cap_reached' };

    const slots = candidates
      .filter((start) => {
        const end = new Date(start.getTime() + duration * 60_000);
        const covered = shifts.some(
          (shift) =>
            shift.starts_at.getTime() <= start.getTime() &&
            shift.ends_at.getTime() >= end.getTime(),
        );
        if (!covered) return false;
        if (bookings.some((booking) => overlaps(start, end, booking.slot_start, booking.slot_end)))
          return false;
        if (holds.some((hold) => overlaps(start, end, hold.slot_start, hold.slot_end)))
          return false;
        return true;
      })
      .map((start) => ({
        start: start.toISOString(),
        end: new Date(start.getTime() + duration * 60_000).toISOString(),
      }));

    return {
      date: input.date,
      zone: { id: zone.zoneId, nameAr: zone.zoneNameAr },
      timeZone: 'Asia/Riyadh',
      slots,
    };
  }

  async createHold(
    userId: string,
    input: { addressId: string; slotStart: string; durationMinutes: number },
  ) {
    if (await this.settings.killSwitch('bookings')) {
      throw new AppError(503, 'KILL_SWITCH_ACTIVE', 'Bookings are paused right now');
    }
    const zone = await this.pricing.resolveAddressZone(userId, input.addressId);
    const start = new Date(input.slotStart);
    if (Number.isNaN(start.getTime())) throw badRequest('VALIDATION_ERROR', 'Invalid slot start');
    if (input.durationMinutes < 30 || input.durationMinutes > 480) {
      throw badRequest('VALIDATION_ERROR', 'Invalid slot duration');
    }
    const end = new Date(start.getTime() + input.durationMinutes * 60_000);
    const now = new Date();
    const leadMinutes = await this.settings.getNumber(SETTING_KEYS.leadTimeMinutes, 120);
    if (start.getTime() < now.getTime() + leadMinutes * 60_000) {
      throw badRequest('VALIDATION_ERROR', 'The selected time is too soon; choose a later slot');
    }
    const horizonDays = await this.settings.getNumber(SETTING_KEYS.bookingHorizonDays, 30);
    if (start.getTime() > now.getTime() + horizonDays * 24 * 60 * 60 * 1000) {
      throw badRequest('VALIDATION_ERROR', 'The selected time is beyond the booking horizon');
    }
    const ttlMinutes = await this.settings.getNumber(SETTING_KEYS.slotHoldTtlMinutes, 10);

    try {
      const hold = await this.db.transaction().execute(async (trx) => {
        // ADR-007: release expired holds on the insert path so the constraint can free the slot.
        await trx
          .updateTable('slot_holds')
          .set({ status: 'expired' })
          .where('status', '=', 'active')
          .where('expires_at', '<', now)
          .execute();
        return trx
          .insertInto('slot_holds')
          .values({
            customer_id: userId,
            zone_id: zone.zoneId,
            slot_start: start,
            slot_end: end,
            expires_at: new Date(now.getTime() + ttlMinutes * 60_000),
          })
          .returning(['id', 'slot_start', 'slot_end', 'expires_at'])
          .executeTakeFirstOrThrow();
      });
      return {
        id: hold.id,
        zoneId: zone.zoneId,
        slotStart: hold.slot_start,
        slotEnd: hold.slot_end,
        expiresAt: hold.expires_at,
        timeZone: 'Asia/Riyadh',
      };
    } catch (error) {
      if ((error as { code?: string }).code === '23P01') {
        throw new AppError(
          409,
          'SLOT_UNAVAILABLE',
          'This time was just taken. Choose another slot.',
        );
      }
      throw error;
    }
  }

  async zoneForAddress(userId: string, addressId: string) {
    return this.pricing.resolveAddressZone(userId, addressId);
  }

  /** Worker-style sweeper for stalled holds (MVP-038). */
  async sweepExpiredHolds(): Promise<{ released: number }> {
    const result = await sql`
      UPDATE slot_holds SET status = 'expired'
      WHERE status = 'active' AND expires_at < now()
    `.execute(this.db);
    return { released: Number(result.numAffectedRows ?? 0) };
  }
}
