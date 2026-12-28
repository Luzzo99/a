import { addDays } from '@jarvis/shared';
import type { Appointment } from '@jarvis/types';
import { instantOf, wallClock } from './schedule';

/**
 * When an appointment takes place, as the clocks show it: `2026-05-31T09:30`. In a whole day only the
 * dates count, and the last one is part of it.
 */
export interface Hours {
  allDay: boolean;
  start: string;
  end: string;
}

const MINUTE = 60_000;
const minutesOf = (clock: string): number => Date.parse(`${clock}:00Z`) / MINUTE;
const later = (clock: string, minutes: number): string =>
  new Date((minutesOf(clock) + minutes) * MINUTE).toISOString().slice(0, 16);

export function hoursOf(
  { startsAt, endsAt, allDay, timezone: own }: Appointment,
  timezone: string,
): Hours {
  if (!allDay) {
    return { allDay, start: wallClock(startsAt, timezone), end: wallClock(endsAt, timezone) };
  }
  const dayAt = (moment: number) => wallClock(moment, own).slice(0, 10);
  return {
    allDay,
    // The times are for who turns it into an appointment with its hours.
    start: `${dayAt(Date.parse(startsAt))}T09:00`,
    end: `${dayAt(Date.parse(endsAt) - MINUTE)}T10:00`,
  };
}

/** An hour from the next one, or at nine on a day that is not today. */
export function newHours(day: string | undefined, timezone: string, now = Date.now()): Hours {
  const next = `${wallClock(now + 60 * MINUTE, timezone).slice(0, 13)}:00`;
  const start = !day || day === wallClock(now, timezone).slice(0, 10) ? next : `${day}T09:00`;
  return { allDay: false, start, end: later(start, 60) };
}

/** What begins later ends later too. */
export const moveStart = (hours: Hours, start: string): Hours => ({
  ...hours,
  start,
  end: later(start, minutesOf(hours.end) - minutesOf(hours.start)),
});

export const isBackwards = ({ allDay, start, end }: Hours): boolean =>
  allDay ? end.slice(0, 10) < start.slice(0, 10) : end <= start;

export function instantsOf({ allDay, start, end }: Hours, timezone: string) {
  const [day = '', time = ''] = start.split('T');
  const [lastDay = '', lastTime = ''] = end.split('T');
  const [from, to] = allDay
    ? [instantOf(day, '00:00', timezone), instantOf(addDays(lastDay, 1), '00:00', timezone)]
    : [instantOf(day, time, timezone), instantOf(lastDay, lastTime, timezone)];
  return { allDay, startsAt: from.toISOString(), endsAt: to.toISOString() };
}
