import { AppError } from '@jarvis/shared';
import {
  MAX_AGENDA_DAYS,
  MAX_NOTICE_MINUTES,
  RepeatSchema,
  type AgendaItem,
  type Appointment,
} from '@jarvis/types';
import { z } from 'zod';
import { longDay } from '../core/language';
import {
  addDays,
  dayOf,
  daysBetween,
  formatLocal,
  parseUserTime,
  startOf,
  timeOf,
} from '../core/time';
import { discretion, say, showTime, tool } from './define';
import { DayField } from './fields';

/** The part of the day in which something can be planned. */
const DAY_BEGINS = '08:00';
const DAY_ENDS = '20:00';
const SHORTEST_FREE_MS = 30 * 60_000;
const DEFAULT_LENGTH_MS = 60 * 60_000;
const DEFAULT_NOTICE = 30;
/** The notices of a whole day are counted from eight in the morning, not from its midnight. */
const MORNING = 8 * 60;
const MOST_UNDATED = 15;

const MomentField = z
  .string()
  .max(40)
  .describe('Ora locale AAAA-MM-GGThh:mm, oppure AAAA-MM-GG per un giorno intero');
const RepeatField = RepeatSchema.describe(
  'daily ogni giorno, weekdays dal lunedì al venerdì, weekly ogni settimana, monthly ogni mese, yearly ogni anno',
);
const NoticeField = z
  .number()
  .int()
  .min(0)
  .max(MAX_NOTICE_MINUTES)
  .describe(
    "Minuti di anticipo dell'avviso. Per un giorno intero si contano dalle 8 di quel giorno: 0 avvisa quella mattina, 1440 la mattina prima",
  );

const isDay = (moment: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(moment.trim());

function describeItem(
  item: AgendaItem,
  date: string,
  timezone: string,
  tell: (words: string) => string | undefined,
) {
  const { kind, id, title, notes, location, startsAt, endsAt, allDay } = item;
  const shown = (moment: string) => {
    const at = new Date(moment);
    return dayOf(at, timezone) === date ? timeOf(at, timezone) : formatLocal(at, timezone);
  };
  return {
    kind,
    id,
    // What JARVIS does by himself can be about anything.
    title: kind === 'automation' ? tell(title) : title,
    ...(allDay ? { allDay } : { start: shown(startsAt), end: endsAt ? shown(endsAt) : undefined }),
    location: location || undefined,
    // Those of a reminder are what it says when it rings.
    notes: kind === 'reminder' ? notes || undefined : tell(notes),
    priority: item.priority ?? undefined,
    repeats: item.repeats || undefined,
    day: kind === 'appointment' && item.repeats ? item.day : undefined,
    often: item.often || undefined,
    overlaps: item.overlaps || undefined,
  };
}

/** The hours in which nothing takes place, from now on. */
export function freeTime(items: AgendaItem[], date: string, timezone: string, now: Date): string[] {
  const begin = parseUserTime(`${date}T${DAY_BEGINS}`, timezone);
  const end = parseUserTime(`${date}T${DAY_ENDS}`, timezone);
  const busy = items
    .filter(({ endsAt, allDay }) => endsAt !== null && !allDay)
    .map(({ startsAt, endsAt }) => ({ from: new Date(startsAt), to: new Date(endsAt ?? startsAt) }))
    .sort((a, b) => a.from.getTime() - b.from.getTime());
  const free: string[] = [];
  let from = begin > now ? begin : now;
  for (const slot of [...busy, { from: end, to: end }]) {
    const to = slot.from < end ? slot.from : end;
    if (to.getTime() - from.getTime() >= SHORTEST_FREE_MS) {
      free.push(`${timeOf(from, timezone)}-${timeOf(to, timezone)}`);
    }
    if (slot.to > from) from = slot.to;
  }
  return free;
}

function describeAppointment(appointment: Appointment) {
  const { id, title, allDay, startsAt, endsAt, timezone, repeat, repeatUntil } = appointment;
  const shown = (moment: Date) =>
    allDay ? dayOf(moment, timezone) : formatLocal(moment, timezone);
  const { noticeMinutes } = appointment;
  return {
    id,
    title,
    start: shown(new Date(startsAt)),
    // The last day is part of it.
    end: shown(new Date(Date.parse(endsAt) - (allDay ? 1 : 0))),
    location: appointment.location || undefined,
    repeat: repeat ?? undefined,
    repeatUntil: repeatUntil ?? undefined,
    noticeMinutes: noticeMinutes === null ? null : noticeMinutes + (allDay ? MORNING : 0),
  };
}

/** Reads the hours of an appointment: a day without an hour is a whole day. */
function readTimes(
  { start, end }: { start: string; end?: string | undefined },
  timezone: string,
  /** How long it lasts when the end is not given. */
  length: { ms: number; days: number },
): { startsAt: string; endsAt: string; allDay: boolean } {
  const allDay = isDay(start);
  if (end !== undefined && isDay(end) !== allDay) {
    throw new AppError(
      'validation_error',
      "Inizio e fine devono essere entrambi giorni interi, oppure entrambi con l'ora",
    );
  }
  const startsAt = parseUserTime(start, timezone);
  const endsAt = allDay
    ? startOf(addDays((end ?? addDays(start.trim(), length.days - 1)).trim(), 1), timezone)
    : end === undefined
      ? new Date(startsAt.getTime() + length.ms)
      : parseUserTime(end, timezone);
  return { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), allDay };
}

