import { AppError, type Clock } from '@jarvis/shared';
import type {
  Appointment,
  CreateAppointmentRequestSchema,
  Locale,
  Repeat,
  UpcomingReminder,
  UpdateAppointmentRequest,
} from '@jarvis/types';
import type { z } from 'zod';
import { longDay, say } from '../core/language';
import { addDays, dayOf, daysBetween, parseUserTime, timeOf } from '../core/time';
import type { Database, Queryable, Transaction } from '../database/client';
import type { UserRow } from '../database/users';
import type { NotificationService } from '../notifications/notification-service';
import {
  isOver,
  noticesAfter,
  occurrenceAt,
  occurrencesBetween,
  type Occurrence,
  type Timing,
} from './recurrence';

const MAX_APPOINTMENTS = 5_000;
/** The days on which they fall are worked out at every reading of the agenda. */
const MAX_REPEATED = 300;
const MAX_SKIPPED = 1_000;
const MAX_LENGTH_DAYS = 366;
const HOUR = 1 / 24;
/** The longest it can last without overlapping its next time. */
const LONGEST_REPEATED: Record<Repeat, number> = {
  daily: 1,
  weekdays: 1,
  weekly: 7,
  monthly: 28,
  yearly: 365,
};

interface AppointmentRow {
  id: string;
  user_id: string;
  title: string;
  notes: string;
  location: string;
  starts_at: Date;
  ends_at: Date;
  all_day: boolean;
  timezone: string;
  repeat: Repeat | null;
  repeat_until: string | null;
  skipped: string[];
  notice_minutes: number | null;
  next_notice_at: Date | null;
  created_at: Date;
}

type Schedule = Timing & { noticeMinutes: number | null };
type Details = Pick<Appointment, 'title' | 'notes' | 'location'>;

const scheduleOf = (row: AppointmentRow): Schedule => ({
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  allDay: row.all_day,
  timezone: row.timezone,
  repeat: row.repeat,
  repeatUntil: row.repeat_until,
  skipped: row.skipped,
  noticeMinutes: row.notice_minutes,
});

function toAppointment(row: AppointmentRow): Appointment {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    location: row.location,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    allDay: row.all_day,
    timezone: row.timezone,
    repeat: row.repeat,
    repeatUntil: row.repeat_until,
    skipped: row.skipped,
    noticeMinutes: row.notice_minutes,
    createdAt: row.created_at.toISOString(),
  };
}

const invalid = (message: string) => new AppError('validation_error', message);

/** Brings a schedule to its usual form, or says what is wrong with it. */
function settled(schedule: Schedule): Schedule {
  const { timezone, repeat, allDay, noticeMinutes } = schedule;
  const midnight = (day: string) => parseUserTime(day, timezone);
  // It refuses the years that no calendar writes.
  const first = dayOf(parseUserTime(schedule.startsAt.toISOString(), timezone), timezone);
  const last = dayOf(parseUserTime(schedule.endsAt.toISOString(), timezone), timezone);
  let { startsAt, endsAt } = schedule;
  if (allDay) {
    startsAt = midnight(first);
    // The day that follows is not part of it, however it was written.
    endsAt =
      endsAt > startsAt && endsAt.getTime() === midnight(last).getTime()
        ? endsAt
        : midnight(addDays(last, 1));
  }
  if (endsAt <= startsAt) throw invalid("La fine dell'impegno deve essere dopo l'inizio");
  const days = (endsAt.getTime() - startsAt.getTime()) / 86_400_000;
  // On the day on which the clocks go back a day has twenty-five hours.
  if (days > MAX_LENGTH_DAYS + HOUR) throw invalid('Un impegno può durare al massimo un anno');
  if (repeat && days > LONGEST_REPEATED[repeat] + HOUR) {
    throw invalid('Un impegno che si ripete deve finire prima della volta successiva');
  }
  if (repeat && schedule.repeatUntil && schedule.repeatUntil < first) {
    throw invalid('La ripetizione finisce prima di cominciare');
  }
  if (noticeMinutes !== null && noticeMinutes < 0 && !allDay) {
    throw invalid("L'avviso deve arrivare prima dell'inizio");
  }
  return {
    ...schedule,
    startsAt,
    endsAt,
    repeatUntil: repeat ? schedule.repeatUntil : null,
    skipped: repeat ? schedule.skipped : [],
  };
}

