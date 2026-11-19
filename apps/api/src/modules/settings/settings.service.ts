import { Global, Injectable, Module } from '@nestjs/common';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';

export const SETTING_KEYS = {
  dailyCapGlobal: 'daily_cap_global',
  bookingHorizonDays: 'booking_horizon_days',
  leadTimeMinutes: 'lead_time_minutes',
  minAppVersion: 'min_app_version',
  workHours: 'work_hours',
  slotHoldTtlMinutes: 'slot_hold_ttl_minutes',
  cancelFreeHours: 'cancel_free_hours',
  killSwitchBookings: 'killswitch.bookings',
  killSwitchPayments: 'killswitch.payments',
  killSwitchZonesPaused: 'killswitch.zones_paused',
  refundMatrix: 'refund_matrix',
  approvedPaymentTerms: 'approved_payment_terms_enabled',
} as const;

export const FLAG_KEYS = {
  approvedPaymentTerms: 'approved_payment_terms',
  taxInvoiceEnabled: 'tax_invoice_enabled',
  quotesEnabled: 'quotes_enabled',
  staffOfflineQueue: 'staff_offline_queue',
  reconcileAlerting: 'reconciliation_alerting',
} as const;

@Injectable()
export class SettingsService {
  constructor(@InjectDb() private readonly db: Db) {}

  async get<T>(key: string, fallback: T): Promise<T> {
    const row = await this.db
      .selectFrom('system_settings')
      .select('value')
      .where('key', '=', key)
      .executeTakeFirst();
    return row ? (row.value as T) : fallback;
  }

  async getNumber(key: string, fallback: number): Promise<number> {
    const value = await this.get<unknown>(key, fallback);
    return typeof value === 'number' ? value : Number(value) || fallback;
  }

  async killSwitch(scope: 'bookings' | 'payments' | 'zones_paused'): Promise<boolean> {
    const key =
      scope === 'bookings'
        ? SETTING_KEYS.killSwitchBookings
        : scope === 'payments'
          ? SETTING_KEYS.killSwitchPayments
          : SETTING_KEYS.killSwitchZonesPaused;
    const value = await this.get<unknown>(key, false);
    return value === true || value === 'true';
  }

  async flag(key: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('feature_flags')
      .select('enabled')
      .where('key', '=', key)
      .executeTakeFirst();
    return row?.enabled ?? false;
  }

  async allFlags(): Promise<Record<string, boolean>> {
    const rows = await this.db.selectFrom('feature_flags').select(['key', 'enabled']).execute();
    return Object.fromEntries(rows.map((row) => [row.key, row.enabled]));
  }

  async listSettings(): Promise<
    Array<{
      key: string;
      value: unknown;
      descriptionAr: string | null;
      version: number;
      updatedAt: Date;
    }>
  > {
    const rows = await this.db
      .selectFrom('system_settings')
      .select(['key', 'value', 'description_ar', 'version', 'updated_at'])
      .orderBy('key')
      .execute();
    return rows.map((row) => ({
      key: row.key,
      value: row.value,
      descriptionAr: row.description_ar,
      version: row.version,
      updatedAt: row.updated_at,
    }));
  }
}

@Global()
@Module({ providers: [SettingsService], exports: [SettingsService] })
export class SettingsModule {}
