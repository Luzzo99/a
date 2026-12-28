import { useSession } from '@/services/session';
import { i18n, t } from './index';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const timeZone = () => useSession.getState().user?.timezone;
const format = (date: string | Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(i18n.language, { timeZone: timeZone(), ...options }).format(
    typeof date === 'string' ? new Date(date) : date,
  );
/** Calendar day in the time zone of the user, for example `2026-05-31`. */
export const dayOf = (date: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

export const formatTime = (date: string | Date) =>
  format(date, { hour: '2-digit', minute: '2-digit' });

export const formatDate = (date: string | Date) =>
  format(date, { day: 'numeric', month: 'long', year: 'numeric' });

/** A date without a time belongs to no time zone. */
export const formatDay = (day: string) =>
  format(`${day}T12:00:00Z`, { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** "lunedì 28 dicembre" */
export const formatLongDay = (day: string) =>
  format(`${day}T12:00:00Z`, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** "Oggi 15:30", "Domani 09:00", "ven 12 giu, 18:00": for moments the user has to act on. */
export function formatMoment(date: string | Date, now = new Date()): string {
  const moment = typeof date === 'string' ? new Date(date) : date;
  const day = dayOf(moment);
  const near = [
    ['dates.today', 0],
    ['dates.tomorrow', 24],
    ['dates.yesterday', -24],
  ] as const;
  for (const [key, hours] of near) {
    if (day === dayOf(new Date(now.getTime() + hours * HOUR))) {
      return t(key, { time: formatTime(moment) });
    }
  }
  const sameYear = day.slice(0, 4) === dayOf(now).slice(0, 4);
  return format(moment, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** "adesso", "12 min fa", "15:30", "ieri", "3 giu": for lists of things that happened. */
export function formatAgo(date: string, now = new Date()): string {
  const moment = new Date(date);
  const elapsed = now.getTime() - moment.getTime();
  if (elapsed < MINUTE) return t('dates.now');
  if (elapsed < HOUR) return t('dates.minutesAgo', { count: Math.floor(elapsed / MINUTE) });
  if (dayOf(moment) === dayOf(now)) return formatTime(moment);
  if (dayOf(moment) === dayOf(new Date(now.getTime() - 24 * HOUR))) return t('dates.dayBefore');
  return format(moment, {
    day: 'numeric',
    month: 'short',
    ...(dayOf(moment).slice(0, 4) === dayOf(now).slice(0, 4) ? {} : { year: 'numeric' }),
  });
}

export const isPast = (date: string): boolean => Date.parse(date) < Date.now();

export const formatMoney = (cents: number, currency: string) =>
  new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency,
    // Italian leaves the dot out of numbers such as 1850, which is unusual for money.
    useGrouping: 'always',
  }).format(cents / 100);

export const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const formatNumber = (value: number) => new Intl.NumberFormat(i18n.language).format(value);

/** The value of a chart with its unit of measure, for example `1.250,50 €` or `12%`. */
export function formatQuantity(value: number | null, unit: string): string {
  if (value === null) return '—';
  const isMoney = /^[€$£]$|^[A-Z]{3}$/.test(unit);
  const digits = Number.isInteger(value) ? 0 : 2;
  const text = new Intl.NumberFormat(i18n.language, {
    useGrouping: 'always',
    minimumFractionDigits: isMoney ? digits : 0,
    maximumFractionDigits: Math.abs(value) < 0.1 && !isMoney ? 4 : digits,
  }).format(value);
  if (!unit) return text;
  // The value and its unit are never on two lines.
  return unit === '%' ? `${text}%` : `${text}\u00a0${unit}`;
}

/** A round number in as few letters as possible, for the scale of a chart. */
export function formatShort(value: number): string {
  const size = Math.abs(value);
  const [divisor, key] =
    size >= 1e9
      ? [1e9, 'chart.billions' as const]
      : size >= 1e6
        ? [1e6, 'chart.millions' as const]
        : size >= 1e4
          ? [1e3, 'chart.thousands' as const]
          : [1, null];
  const text = new Intl.NumberFormat(i18n.language, {
    useGrouping: 'always',
    maximumFractionDigits: size < 0.1 ? 4 : 2,
  }).format(value / divisor);
  return key ? t(key, { value: text }) : text;
}

export function formatSize(bytes: number): string {
  const [value, unit] = bytes < 1_000_000 ? [bytes / 1_000, 'kB'] : [bytes / 1_000_000, 'MB'];
  return `${new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(value)} ${unit}`;
}
