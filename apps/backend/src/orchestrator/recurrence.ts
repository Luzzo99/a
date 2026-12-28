import type { Repeat } from '@jarvis/types';
import {
  addDays,
  addMonths,
  dayOf,
  daysBetween,
  parseUserTime,
  timeOf,
  weekdayOf,
} from '../core/time';

/** When an appointment takes place. */
export interface Timing {
  startsAt: Date;
  endsAt: Date;
  /** From midnight to midnight. */
  allDay: boolean;
  timezone: string;
  repeat: Repeat | null;
  repeatUntil: string | null;
  skipped: readonly string[];
}

/** One of the times of an appointment. */
export interface Occurrence {
  /** On which it begins, in the time zone of the appointment. */
  day: string;
  startsAt: Date;
  endsAt: Date;
}

const MONTHS: Partial<Record<Repeat, number>> = { monthly: 1, yearly: 12 };
const DAYS: Partial<Record<Repeat, number>> = { daily: 1, weekdays: 1, weekly: 7 };
/** The last day that `parseUserTime` accepts, with a year to spare. */
const LAST_DAY = '2998-12-31';
const isWeekend = (day: string): boolean => [0, 6].includes(weekdayOf(day));

/** The days on which it begins, from one of them on. They never end, unless there is a last one. */
function* daysFrom(timing: Timing, from: string): Generator<string, void> {
  const { repeat, repeatUntil, skipped } = timing;
  const first = dayOf(timing.startsAt, timing.timezone);
  if (!repeat) {
    if (first >= from) yield first;
    return;
  }
  const last = repeatUntil && repeatUntil < LAST_DAY ? repeatUntil : LAST_DAY;
  if (from > last) return;
  const months = MONTHS[repeat];
  const step = months ? months * 31 : (DAYS[repeat] ?? 1);
  // The count of the months is short by a few days a year: the first ones are passed over below.
  for (let index = Math.max(0, Math.floor(daysBetween(first, from) / step)); ; index += 1) {
    const day = months ? addMonths(first, index * months) : addDays(first, index * step);
    if (day > last) return;
    if (day < from || skipped.includes(day)) continue;
    if (repeat === 'weekdays' && isWeekend(day)) continue;
    yield day;
  }
}

/** At nine it stays at nine, whether or not the clocks have changed since the first time. */
function occurrenceOn(timing: Timing, day: string): Occurrence {
  const { startsAt, endsAt, timezone } = timing;
  const first = dayOf(startsAt, timezone);
  if (day === first) return { day, startsAt, endsAt };
  const length = daysBetween(first, dayOf(endsAt, timezone));
  return {
    day,
    startsAt: parseUserTime(`${day}T${timeOf(startsAt, timezone)}`, timezone),
    endsAt: parseUserTime(`${addDays(day, length)}T${timeOf(endsAt, timezone)}`, timezone),
  };
}

/** The time that begins on a day, if there is one. */
export function occurrenceAt(timing: Timing, day: string): Occurrence | null {
  const found = daysFrom(timing, day).next().value;
  return found === day ? occurrenceOn(timing, day) : null;
}

/** True when it never takes place: all of its times were taken away. */
export const isOver = (timing: Timing): boolean =>
  daysFrom(timing, dayOf(timing.startsAt, timing.timezone)).next().done === true;

/** What takes place, even in part, between two moments. */
export function occurrencesBetween(timing: Timing, from: Date, to: Date): Occurrence[] {
  const { startsAt, endsAt, timezone } = timing;
  const length = daysBetween(dayOf(startsAt, timezone), dayOf(endsAt, timezone));
  const found: Occurrence[] = [];
  for (const day of daysFrom(timing, addDays(dayOf(from, timezone), -length))) {
    const occurrence = occurrenceOn(timing, day);
    if (occurrence.startsAt >= to) break;
    if (occurrence.endsAt > from) found.push(occurrence);
  }
  return found;
}

export interface Notice {
  at: Date;
  occurrence: Occurrence;
}

/** When the user has to be told, after a moment. They never end, as the times of the appointment. */
export function* noticesAfter(
  timing: Timing & { noticeMinutes: number | null },
  after: Date,
): Generator<Notice, void> {
  const { noticeMinutes, allDay, timezone } = timing;
  if (noticeMinutes === null) return;
  // Those of a whole day can come after its midnight.
  for (const day of daysFrom(timing, addDays(dayOf(after, timezone), -1))) {
    const occurrence = occurrenceOn(timing, day);
    // "At eight on that day" is an hour of the clock too.
    const at = allDay
      ? parseUserTime(minutesBefore(day, noticeMinutes), timezone)
      : new Date(occurrence.startsAt.getTime() - noticeMinutes * 60_000);
    if (at > after) yield { at, occurrence };
  }
}

const minutesBefore = (day: string, minutes: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) - minutes * 60_000).toISOString().slice(0, 16);
