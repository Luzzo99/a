import { truncate } from '@jarvis/shared';
import type { Agenda, AgendaItem, Briefing, Locale } from '@jarvis/types';
import { longDay, say, sayTo, type Listener } from '../core/language';
import { addDays, dayOf, startOf, timeOf } from '../core/time';

export interface BriefingReader extends Listener {
  /** What JARVIS calls them. */
  name: string;
  timezone: string;
  now: Date;
}

/** From this hour on, the day that matters is the next one. */
const EVENING = 18;
const hourOf = (now: Date, timezone: string): number => Number(timeOf(now, timezone).slice(0, 2));

/** Which day a summary written at this moment is about. */
export function dayToTell(now: Date, timezone: string): string {
  const today = dayOf(now, timezone);
  return hourOf(now, timezone) >= EVENING ? addDays(today, 1) : today;
}

const MOST_LISTED = 6;
const TITLE_LENGTH = 90;

/** "alle 9", "alle 9:30", "all'una": as it is said, not as a clock shows it. */
function atTime(moment: Date, { locale, timezone }: BriefingReader): string {
  const [hour = 0, minute = 0] = timeOf(moment, timezone).split(':').map(Number);
  const minutes = minute > 0 ? `:${String(minute).padStart(2, '0')}` : '';
  if (locale === 'en') return `at ${hour % 12 || 12}${minutes} ${hour < 12 ? 'am' : 'pm'}`;
  if (hour === 0 && minute === 0) return 'a mezzanotte';
  if (hour === 1) return minutes ? `all'1${minutes}` : "all'una";
  return `alle ${hour}${minutes}`;
}

const untilTime = (moment: Date, reader: BriefingReader): string =>
  say(
    reader.locale,
    `fino ${atTime(moment, reader)}`,
    `until ${atTime(moment, reader).replace(/^at /, '')}`,
  );

const titleOf = ({ title }: { title: string }): string => truncate(title, TITLE_LENGTH);

/** A day as it is told: what is still to come after a moment. */
interface Told {
  date: string;
  engagements: AgendaItem[];
  reminders: AgendaItem[];
  todos: AgendaItem[];
  since: Date;
}

function told(day: Agenda['days'][number] | undefined, since: Date): Told {
  const items = day?.items ?? [];
  const isLeft = ({ startsAt, endsAt }: AgendaItem) => new Date(endsAt ?? startsAt) > since;
  return {
    date: day?.date ?? '',
    engagements: items.filter(
      (item) => (item.kind === 'appointment' || item.kind === 'google') && isLeft(item),
    ),
    reminders: items.filter((item) => item.kind === 'reminder' && isLeft(item)),
    todos: items.filter(({ kind }) => kind === 'todo'),
    since,
  };
}

/**
 * The day in a few words, to be read or listened to. No artificial intelligence takes part in it: it
 * costs nothing, it leaves nothing out, and it can be written while nobody is looking.
 */
export function composeBriefing(agenda: Agenda, reader: BriefingReader): Briefing {
  const { locale, timezone, now } = reader;
  const hour = hourOf(now, timezone);
  const evening = hour >= EVENING;
  const today = told(agenda.days[0], now);
  const date = today.date || dayOf(now, timezone);
  const tomorrow = told(agenda.days[1], startOf(addDays(date, 1), timezone));
  const day = evening ? tomorrow : today;
  const dayName = longDay(evening ? addDays(date, 1) : date, locale);

  const text = [
    `${greeting(hour, locale)}${reader.name ? `, ${reader.name}` : ''}.`,
    evening ? tellRest(today, reader) : say(locale, `Oggi è ${dayName}.`, `Today is ${dayName}.`),
    tellEngagements(
      day,
      evening
        ? say(locale, `Domani, ${dayName},`, `Tomorrow, ${dayName},`)
        : say(locale, 'Oggi', 'Today'),
      { free: day.todos.length === 0 && day.reminders.length === 0 && agenda.late.length === 0 },
      reader,
    ),
    tellTimes(say(locale, 'Promemoria', 'Reminders'), day.reminders, reader),
    tellTitles(
      evening
        ? say(locale, 'Da fare entro domani', 'Due tomorrow')
        : say(locale, 'Da fare entro oggi', 'Due today'),
      day.todos,
      locale,
    ),
    tellTitles(say(locale, 'In ritardo', 'Overdue'), agenda.late, locale),
    tellOverlaps(day, locale),
    evening ? '' : tellFirst(tomorrow, reader),
    agenda.missing.length > 0
      ? say(
          locale,
          'Non sono riuscito a leggere Google Calendar: potrebbe mancare qualcosa.',
          'I could not read Google Calendar: something may be missing.',
        )
      : '',
  ];
  return {
    date: evening ? addDays(date, 1) : date,
    title: evening
      ? say(locale, 'La giornata di domani', 'Your day tomorrow')
      : sayTo(reader, 'La tua giornata', 'La sua giornata', 'Your day'),
    short: inShort(day, agenda.late.length, evening, reader),
    text: text.filter(Boolean).join(' '),
  };
}

function greeting(hour: number, locale: Locale): string {
  if (hour >= 5 && hour < 13) return say(locale, 'Buongiorno', 'Good morning');
  if (hour >= 13 && hour < EVENING) return say(locale, 'Buon pomeriggio', 'Good afternoon');
  return say(locale, 'Buonasera', 'Good evening');
}

