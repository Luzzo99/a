import { collapseWhitespace } from '@jarvis/shared';
import { z } from 'zod';
import { addDays } from '../core/time';
import type { GoogleClient } from './integrations/google';

const WhenSchema = z.object({ date: z.string().optional(), dateTime: z.string().optional() });
export const EventSchema = z.object({
  id: z.string(),
  summary: z.string().default('(senza titolo)'),
  description: z.string().optional(),
  location: z.string().optional(),
  start: WhenSchema.default({}),
  end: WhenSchema.default({}),
  htmlLink: z.string().optional(),
  recurringEventId: z.string().optional(),
  attendees: z.array(z.object({ email: z.string().default('') })).optional(),
});

export const eventsUrl = (google: GoogleClient) =>
  `${google.urls.calendar}/calendars/primary/events`;

export interface CalendarEvent {
  id: string;
  title: string;
  notes: string;
  location: string;
  guests: number | undefined;
  link: string | null;
  repeats: boolean;
  /** Whole days, the last one included, or two moments. */
  when:
    { allDay: true; first: string; last: string } | { allDay: false; startsAt: Date; endsAt: Date };
}

/** What the main calendar of the user holds between two moments, each time of what repeats. */
export async function listEvents(
  google: GoogleClient,
  options: { from: Date; to: Date; query?: string; most: number; signal: AbortSignal },
): Promise<CalendarEvent[]> {
  const { from, to, query, most, signal } = options;
  const { items } = await google.json(
    eventsUrl(google),
    z.object({ items: z.array(EventSchema).default([]) }),
    {
      query: {
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        q: query,
        singleEvents: true,
        orderBy: 'startTime',
        maxResults: most,
      },
      signal,
    },
  );
  return items.flatMap((event) => {
    const when = whenOf(event);
    if (!when) return [];
    return {
      id: event.id,
      title: event.summary,
      notes: collapseWhitespace(event.description ?? ''),
      location: event.location ?? '',
      guests: event.attendees?.length,
      link: event.htmlLink?.startsWith('https://') ? event.htmlLink : null,
      repeats: event.recurringEventId !== undefined,
      when,
    };
  });
}

function whenOf({ start, end }: z.infer<typeof EventSchema>): CalendarEvent['when'] | null {
  if (start.date) {
    // Google does not count the last day.
    const last = end.date && end.date > start.date ? addDays(end.date, -1) : start.date;
    return { allDay: true, first: start.date, last };
  }
  const startsAt = new Date(start.dateTime ?? '');
  const endsAt = new Date(end.dateTime ?? start.dateTime ?? '');
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return null;
  return { allDay: false, startsAt, endsAt };
}
