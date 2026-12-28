import type { AutomationTrigger } from '@jarvis/types';
import { i18n, t } from '@/i18n';
import { formatMoment } from '@/i18n/format';

/** A schedule as the user composes it. Days of the week go from 0, Sunday, to 6. */
export interface Schedule {
  repeat: 'once' | 'daily' | 'weekly' | 'monthly' | 'custom' | 'webhook';
  day: string;
  time: string;
  weekdays: number[];
  monthDay: number;
  /** A rule that the other forms cannot express, such as one written by JARVIS. */
  expression: string;
}

const DAY = 1_440;
const pad = (value: number) => String(value).padStart(2, '0');

/** The instant at which the clocks of a time zone show this day and this time. */
export function instantOf(day: string, time: string, timeZone: string): Date {
  const shown = Date.parse(`${day}T${time}:00Z`);
  const offsetAt = (instant: number) => Date.parse(`${wallClock(instant, timeZone)}:00Z`) - instant;
  // The second step corrects the days on which the clocks change.
  return new Date(shown - offsetAt(shown - offsetAt(shown)));
}

/** What the clocks of a time zone show, for example `2026-05-31T09:30`. */
export function wallClock(instant: number | string | Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(Math.floor(new Date(instant).getTime() / 60_000) * 60_000));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '00';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

/** Proposes the next full hour. */
export function defaultSchedule(timeZone: string, now = Date.now()): Schedule {
  const [day = '', time = ''] = wallClock(now + 3_600_000, timeZone).split('T');
  return {
    repeat: 'once',
    day,
    time: `${time.slice(0, 2)}:00`,
    weekdays: [1],
    monthDay: 1,
    expression: '',
  };
}

export function toTrigger(schedule: Schedule, timeZone: string): AutomationTrigger {
  const [hour, minute] = schedule.time.split(':').map(Number);
  const cron = (rest: string): AutomationTrigger => ({
    type: 'cron',
    expression: `${minute} ${hour} ${rest}`,
    timezone: timeZone,
  });
  switch (schedule.repeat) {
    case 'once':
      return { type: 'once', at: instantOf(schedule.day, schedule.time, timeZone).toISOString() };
    case 'daily':
      return cron('* * *');
    case 'weekly':
      return cron(`* * ${[...schedule.weekdays].sort().join(',')}`);
    case 'monthly':
      return cron(`${schedule.monthDay} * *`);
    case 'custom':
      return { type: 'cron', expression: schedule.expression.trim(), timezone: timeZone };
    case 'webhook':
      return { type: 'webhook' };
  }
}

function weekdaysOf(field: string): number[] | null {
  const days = new Set<number>();
  for (const part of field.split(',')) {
    const [, from, to] = /^([0-7])(?:-([0-7]))?$/.exec(part) ?? [];
    if (from === undefined) return null;
    for (let day = Number(from); day <= Number(to ?? from); day += 1) days.add(day % 7);
  }
  return [...days].sort();
}

/** The opposite of `toTrigger`. */
export function toSchedule(trigger: AutomationTrigger, timeZone: string): Schedule {
  const base = defaultSchedule(timeZone);
  if (trigger.type === 'webhook') return { ...base, repeat: 'webhook' };
  if (trigger.type === 'once') {
    const [day = '', time = ''] = wallClock(trigger.at, timeZone).split('T');
    return { ...base, repeat: 'once', day, time };
  }
  const { expression } = trigger;
  const custom: Schedule = { ...base, repeat: 'custom', expression };
  const [minute = '', hour = '', monthDay = '', month = '', weekday = ''] = expression.split(/\s+/);
  if (!/^\d{1,2}$/.test(minute) || !/^\d{1,2}$/.test(hour) || month !== '*') return custom;
  const known = { ...custom, time: `${pad(Number(hour))}:${pad(Number(minute))}` };
  if (monthDay === '*' && weekday === '*') return { ...known, repeat: 'daily' };
  if (monthDay === '*') {
    const weekdays = weekdaysOf(weekday);
    return weekdays ? { ...known, repeat: 'weekly', weekdays } : custom;
  }
  if (weekday === '*' && /^\d{1,2}$/.test(monthDay)) {
    return { ...known, repeat: 'monthly', monthDay: Number(monthDay) };
  }
  return custom;
}

/** Name of a day of the week in the language of the app. */
export const weekdayName = (day: number, style: 'short' | 'long' | 'narrow') =>
  new Intl.DateTimeFormat(i18n.language, { weekday: style, timeZone: 'UTC' }).format(
    // 4 January 2026 was a Sunday.
    new Date(Date.UTC(2026, 0, 4 + day)),
  );

/**
 * "30 minuti prima", "Il giorno prima alle 20:00". The minutes come before the start or, for a whole
 * day, before the midnight at which it begins; below zero they come after it.
 */
export function describeNotice(minutes: number | null, allDay: boolean): string {
  if (minutes === null) return t('notices.none');
  if (allDay) {
    const days = Math.max(0, Math.ceil(minutes / DAY));
    const left = days * DAY - minutes;
    const time = `${pad(Math.floor(left / 60))}:${pad(left % 60)}`;
    return days === 0
      ? t('notices.sameDay', { time })
      : t('notices.dayBefore', { count: days, time });
  }
  if (minutes === 0) return t('notices.atStart');
  if (minutes % DAY === 0) return t('notices.days', { count: minutes / DAY });
  if (minutes % 60 === 0) return t('notices.hours', { count: minutes / 60 });
  return t('notices.minutes', { count: minutes });
}

/** "Ogni giorno alle 08:00", for the lists. */
export function describeTrigger(trigger: AutomationTrigger): string {
  if (trigger.type === 'webhook') return t('automations.onWebhook');
  if (trigger.type === 'once') return formatMoment(trigger.at);
  const schedule = toSchedule(trigger, trigger.timezone);
  const { time, weekdays, monthDay } = schedule;
  switch (schedule.repeat) {
    case 'daily':
      return t('automations.everyDay', { time });
    case 'weekly': {
      const ordered = [...weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      const style = ordered.length === 1 ? 'long' : 'short';
      return t('automations.everyWeek', {
        days: ordered.map((day) => weekdayName(day, style)).join(', '),
        time,
      });
    }
    case 'monthly':
      return t('automations.everyMonth', { day: monthDay, time });
    default:
      return t('automations.customRule', { rule: trigger.expression });
  }
}
