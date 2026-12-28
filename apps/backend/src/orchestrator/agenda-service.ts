import { addressFor, type Clock, type Logger } from '@jarvis/shared';
import type { Agenda, AgendaItem, Briefing, Todo, UpcomingReminder } from '@jarvis/types';
import { addDays, dayOf, startOf } from '../core/time';
import type { Database } from '../database/client';
import { getSettings, type UserRow } from '../database/users';
import type { WorkRepository } from '../database/work';
import type { PermissionService } from '../security/permission-service';
import { listEvents, type CalendarEvent } from '../tools/google-calendar';
import type { IntegrationService } from '../tools/integrations/integration-service';
import type { AppointmentService } from './appointment-service';
import type { AutomationService } from './automation-service';
import { composeBriefing } from './briefing';

/** Who opens the agenda does not wait longer than this for the calendar of another service. */
const EXTERNAL_WAIT_MS = 6_000;
/** iOS keeps at most 64 notifications waiting for their time. */
const MAX_REMINDERS_AHEAD = 50;
const REMINDERS_AHEAD_MS = 14 * 86_400_000;

/** An item with the days on which it is shown. */
interface Placed {
  item: AgendaItem;
  first: string;
  last: string;
}

const PLAIN = {
  notes: '',
  location: '',
  endsAt: null,
  allDay: false,
  repeats: false,
  often: false,
  priority: null,
  link: null,
  overlaps: false,
} as const satisfies Partial<AgendaItem>;

/**
 * Puts side by side what has a day, wherever it is kept: appointments, reminders, automations,
 * to-dos and the linked calendar.
 */
export class AgendaService {
  constructor(
    private readonly options: {
      db: Database;
      appointments: AppointmentService;
      automations: AutomationService;
      work: WorkRepository;
      integrations: IntegrationService;
      permissions: PermissionService;
      clock: Clock;
      logger: Logger;
    },
  ) {}

  /** `linked`: with the calendars of the other services too. */
  async read(
    user: UserRow,
    { from, days, linked }: { from: string; days: number; linked: boolean },
  ): Promise<Agenda> {
    const { appointments, automations, work, clock } = this.options;
    const { timezone } = user;
    const start = startOf(from, timezone);
    const end = startOf(addDays(from, days), timezone);
    const today = startOf(dayOf(clock(), timezone), timezone);
    const [own, planned, todos, google] = await Promise.all([
      // A whole day belongs to the date where it was written, even seen from the other side of the
      // world: one day more on each side, and the dates decide.
      appointments.between(
        user.id,
        new Date(start.getTime() - 86_400_000),
        new Date(end.getTime() + 86_400_000),
      ),
      automations.planned(user, start, end),
      work.listTodos(user.id, { status: 'open', limit: 100 }),
      linked ? this.google(user, start, end) : { events: [], missing: false },
    ]);
    const placed: Placed[] = [
      ...own.map(({ appointment, occurrence }) => {
        const { id, title, notes, location, allDay } = appointment;
        const clockOf = allDay ? appointment.timezone : timezone;
        return {
          item: {
            ...PLAIN,
            kind: 'appointment' as const,
            id,
            day: occurrence.day,
            title,
            notes,
            location,
            startsAt: occurrence.startsAt.toISOString(),
            endsAt: occurrence.endsAt.toISOString(),
            allDay,
            repeats: appointment.repeat !== null,
          },
          first: dayOf(occurrence.startsAt, clockOf),
          last: lastDay(occurrence.endsAt, clockOf),
        };
      }),
      ...google.events.map((event) => placeEvent(event, timezone)),
      ...planned.map(({ automation, at, often }) => {
        const { id, name, trigger, action } = automation;
        const day = dayOf(at, timezone);
        return {
          item: {
            ...PLAIN,
            kind: action.type === 'goal' ? ('automation' as const) : ('reminder' as const),
            id,
            day,
            title: name,
            notes: action.type === 'reminder' ? action.message : '',
            startsAt: at.toISOString(),
            repeats: trigger.type === 'cron',
            often,
          },
          first: day,
          last: day,
        };
      }),
      ...todos.items
        .filter((todo): todo is Todo & { dueAt: string } => todo.dueAt !== null)
        .map(({ id, title, notes, priority, dueAt }) => {
          const day = dayOf(new Date(dueAt), timezone);
          return {
            item: {
              ...PLAIN,
              kind: 'todo' as const,
              id,
              day,
              title,
              notes,
              startsAt: dueAt,
              priority,
            },
            first: day,
            last: day,
          };
        }),
    ];
    markOverlaps(placed.map(({ item }) => item));
    return {
      days: Array.from({ length: days }, (_, index) => {
        const date = addDays(from, index);
        return {
          date,
          items: placed
            .filter(({ first, last }) => first <= date && date <= last)
            .map(({ item }) => item)
            .sort(inOrder),
        };
      }),
      late: todos.items.filter(({ dueAt }) => dueAt !== null && new Date(dueAt) < today),
      missing: google.missing ? ['google'] : [],
    };
  }