const nextNotice = (schedule: Schedule, since: Date): Date | null =>
  noticesAfter(schedule, since).next().value?.at ?? null;

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "Oggi alle 15:00 · Via Roma 1", in the time zone where the user is now. */
export function describeOccurrence(
  { startsAt, day }: Pick<Occurrence, 'startsAt' | 'day'>,
  { allDay, location }: { allDay: boolean; location: string },
  { locale, timezone, now }: { locale: Locale; timezone: string; now: Date },
): string {
  const date = allDay ? day : dayOf(startsAt, timezone);
  const today = dayOf(now, timezone);
  const name =
    date === today
      ? say(locale, 'Oggi', 'Today')
      : date === addDays(today, 1)
        ? say(locale, 'Domani', 'Tomorrow')
        : capital(longDay(date, locale));
  const when = allDay
    ? `${name}, ${say(locale, 'tutto il giorno', 'all day')}`
    : `${name} ${say(locale, 'alle', 'at')} ${timeOf(startsAt, timezone)}`;
  return location ? `${when} · ${location}` : when;
}

/** The engagements that the user keeps in JARVIS. */
export class AppointmentService {
  constructor(
    private readonly options: {
      db: Database;
      notifications: NotificationService;
      clock: Clock;
    },
  ) {}

  /** With a day, the hours are those of the time that begins on it. */
  async get(userId: string, id: string, day?: string): Promise<Appointment> {
    const row = await this.find(this.options.db, userId, id);
    if (day === undefined || !row.repeat) return toAppointment(row);
    const occurrence = occurrenceAt(scheduleOf(row), day);
    if (!occurrence) throw notOnThatDay();
    return toAppointment({ ...row, starts_at: occurrence.startsAt, ends_at: occurrence.endsAt });
  }

  private async find(
    db: Queryable,
    userId: string,
    id: string,
    lock = '',
  ): Promise<AppointmentRow> {
    const { rows } = await db.query<AppointmentRow>(
      `select * from appointments where user_id = $1 and id = $2 ${lock}`,
      [userId, id],
    );
    if (!rows[0]) throw new AppError('not_found', 'Impegno non trovato');
    return rows[0];
  }

  /** What takes place, even in part, between two moments. */
  async between(
    userId: string,
    from: Date,
    to: Date,
  ): Promise<{ appointment: Appointment; occurrence: Occurrence }[]> {
    const { rows } = await this.options.db.query<AppointmentRow>(
      `select * from appointments
       where user_id = $1 and starts_at < $3 and (repeat is not null or ends_at > $2)
       order by starts_at limit $4`,
      [userId, from, to, MAX_APPOINTMENTS],
    );
    return rows.flatMap((row) => {
      const appointment = toAppointment(row);
      return occurrencesBetween(scheduleOf(row), from, to).map((occurrence) => ({
        appointment,
        occurrence,
      }));
    });
  }

  async create(
    user: Pick<UserRow, 'id' | 'timezone'>,
    input: z.output<typeof CreateAppointmentRequestSchema>,
  ): Promise<Appointment> {
    const schedule = settled({
      startsAt: new Date(input.startsAt),
      endsAt: new Date(input.endsAt),
      allDay: input.allDay,
      timezone: user.timezone,
      repeat: input.repeat,
      repeatUntil: input.repeatUntil,
      skipped: [],
      noticeMinutes: input.noticeMinutes,
    });
    return this.options.db.transaction((tx) => this.insert(tx, user.id, input, schedule));
  }

  private async insert(
    tx: Transaction,
    userId: string,
    { title, notes, location }: Details,
    schedule: Schedule,
  ): Promise<Appointment> {
    await assertRoom(tx, userId, schedule);
    const { rows } = await tx.query<AppointmentRow>(
      `insert into appointments (user_id, title, notes, location, starts_at, ends_at, all_day,
         timezone, repeat, repeat_until, skipped, notice_minutes, next_notice_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text[], $12, $13) returning *`,
      [userId, title, notes, location, ...columnsOf(schedule, this.options.clock())],
    );
    return toAppointment(rows[0] as AppointmentRow);
  }

