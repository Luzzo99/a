import { AppError } from '@jarvis/shared';
import { z } from 'zod';
import { formatLocal, parseUserTime } from '../core/time';
import { say, showTime, tool } from './define';

/** Longer than the wait of the device bridge, which explains better what went wrong. */
const TIMEOUT_MS = 60_000;

export const deviceTools = [
  tool({
    name: 'device_calendar_list',
    title: { it: 'Leggi il calendario del telefono', en: 'Read the phone calendar' },
    description:
      "Elenca gli eventi del calendario del telefono. Funziona solo mentre l'app è aperta sullo schermo.",
    input: z.object({
      from: z.string().max(40).describe('Inizio, ora locale: AAAA-MM-GGThh:mm'),
      to: z.string().max(40).describe('Fine, ora locale: AAAA-MM-GGThh:mm'),
    }),
    risk: 'read_external',
    provider: 'device',
    scopes: ['device.calendar:read'],
    untrustedOutput: true,
    timeoutMs: TIMEOUT_MS,
    summarize: ({ from, to }, locale) =>
      say(
        locale,
        `Leggere il calendario del telefono dal ${showTime(from)} al ${showTime(to)}`,
        `Read the phone calendar from ${showTime(from)} to ${showTime(to)}`,
      ),
    execute: async ({ from, to }, { services, userId, timezone, signal }) => {
      const { events } = await services.device.run(
        userId,
        'calendar.list_events',
        {
          from: parseUserTime(from, timezone).toISOString(),
          to: parseUserTime(to, timezone).toISOString(),
        },
        signal,
      );
      return {
        content: events.map((event) => ({
          title: event.title,
          start: formatLocal(new Date(event.start), timezone),
          end: formatLocal(new Date(event.end), timezone),
          allDay: event.allDay,
          location: event.location || undefined,
          calendar: event.calendar,
        })),
        source: 'calendario del telefono',
      };
    },
  }),

  tool({
    name: 'device_calendar_create',
    title: { it: 'Crea un evento sul telefono', en: 'Create an event on the phone' },
    description:
      "Aggiunge un evento al calendario del telefono. Funziona solo mentre l'app è aperta sullo schermo. Se Google Calendar è collegato, preferisci calendar_create_event.",
    input: z.object({
      title: z.string().min(1).max(200),
      start: z.string().max(40).describe('Ora locale AAAA-MM-GGThh:mm'),
      end: z.string().max(40).describe('Ora locale AAAA-MM-GGThh:mm'),
      allDay: z.boolean().default(false),
      location: z.string().max(300).default(''),
      notes: z.string().max(2_000).default(''),
    }),
    risk: 'write_external',
    provider: 'device',
    scopes: ['device.calendar:write'],
    timeoutMs: TIMEOUT_MS,
    summarize: ({ title, start, end }, locale) =>
      say(
        locale,
        `Creare sul telefono l'evento "${title}" dal ${showTime(start)} al ${showTime(end)}`,
        `Create on the phone the event "${title}" from ${showTime(start)} to ${showTime(end)}`,
      ),
    execute: async (input, { services, userId, timezone, signal }) => {
      const start = parseUserTime(input.start, timezone);
      const end = parseUserTime(input.end, timezone);
      if (input.allDay ? end < start : end <= start) {
        throw new AppError('validation_error', "La fine dell'evento deve essere dopo l'inizio");
      }
      const { calendar } = await services.device.run(
        userId,
        'calendar.create_event',
        { ...input, start: start.toISOString(), end: end.toISOString() },
        signal,
      );
      return { content: { created: input.title, calendar } };
    },
  }),

  tool({
    name: 'device_contacts_search',
    title: { it: 'Cerca nella rubrica', en: 'Search the address book' },
    description:
      "Cerca nome, telefono ed email nella rubrica del telefono. Funziona solo mentre l'app è aperta sullo schermo.",
    input: z.object({ query: z.string().min(1).max(100) }),
    risk: 'read_external',
    provider: 'device',
    scopes: ['device.contacts:read'],
    timeoutMs: TIMEOUT_MS,
    summarize: ({ query }, locale) =>
      say(locale, `Cercare "${query}" nella rubrica`, `Search the address book for "${query}"`),
    execute: async ({ query }, { services, userId, signal }) => {
      const { contacts } = await services.device.run(userId, 'contacts.search', { query }, signal);
      return { content: contacts };
    },
  }),
];
