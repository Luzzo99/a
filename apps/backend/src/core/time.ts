import { AppError } from '@jarvis/shared';

export { addDays, addMonths, daysBetween, weekdayOf } from '@jarvis/shared';

const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;
const WITH_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/;

/** Making a formatter takes much longer than using it, and an agenda uses them by the thousand. */
function remembered(make: (timezone: string) => Intl.DateTimeFormat) {
  const made = new Map<string, Intl.DateTimeFormat>();
  return (timezone: string): Intl.DateTimeFormat => {
    let formatter = made.get(timezone);
    if (!formatter) made.set(timezone, (formatter = make(timezone)));
    return formatter;
  };
}

const partsIn = remembered(
  (timeZone) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }),
);
const dayIn = remembered(
  (timeZone) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }),
);
const timeIn = remembered(
  (timeZone) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
);

/** Minutes to add to UTC to get the local time of a zone at a given instant. */
function offsetMinutes(instant: number, timezone: string): number {
  const parts = partsIn(timezone).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const local = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((local - Math.floor(instant / 1000) * 1000) / 60_000);
}

/** Databases and calendars refuse some of the other years. */
function isOurTime(date: Date): boolean {
  const year = date.getUTCFullYear();
  return year >= 1900 && year < 3000;
}

/**
 * Reads a date written by the model. Without an offset it is the wall clock of the user, which is
 * how people speak ("domani alle 9") and spares the model the daylight-saving arithmetic.
 */
export function parseUserTime(value: string, timezone: string): Date {
  const text = value.trim();
  if (WITH_OFFSET.test(text)) {
    const date = new Date(text);
    if (isOurTime(date)) return date;
  }
  const match = LOCAL_TIME.exec(text);
  if (match) {
    const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
    const wall = Date.UTC(+year!, +month! - 1, +day!, +hour, +minute, +second);
    const written = new Date(wall);
    // Values out of range would silently become another date.
    if (
      isOurTime(written) &&
      written.getUTCFullYear() === +year! &&
      written.getUTCMonth() === +month! - 1 &&
      written.getUTCDate() === +day! &&
      written.getUTCHours() === +hour &&
      written.getUTCMinutes() === +minute
    ) {
      // The offset depends on the instant we are looking for: the second pass settles it.
      const guess = wall - offsetMinutes(wall, timezone) * 60_000;
      return new Date(wall - offsetMinutes(guess, timezone) * 60_000);
    }
  }
  throw new AppError(
    'validation_error',
    `Data non valida: "${truncated(text)}". Usa il formato AAAA-MM-GGThh:mm, nell'ora locale dell'utente.`,
  );
}

function truncated(text: string): string {
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

/** Calendar day of an instant in a time zone, `YYYY-MM-DD`. */
export const dayOf = (instant: Date, timezone: string): string => dayIn(timezone).format(instant);

/** `09:30`, on the clocks of a time zone. */
export const timeOf = (instant: Date, timezone: string): string => timeIn(timezone).format(instant);

/** `2026-03-29 09:30`: how times are shown to the model and in confirmations. */
export function formatLocal(instant: Date, timezone: string): string {
  return `${dayOf(instant, timezone)} ${timeOf(instant, timezone)}`;
}

/** The moment at which a day begins on the clocks of a time zone. */
export const startOf = (day: string, timezone: string): Date => parseUserTime(day, timezone);