  /**
   * With a day, the change is about the time that begins on it: that one alone, or all of them, which
   * move by as much as it does.
   */
  async update(
    user: Pick<UserRow, 'id' | 'timezone'>,
    id: string,
    patch: UpdateAppointmentRequest,
    { day, scope = 'one' }: { day?: string | undefined; scope?: 'one' | 'all' } = {},
  ): Promise<Appointment> {
    return this.options.db.transaction(async (tx) => {
      const row = await this.find(tx, user.id, id, 'for update');
      const before = scheduleOf(row);
      const details: Details = {
        title: patch.title ?? row.title,
        notes: patch.notes ?? row.notes,
        location: patch.location ?? row.location,
      };
      const occurrence = day !== undefined && row.repeat ? occurrenceAt(before, day) : null;
      if (day !== undefined && row.repeat && !occurrence) throw notOnThatDay();
      if (occurrence && scope === 'one') {
        const alone = settled({
          ...changed({ ...before, ...occurrence }, patch, user.timezone),
          repeat: null,
        });
        await this.store(tx, row, row, without(before, occurrence.day));
        const detached = await this.insert(tx, user.id, details, alone);
        // Its words are still those of somebody else, if they were.
        await tx.query(
          `insert into untrusted_items (item_id, user_id, siri)
           select $2, user_id, siri from untrusted_items where user_id = $1 and item_id = $3`,
          [user.id, detached.id, id],
        );
        return detached;
      }
      const after =
        occurrence && isMove(patch)
          ? moved(before, occurrence, changed({ ...before, ...occurrence }, patch, user.timezone))
          : changed(before, patch, user.timezone);
      if (after.repeat && !before.repeat) await assertRoom(tx, user.id, after);
      return toAppointment(await this.store(tx, row, details, settled(after)));
    });
  }

  private async store(
    tx: Transaction,
    { id, next_notice_at: waiting }: AppointmentRow,
    { title, notes, location }: Details,
    schedule: Schedule,
  ): Promise<AppointmentRow> {
    const now = this.options.clock();
    // What is about to be said is still said, unless its time has changed.
    const since = waiting && waiting <= now ? new Date(waiting.getTime() - 1) : now;
    const { rows } = await tx.query<AppointmentRow>(
      `update appointments set title = $2, notes = $3, location = $4, starts_at = $5, ends_at = $6,
         all_day = $7, timezone = $8, repeat = $9, repeat_until = $10, skipped = $11::text[],
         notice_minutes = $12, next_notice_at = $13, updated_at = now()
       where id = $1 returning *`,
      [id, title, notes, location, ...columnsOf(schedule, since)],
    );
    return rows[0] as AppointmentRow;
  }

  /** With a day, takes away only the time that begins on it. */
  async delete(userId: string, id: string, day?: string): Promise<void> {
    await this.options.db.transaction(async (tx) => {
      const row = await this.find(tx, userId, id, 'for update');
      if (day !== undefined && row.repeat) {
        const schedule = scheduleOf(row);
        if (!occurrenceAt(schedule, day)) throw notOnThatDay();
        const rest = without(schedule, day);
        if (!isOver(rest)) {
          await this.store(tx, row, row, rest);
          return;
        }
      }
      await tx.query('delete from appointments where id = $1', [id]);
    });
  }

  /** Tells the users what is about to begin. Safe to call from several servers at once. */
  async announceDue(limit = 100): Promise<number> {
    const { db, notifications, clock } = this.options;
    const now = clock();
    return db.transaction(async (tx) => {
      const { rows } = await tx.query<AppointmentRow & { user_timezone: string }>(
        `select a.*, u.timezone as user_timezone from appointments a join users u on u.id = a.user_id
         where a.next_notice_at <= $1 order by a.next_notice_at limit $2
         for update of a skip locked`,
        [now, limit],
      );
      for (const row of rows) {
        const schedule = scheduleOf(row);
        const due = new Date((row.next_notice_at as Date).getTime() - 1);
        for (const { at, occurrence } of noticesAfter(schedule, due)) {
          if (at > now) break;
          // After a long stop, what is over is not worth a word.
          if (occurrence.endsAt <= now) continue;
          await notifications.notify(
            row.user_id,
            {
              kind: 'reminder',
              text: (locale) => ({
                title: row.title,
                body: describeOccurrence(occurrence, toAppointment(row), {
                  locale,
                  timezone: row.user_timezone,
                  now,
                }),
              }),
              data: { screen: 'agenda', appointmentId: row.id, day: occurrence.day },
              dedupeKey: `appointment:${row.id}:${at.toISOString()}`,
            },
            tx,
          );
        }
        await tx.query('update appointments set next_notice_at = $2 where id = $1', [
          row.id,
          nextNotice(schedule, now),
        ]);
      }
      return rows.length;
    });
  }

