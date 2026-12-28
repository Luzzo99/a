import { addDays } from '@jarvis/shared';
import { API, type AgendaItem } from '@jarvis/types';
import { useQuery } from '@tanstack/react-query';
import { Platform } from 'react-native';
import { dayOf } from '@/i18n/format';
import { canReadPhoneCalendar, readPhoneCalendar, type PhoneEvent } from './phone-calendar';
import { useApi } from './query';
import { instantOf } from './schedule';
import { useSession } from './session';

/** Something in the agenda, wherever it is kept. */
export type DayItem = Omit<AgendaItem, 'kind'> & { kind: AgendaItem['kind'] | 'phone' };
export interface Day {
  date: string;
  items: DayItem[];
}

/** Some days of the agenda. What only the calendar of this phone knows is added here, and stays here. */
export function useDays(from: string, count: number) {
  const agenda = useApi(API.getAgenda, { query: { from, days: count } });
  const events = usePhoneEvents(from, count);
  const { data } = agenda;
  return { ...agenda, data: data && { ...data, days: withPhone(data.days, events) } };
}

function usePhoneEvents(from: string, count: number): PhoneEvent[] {
  const timezone = useSession((state) => state.user?.timezone) ?? 'Europe/Rome';
  const services = useApi(API.listIntegrations, undefined, { enabled: Platform.OS !== 'web' });
  const allowed =
    services.data?.items.some(
      ({ provider, permissions }) =>
        provider === 'device' &&
        permissions.some(({ scope, granted }) => scope === 'device.calendar:read' && granted),
    ) ?? false;
  const { data } = useQuery({
    queryKey: ['phone-calendar', from, count, timezone],
    queryFn: async () =>
      // The user can have given it on another phone, or taken it back in the settings of this one.
      (await canReadPhoneCalendar())
        ? readPhoneCalendar(
            instantOf(from, '00:00', timezone),
            instantOf(addDays(from, count), '00:00', timezone),
          )
        : [],
    enabled: allowed,
  });
  return (allowed && data) || [];
}

export function withPhone(days: Day[], events: PhoneEvent[]): Day[] {
  if (events.length === 0) return days;
  // A linked calendar is often on the phone too.
  const known = new Set(days.flatMap(({ items }) => items.map(signOf)));
  const found = events.map(placeEvent).filter(({ item }) => !known.has(signOf(item)));
  return days.map(({ date, items }) => ({
    date,
    items: [
      ...items,
      ...found.filter(({ item, last }) => item.day <= date && date <= last).map(({ item }) => item),
    ].sort(inOrder),
  }));
}

const signOf = ({ title, allDay, day, startsAt }: DayItem) =>
  `${title}|${allDay ? day : Date.parse(startsAt)}`;

function placeEvent({ title, start, end, allDay, location, calendar }: PhoneEvent) {
  // Android keeps whole days from midnight to midnight in Greenwich, wherever the phone is.
  const dayAt = (moment: number) =>
    allDay && Platform.OS === 'android'
      ? new Date(moment).toISOString().slice(0, 10)
      : dayOf(new Date(moment));
  const day = dayAt(Date.parse(start));
  const last = dayAt(Math.max(Date.parse(start), Date.parse(end) - 1));
  const item: DayItem = {
    kind: 'phone',
    id: `${calendar}|${start}|${title}`,
    day,
    title,
    notes: '',
    location,
    startsAt: start,
    endsAt: end,
    allDay,
    repeats: false,
    often: false,
    priority: null,
    link: null,
    overlaps: false,
  };
  return { item, last };
}

/** Whole days first, then as the hours go. */
const inOrder = (a: DayItem, b: DayItem): number =>
  Number(b.allDay) - Number(a.allDay) ||
  Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
  a.title.localeCompare(b.title);

/** A thing to do stays there until it is done. */
export const isOver = ({ kind, startsAt, endsAt }: DayItem, now: Date): boolean =>
  kind !== 'todo' && Date.parse(endsAt ?? startsAt) <= now.getTime();
