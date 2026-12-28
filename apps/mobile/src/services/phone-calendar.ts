import type { DeviceCommandResult } from '@jarvis/types';
import * as Calendar from 'expo-calendar';

export type PhoneEvent = DeviceCommandResult<'calendar.list_events'>['events'][number];

const MOST = 200;

export const canReadPhoneCalendar = async (): Promise<boolean> =>
  (await Calendar.getCalendarPermissions()).granted;

/** What the calendars of this phone hold between two moments, whichever account they belong to. */
export async function readPhoneCalendar(from: Date, to: Date): Promise<PhoneEvent[]> {
  const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
  if (calendars.length === 0) return [];
  const titles = new Map(calendars.map((calendar) => [calendar.id, calendar.title]));
  const events = await Calendar.listEvents(calendars, from, to);
  return events
    .map((event) => ({
      title: event.title ?? '',
      start: new Date(event.startDate).toISOString(),
      end: new Date(event.endDate).toISOString(),
      allDay: event.allDay ?? false,
      location: event.location ?? '',
      calendar: titles.get(event.calendarId ?? '') ?? '',
    }))
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, MOST);
}
