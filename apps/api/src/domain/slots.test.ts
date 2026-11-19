import { describe, expect, it } from 'vitest';
import { daySlotStarts, isPastLeadTime, overlaps, riyadhDayBounds } from './slots';

describe('slot grid (MVP-035)', () => {
  it('builds Riyadh-local starts and fits the job before closing', () => {
    const starts = daySlotStarts({
      day: '2026-11-19',
      open: '09:00',
      close: '12:00',
      stepMinutes: 60,
      durationMinutes: 120,
    });
    expect(starts.map((date) => date.toISOString())).toEqual([
      '2026-11-19T06:00:00.000Z',
      '2026-11-19T07:00:00.000Z',
    ]);
  });

  it('returns no slots when the job cannot fit', () => {
    expect(
      daySlotStarts({
        day: '2026-11-19',
        open: '19:00',
        close: '20:00',
        stepMinutes: 30,
        durationMinutes: 90,
      }),
    ).toEqual([]);
  });

  it('computes the Riyadh day bounds in UTC', () => {
    const bounds = riyadhDayBounds('2026-11-19');
    expect(bounds.start.toISOString()).toBe('2026-11-18T21:00:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-11-19T21:00:00.000Z');
  });

  it('applies lead time and overlap rules', () => {
    const now = new Date('2026-11-19T06:00:00.000Z');
    expect(isPastLeadTime(new Date('2026-11-19T07:00:00.000Z'), now, 120)).toBe(true);
    expect(isPastLeadTime(new Date('2026-11-19T09:00:00.000Z'), now, 120)).toBe(false);
    expect(
      overlaps(
        new Date('2026-11-19T08:00:00Z'),
        new Date('2026-11-19T10:00:00Z'),
        new Date('2026-11-19T09:00:00Z'),
        new Date('2026-11-19T11:00:00Z'),
      ),
    ).toBe(true);
    expect(
      overlaps(
        new Date('2026-11-19T08:00:00Z'),
        new Date('2026-11-19T09:00:00Z'),
        new Date('2026-11-19T09:00:00Z'),
        new Date('2026-11-19T10:00:00Z'),
      ),
    ).toBe(false);
  });
});
