import { describe, expect, it } from 'vitest';
import { sarToHalalas } from '@buraidah/money';
import {
  bookingStatusLabel,
  formatDateRiyadh,
  formatSar,
  formatTimeRiyadh,
  riyadhDayWindowUtc,
  todayRiyadh,
  t,
} from './index';

describe('Asia/Riyadh display (MVP-043)', () => {
  it('displays a UTC timestamp in Riyadh local time', () => {
    expect(formatDateRiyadh('2026-11-18T21:30:00.000Z', 'en')).toBe('2026-11-19');
    expect(formatTimeRiyadh('2026-11-18T21:30:00.000Z', 'en')).toBe('12:30 am');
    expect(formatTimeRiyadh('2026-11-18T09:05:00.000Z', 'ar')).toContain('م');
    expect(formatTimeRiyadh('2026-11-18T09:05:00.000Z', 'ar')).toContain('12:05');
  });

  it('handles the Riyadh midnight boundary', () => {
    expect(formatDateRiyadh('2026-11-18T20:59:59.000Z', 'en')).toBe('2026-11-18');
    expect(formatDateRiyadh('2026-11-18T21:00:00.000Z', 'en')).toBe('2026-11-19');
    expect(riyadhDayWindowUtc('2026-11-19')).toEqual({
      start: '2026-11-18T21:00:00.000Z',
      end: '2026-11-19T21:00:00.000Z',
    });
  });

  it('reports today in Riyadh, not the host time zone', () => {
    expect(todayRiyadh(new Date('2026-11-18T22:00:00.000Z'))).toBe('2026-11-19');
  });
});

describe('Arabic-first messages', () => {
  it('defaults to Arabic and provides English', () => {
    expect(t('bookNow')).toBe('احجز الآن');
    expect(t('bookNow', 'en')).toBe('Book now');
  });

  it('formats SAR in both languages', () => {
    expect(formatSar(sarToHalalas('1234.50'), 'ar')).toBe('1,234.50 ر.س');
    expect(formatSar(sarToHalalas('1234.50'), 'en')).toBe('1,234.50 SAR');
  });

  it('labels every booking state in both languages', () => {
    expect(bookingStatusLabel('awaiting_payment', 'ar')).toBe('بانتظار الدفع');
    expect(bookingStatusLabel('completed', 'en')).toBe('Completed');
    expect(bookingStatusLabel('unknown_state')).toBe('unknown_state');
  });
});