/** When an appointment, or one of its times, begins now, as the model would write it. */
function startOfTime(current: Appointment, day: string | undefined, timezone: string): string {
  const first = new Date(current.startsAt);
  const date = day ?? dayOf(first, current.timezone);
  if (current.allDay) return date;
  const time = timeOf(first, current.timezone);
  return formatLocal(parseUserTime(`${date}T${time}`, current.timezone), timezone);
}

const noticeOf = (minutes: number, allDay: boolean): number =>
  allDay ? minutes - MORNING : minutes;

export const agendaTools = [
  tool({
    name: 'agenda_read',
    title: { it: "Leggi l'agenda", en: 'Read the agenda' },
    description:
      "Legge, giorno per giorno, l'agenda che l'utente tiene in JARVIS: impegni, promemoria, automazioni e attività con una scadenza, le ore libere tra le 8 e le 20, le attività in ritardo e quelle senza data. Non contiene Google Calendar: se è collegato leggi anche calendar_list_events, e togli i suoi eventi dalle ore libere.",
    input: z.object({
      from: DayField.optional().describe('Primo giorno, AAAA-MM-GG. Se manca, oggi'),
      days: z.number().int().min(1).max(MAX_AGENDA_DAYS).default(1),
    }),
    risk: 'read_internal',
    forAnyone: true,
    summarize: ({ from, days }, locale) =>
      from || days > 1
        ? say(
            locale,
            `Leggo l'agenda${from ? ` dal ${from}` : ''}, giorni: ${days}`,
            `Reading the agenda${from ? ` from ${from}` : ''}, days: ${days}`,
          )
        : say(locale, "Leggo l'agenda di oggi", "Reading today's agenda"),
    execute: async ({ from, days }, context) => {
      const { services, userId, timezone } = context;
      const tell = await discretion(context);
      const user = await services.users.get(userId);
      const now = services.clock();
      const agenda = await services.agenda.read(user, {
        from: from ?? dayOf(now, timezone),
        days,
        linked: false,
      });
      const { items: todos } = await services.work.listTodos(userId, {
        status: 'open',
        limit: 100,
      });
      const undated = todos.filter(({ dueAt }) => dueAt === null);
      const { late } = agenda;
      const seen = [...agenda.days.flatMap(({ items }) => items), ...late, ...undated];
      return {
        content: {
          now: formatLocal(now, timezone),
          days: agenda.days.map(({ date, items }) => ({
            date: `${date} ${longDay(date, 'it').split(' ')[0] ?? ''}`,
            items: items.map((item) => describeItem(item, date, timezone, tell)),
            free: freeTime(items, date, timezone, now),
          })),
          late: late.map(({ id, title, priority, dueAt }) => ({
            id,
            title,
            priority,
            due: dueAt && formatLocal(new Date(dueAt), timezone),
          })),
          withoutDate: undated
            .slice(0, MOST_UNDATED)
            .map(({ id, title, priority }) => ({ id, title, priority })),
        },
        source: 'elementi dell’agenda creati da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, seen),
      };
    },
  }),

  tool({
    name: 'appointment_create',
    title: { it: 'Aggiungi un impegno', en: 'Add an appointment' },
    description:
      "Mette un impegno nell'agenda di JARVIS, con un inizio e una fine. Avvisa l'utente prima dell'inizio. Per ricordare soltanto qualcosa a un'ora usa reminder_create.",
    input: z.object({
      title: z.string().min(1).max(200),
      start: MomentField,
      end: MomentField.optional().describe(
        "Come start. Se manca: un'ora dopo l'inizio, o lo stesso giorno per un giorno intero",
      ),
      location: z.string().max(300).default(''),
      notes: z.string().max(4_000).default(''),
      repeat: RepeatField.optional(),
      repeatUntil: DayField.optional().describe('Ultimo giorno della ripetizione, AAAA-MM-GG'),
      noticeMinutes: NoticeField.nullable()
        .optional()
        .describe(
          "Minuti di anticipo dell'avviso, null per nessuno. Se manca: 30, o le 8 di quel giorno per un giorno intero. Per un giorno intero si contano dalle 8",
        ),
    }),
    risk: 'write_internal',
    forAnyone: true,
    summarize: ({ title, start, end }, locale) =>
      say(
        locale,
        `Mettere in agenda "${title}": ${showTime(start)}${end ? ` – ${showTime(end)}` : ''}`,
        `Put "${title}" in the agenda: ${showTime(start)}${end ? ` – ${showTime(end)}` : ''}`,
      ),
    execute: async (input, context) => {
      const { services, userId, timezone } = context;
      const user = await services.users.get(userId);
      const times = readTimes(input, timezone, { ms: DEFAULT_LENGTH_MS, days: 1 });
      const { noticeMinutes } = input;
      const appointment = await services.appointments.create(user, {
        ...times,
        title: input.title,
        location: input.location,
        notes: input.notes,
        repeat: input.repeat ?? null,
        repeatUntil: input.repeatUntil ?? null,
        noticeMinutes:
          noticeMinutes === null
            ? null
            : noticeOf(noticeMinutes ?? (times.allDay ? 0 : DEFAULT_NOTICE), times.allDay),
      });
      await services.provenance.mark(appointment.id, context);
      const others = times.allDay
        ? []
        : await services.appointments.between(
            userId,
            new Date(times.startsAt),
            new Date(times.endsAt),
          );
      const overlaps = others
        .map((other) => other.appointment)
        .filter(({ id, allDay }) => id !== appointment.id && !allDay);
      return {
        content: {
          ...describeAppointment(appointment),
          ...(overlaps.length > 0 ? { overlapsWith: overlaps.map(({ title }) => title) } : {}),
        },
        source: 'impegni creati da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, overlaps),
      };
    },
  }),

  tool({
    name: 'appointment_update',
    title: { it: 'Modifica un impegno', en: 'Edit an appointment' },
    description:
      "Sposta o modifica un impegno dell'agenda di JARVIS. L'id viene da agenda_read. Indica solo ciò che cambia: se sposti l'inizio senza dare la fine, la durata resta uguale. Per un impegno che si ripete indica anche day.",
    input: z.object({
      id: z.uuid(),
      day: DayField.optional().describe(
        'Per un impegno che si ripete: il giorno della volta da cambiare, da agenda_read',
      ),
      every: z
        .boolean()
        .default(false)
        .describe('Con day: true cambia tutte le volte, false soltanto quella'),
      title: z.string().min(1).max(200).optional(),
      start: MomentField.optional(),
      end: MomentField.optional(),
      location: z.string().max(300).optional(),
      notes: z.string().max(4_000).optional(),
      repeat: RepeatField.nullable().optional().describe('null per non ripeterlo più'),
      repeatUntil: DayField.nullable().optional().describe('Ultimo giorno, null per nessun limite'),
      noticeMinutes: NoticeField.nullable().optional(),
    }),
    risk: 'write_internal',
    // Moving it can be put right, what was written there cannot. A null is also what some models write
    // for what does not change: only for all the times together does it take something away.
    forAnyone: ({ id, day, every, start, end, ...others }) =>
      Object.values(others).every((change) => (every ? change === undefined : change == null)),
    summarize: ({ title, start, day }, locale) => {
      const changes = [title && `"${title}"`, start && showTime(start), day && `(${day})`]
        .filter(Boolean)
        .join(' ');
      return say(
        locale,
        `Modificare un impegno${changes ? `: ${changes}` : ''}`,
        `Edit an appointment${changes ? `: ${changes}` : ''}`,
      );
    },
    execute: async (input, context) => {
      const { services, userId, timezone } = context;
      const user = await services.users.get(userId);
      const current = await services.appointments.get(userId, input.id);
      if (current.repeat && !input.day) {
        throw new AppError(
          'validation_error',
          'Questo impegno si ripete: indica in "day" il giorno della volta da cambiare',
        );
      }
      const { start, end, noticeMinutes } = input;
      const length = {
        ms: current.allDay
          ? DEFAULT_LENGTH_MS
          : Date.parse(current.endsAt) - Date.parse(current.startsAt),
        days: current.allDay
          ? daysBetween(
              dayOf(new Date(current.startsAt), current.timezone),
              dayOf(new Date(current.endsAt), current.timezone),
            )
          : 1,
      };
      const times =
        start === undefined && end === undefined
          ? undefined
          : readTimes(
              { start: start ?? startOfTime(current, input.day, timezone), end },
              timezone,
              length,
            );
      const allDay = times?.allDay ?? current.allDay;
      // A notice of thirty minutes means nothing for a whole day, and the other way round.
      const changesKind = allDay !== current.allDay && current.noticeMinutes !== null;
      const appointment = await services.appointments.update(
        user,
        input.id,
        {
          ...times,
          title: input.title,
          location: input.location,
          notes: input.notes,
          repeat: input.repeat,
          repeatUntil: input.repeatUntil,
          noticeMinutes:
            typeof noticeMinutes === 'number'
              ? noticeOf(noticeMinutes, allDay)
              : (noticeMinutes ??
                (changesKind ? noticeOf(allDay ? 0 : DEFAULT_NOTICE, allDay) : undefined)),
        },
        { day: input.day, scope: input.every ? 'all' : 'one' },
      );
      await services.provenance.mark(appointment.id, context);
      return { content: describeAppointment(appointment) };
    },
  }),

  tool({
    name: 'appointment_delete',
    title: { it: 'Elimina un impegno', en: 'Delete an appointment' },
    description:
      "Toglie un impegno dall'agenda di JARVIS. Id e titolo vengono da agenda_read. Per un impegno che si ripete indica in day la volta da togliere; senza day le toglie tutte.",
    input: z.object({
      id: z.uuid(),
      title: z.string().min(1).max(200).describe("Titolo esatto dell'impegno"),
      day: DayField.optional(),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: ({ title, day }, locale) =>
      day
        ? say(
            locale,
            `Eliminare dall'agenda "${title}" del ${day}`,
            `Delete "${title}" of ${day} from the agenda`,
          )
        : say(locale, `Eliminare dall'agenda "${title}"`, `Delete "${title}" from the agenda`),
    execute: async ({ id, title, day }, { services, userId }) => {
      const current = await services.appointments.get(userId, id);
      if (current.title !== title) {
        throw new AppError('conflict', "L'impegno con questo id ha un altro titolo");
      }
      await services.appointments.delete(userId, id, day);
      return { content: { deleted: title, day } };
    },
  }),
];
