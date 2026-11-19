/** Pure slot-grid helpers (Asia/Riyadh is UTC+3 all year). */

export interface SlotGridInput {
  day: string;
  open: string;
  close: string;
  stepMinutes: number;
  durationMinutes: number;
}

function atRiyadh(day: string, time: string): Date {
  const date = new Date(`${day}T${time}:00+03:00`);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid Riyadh day/time: ${day} ${time}`);
  return date;
}

export function riyadhDayBounds(day: string): { start: Date; end: Date } {
  return {
    start: atRiyadh(day, '00:00'),
    end: new Date(atRiyadh(day, '00:00').getTime() + 24 * 60 * 60 * 1000),
  };
}

/** Generate candidate start times that fit the work window and job duration. */
export function daySlotStarts(input: SlotGridInput): Date[] {
  const open = atRiyadh(input.day, input.open);
  const close = atRiyadh(input.day, input.close);
  const starts: Date[] = [];
  for (
    let cursor = open.getTime();
    cursor + input.durationMinutes * 60_000 <= close.getTime();
    cursor += input.stepMinutes * 60_000
  ) {
    starts.push(new Date(cursor));
  }
  return starts;
}

export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function isPastLeadTime(start: Date, now: Date, leadMinutes: number): boolean {
  return start.getTime() - now.getTime() < leadMinutes * 60_000;
}