  /** What the user will be told until a moment, for the phones that ring by themselves. */
  async upcomingNotices(
    user: Pick<UserRow, 'id' | 'timezone' | 'locale'>,
    until: Date,
    most: number,
  ): Promise<UpcomingReminder[]> {
    const { db, clock } = this.options;
    const now = clock();
    const { rows } = await db.query<AppointmentRow>(
      `select * from appointments where user_id = $1 and next_notice_at <= $2
       order by next_notice_at limit $3`,
      [user.id, until, most],
    );
    const found: UpcomingReminder[] = [];
    for (const row of rows) {
      let count = 0;
      for (const { at, occurrence } of noticesAfter(scheduleOf(row), now)) {
        if (at > until || (count += 1) > most) break;
        found.push({
          kind: 'appointment',
          id: row.id,
          title: row.title,
          message: describeOccurrence(occurrence, toAppointment(row), {
            locale: user.locale,
            timezone: user.timezone,
            // It is read when it rings.
            now: at,
          }),
          at: at.toISOString(),
          day: occurrence.day,
        });
      }
    }
    return found;
  }
}

const notOnThatDay = () => new AppError('not_found', 'Quel giorno questo impegno non c’è');

/** The same, without the time that begins on a day. */
function without(schedule: Schedule, day: string): Schedule {
  if (schedule.skipped.length >= MAX_SKIPPED) {
    throw new AppError('conflict', 'Questo impegno ha già troppe eccezioni: creane uno nuovo');
  }
  return { ...schedule, skipped: [...schedule.skipped, day] };
}

async function assertRoom(tx: Transaction, userId: string, { repeat }: Schedule): Promise<void> {
  await tx.query('select 1 from users where id = $1 for update', [userId]);
  const { rows } = await tx.query<{ all: number; repeated: number }>(
    `select count(*) as all, count(*) filter (where repeat is not null) as repeated
     from appointments where user_id = $1`,
    [userId],
  );
  const { all = 0, repeated = 0 } = rows[0] ?? {};
  if (all >= MAX_APPOINTMENTS) {
    throw new AppError('conflict', `L'agenda può contenere al massimo ${MAX_APPOINTMENTS} impegni`);
  }
  if (repeat && repeated >= MAX_REPEATED) {
    throw new AppError('conflict', `Possono ripetersi al massimo ${MAX_REPEATED} impegni`);
  }
}

const columnsOf = (schedule: Schedule, since: Date): unknown[] => [
  schedule.startsAt,
  schedule.endsAt,
  schedule.allDay,
  schedule.timezone,
  schedule.repeat,
  schedule.repeatUntil,
  schedule.skipped,
  schedule.noticeMinutes,
  nextNotice(schedule, since),
];

const isMove = ({ startsAt, endsAt, allDay }: UpdateAppointmentRequest): boolean =>
  startsAt !== undefined || endsAt !== undefined || allDay !== undefined;

/** Hours that are written again are those of the place where the user is now. */
function changed(before: Schedule, patch: UpdateAppointmentRequest, timezone: string): Schedule {
  const repeat = patch.repeat === undefined ? before.repeat : patch.repeat;
  return {
    startsAt: patch.startsAt === undefined ? before.startsAt : new Date(patch.startsAt),
    endsAt: patch.endsAt === undefined ? before.endsAt : new Date(patch.endsAt),
    allDay: patch.allDay ?? before.allDay,
    timezone: isMove(patch) ? timezone : before.timezone,
    repeat,
    repeatUntil: patch.repeatUntil === undefined ? before.repeatUntil : patch.repeatUntil,
    // They are days of the old rule.
    skipped: repeat === before.repeat ? before.skipped : [],
    noticeMinutes: patch.noticeMinutes === undefined ? before.noticeMinutes : patch.noticeMinutes,
  };
}

/** All the times of an appointment, moved as one of them was. */
function moved(before: Schedule, from: Occurrence, to: Schedule): Schedule {
  const { timezone } = to;
  const day = dayOf(to.startsAt, timezone);
  const shift = daysBetween(from.day, day);
  const first = addDays(dayOf(before.startsAt, before.timezone), shift);
  const length = daysBetween(day, dayOf(to.endsAt, timezone));
  return {
    ...to,
    startsAt: parseUserTime(`${first}T${timeOf(to.startsAt, timezone)}`, timezone),
    endsAt: parseUserTime(`${addDays(first, length)}T${timeOf(to.endsAt, timezone)}`, timezone),
    skipped: to.skipped.map((skipped) => addDays(skipped, shift)),
  };
}