/** "alle 9:30 Dentista (Via Roma 1)". What has already begun is told by its end. */
function tellItem(item: AgendaItem, { date, since }: Told, reader: BriefingReader): string {
  const { locale, timezone } = reader;
  const place = item.location ? ` (${truncate(item.location, TITLE_LENGTH)})` : '';
  const what = `${titleOf(item)}${place}`;
  const endsAt = item.endsAt && new Date(item.endsAt);
  const begun = new Date(item.startsAt) < since;
  const allDay = item.allDay || (begun && endsAt && endsAt >= startOf(addDays(date, 1), timezone));
  if (allDay) return `${say(locale, 'tutto il giorno', 'all day')} ${what}`;
  if (begun && endsAt) return `${untilTime(endsAt, reader)} ${what}`;
  return `${atTime(new Date(item.startsAt), reader)} ${what}`;
}

/** The first ones, and how many the others are. */
function listed(parts: string[], locale: Locale): string {
  const others = parts.length - MOST_LISTED;
  if (others <= 0) return parts.join('; ');
  const rest = say(locale, `e altri ${others}`, `and ${others} more`);
  return `${parts.slice(0, MOST_LISTED).join('; ')}; ${rest}`;
}

function tellEngagements(
  day: Told,
  when: string,
  { free }: { free: boolean },
  reader: BriefingReader,
): string {
  const { locale } = reader;
  const { length } = day.engagements;
  if (length === 0) {
    return free
      ? sayTo(
          reader,
          `${when} non hai impegni né scadenze: la giornata è libera.`,
          `${when} non ha impegni né scadenze: la giornata è libera.`,
          `${when} you have no engagements and nothing due: the day is free.`,
        )
      : sayTo(
          reader,
          `${when} non hai impegni.`,
          `${when} non ha impegni.`,
          `${when} you have no engagements.`,
        );
  }
  const list = listed(
    day.engagements.map((item) => tellItem(item, day, reader)),
    locale,
  );
  const count = length === 1 ? 'un impegno' : `${length} impegni`;
  return sayTo(
    reader,
    `${when} hai ${count}: ${list}.`,
    `${when} ha ${count}: ${list}.`,
    `${when} you have ${length === 1 ? 'one engagement' : `${length} engagements`}: ${list}.`,
  );
}

/** What is left of a day that is almost over. */
function tellRest(day: Told, reader: BriefingReader): string {
  const { locale } = reader;
  return [
    tellTimes(
      sayTo(reader, 'Per oggi ti restano', 'Per oggi le restano', 'Still to come today'),
      [...day.engagements, ...day.reminders].filter(({ allDay }) => !allDay),
      reader,
      day,
    ),
    tellTitles(say(locale, 'Ancora da fare oggi', 'Still to do today'), day.todos, locale),
  ]
    .filter(Boolean)
    .join(' ');
}

function tellTimes(label: string, items: AgendaItem[], reader: BriefingReader, day?: Told): string {
  if (items.length === 0) return '';
  const parts = items.map((item) =>
    day
      ? tellItem(item, day, reader)
      : `${atTime(new Date(item.startsAt), reader)} ${titleOf(item)}`,
  );
  return `${label}: ${listed(parts, reader.locale)}.`;
}

const tellTitles = (label: string, items: { title: string }[], locale: Locale): string =>
  items.length > 0 ? `${label}: ${listed(items.map(titleOf), locale)}.` : '';

function tellOverlaps({ engagements }: Told, locale: Locale): string {
  const names = engagements.filter(({ overlaps }) => overlaps).map(titleOf);
  if (names.length < 2) return '';
  const list = new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
  return say(locale, `Attenzione, si sovrappongono: ${list}.`, `Mind the overlap: ${list}.`);
}

function tellFirst(tomorrow: Told, reader: BriefingReader): string {
  const first = tomorrow.engagements.find(
    ({ allDay, startsAt }) => !allDay && new Date(startsAt) >= tomorrow.since,
  );
  if (!first) return '';
  const time = atTime(new Date(first.startsAt), reader);
  return say(
    reader.locale,
    `Domani il primo impegno è ${time}: ${titleOf(first)}.`,
    `Tomorrow the first engagement is ${time}: ${titleOf(first)}.`,
  );
}

/** For a notification, where only the first words are seen. */
function inShort(day: Told, late: number, evening: boolean, reader: BriefingReader): string {
  const { locale } = reader;
  const { engagements, todos } = day;
  const [first] = engagements;
  const parts: string[] = [];
  if (first) {
    const count =
      engagements.length === 1
        ? say(locale, '1 impegno', '1 engagement')
        : say(locale, `${engagements.length} impegni`, `${engagements.length} engagements`);
    parts.push(`${count}: ${tellItem(first, day, reader)}`);
  }
  if (todos.length > 0) {
    parts.push(
      say(
        locale,
        `${todos.length} attività in scadenza`,
        `${todos.length} to-do${todos.length === 1 ? '' : 's'} due`,
      ),
    );
  }
  if (late > 0) parts.push(say(locale, `${late} in ritardo`, `${late} overdue`));
  const when = evening ? say(locale, 'Domani', 'Tomorrow') : say(locale, 'Oggi', 'Today');
  if (parts.length === 0) {
    return sayTo(
      reader,
      `${when} non hai impegni né scadenze.`,
      `${when} non ha impegni né scadenze.`,
      `${when} you have no engagements and nothing due.`,
    );
  }
  return `${when}: ${parts.join(' · ')}`;
}