  private async google(
    user: UserRow,
    from: Date,
    to: Date,
  ): Promise<{ events: CalendarEvent[]; missing: boolean }> {
    const { integrations, permissions, logger } = this.options;
    const { scopes, providers } = await permissions.snapshot(user.id);
    const allowed =
      scopes.has('google.calendar:read') && providers.get('google')?.has('google.calendar:read');
    if (!allowed) return { events: [], missing: false };
    try {
      const google = await integrations.google(user.id);
      const signal = AbortSignal.timeout(EXTERNAL_WAIT_MS);
      return { events: await listEvents(google, { from, to, most: 250, signal }), missing: false };
    } catch (error) {
      logger.warn({ err: error, userId: user.id }, 'linked calendar not available');
      return { events: [], missing: true };
    }
  }

  /** The day in a few words. In the evening, the one that follows. */
  async briefing(user: UserRow): Promise<Briefing> {
    const { db, clock } = this.options;
    const now = clock();
    const [agenda, { personality }] = await Promise.all([
      this.read(user, { from: dayOf(now, user.timezone), days: 2, linked: true }),
      getSettings(db, user.id),
    ]);
    return composeBriefing(agenda, {
      name: addressFor(personality.address, user.display_name, user.locale),
      formal: personality.formal,
      locale: user.locale,
      timezone: user.timezone,
      now,
    });
  }

  /** All that the user will be told in the next days, for the phones that ring by themselves. */
  async upcomingReminders(user: UserRow): Promise<UpcomingReminder[]> {
    const { db, appointments, automations, clock } = this.options;
    const { notifications } = await getSettings(db, user.id);
    if (!notifications.reminders) return [];
    const until = new Date(clock().getTime() + REMINDERS_AHEAD_MS);
    const found = await Promise.all([
      automations.upcomingReminders(user, until, MAX_REMINDERS_AHEAD),
      appointments.upcomingNotices(user, until, MAX_REMINDERS_AHEAD),
    ]);
    return found
      .flat()
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(0, MAX_REMINDERS_AHEAD);
  }
}

/** What ends at midnight does not take place on the day that begins then. */
const lastDay = (endsAt: Date, timezone: string): string =>
  dayOf(new Date(endsAt.getTime() - 1), timezone);

function placeEvent(event: CalendarEvent, timezone: string): Placed {
  const { id, title, notes, location, link, repeats, when } = event;
  const item = { ...PLAIN, kind: 'google' as const, id, title, notes, location, link, repeats };
  if (when.allDay) {
    const { first, last } = when;
    return {
      item: {
        ...item,
        day: first,
        startsAt: startOf(first, timezone).toISOString(),
        endsAt: startOf(addDays(last, 1), timezone).toISOString(),
        allDay: true,
      },
      first,
      last,
    };
  }
  const { startsAt, endsAt } = when;
  const day = dayOf(startsAt, timezone);
  return {
    item: { ...item, day, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
    first: day,
    last: endsAt > startsAt ? lastDay(endsAt, timezone) : day,
  };
}

/** Two engagements at the same hour. What lasts a whole day leaves room for the others. */
function markOverlaps(items: AgendaItem[]): void {
  const timed = items
    .filter(({ endsAt, allDay }) => endsAt !== null && !allDay)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  // The one that ends last among those that have already begun.
  let longest: AgendaItem | undefined;
  for (const item of timed) {
    if (longest?.endsAt && item.startsAt < longest.endsAt) {
      longest.overlaps = true;
      item.overlaps = true;
    }
    if (!longest?.endsAt || (item.endsAt ?? '') > longest.endsAt) longest = item;
  }
}

function inOrder(a: AgendaItem, b: AgendaItem): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return a.startsAt.localeCompare(b.startsAt) || a.title.localeCompare(b.title);
}
