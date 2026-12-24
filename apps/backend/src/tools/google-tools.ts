import { AppError, collapseWhitespace, truncate } from '@jarvis/shared';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { z } from 'zod';
import { dayOf, formatLocal, parseUserTime } from '../core/time';
import { detectFormat, decodeText } from '../memory/document-service';
import { say, showTime, tool } from './define';
import type { GoogleClient } from './integrations/google';
import type { ToolServices } from './services';

const DateOrTime = z.string().max(40);

// Calendar ------------------------------------------------------------------------------------------

const WhenSchema = z.object({ date: z.string().optional(), dateTime: z.string().optional() });
const EventSchema = z.object({
  id: z.string(),
  summary: z.string().default('(senza titolo)'),
  description: z.string().optional(),
  location: z.string().optional(),
  start: WhenSchema.default({}),
  end: WhenSchema.default({}),
  htmlLink: z.string().optional(),
  attendees: z.array(z.object({ email: z.string().default('') })).optional(),
});

function showWhen(value: z.infer<typeof WhenSchema>, timezone: string): string {
  if (value.date) return `${value.date} (tutto il giorno)`;
  return value.dateTime ? formatLocal(new Date(value.dateTime), timezone) : '';
}

const eventsUrl = (google: GoogleClient) => `${google.urls.calendar}/calendars/primary/events`;

export const calendarTools = [
  tool({
    name: 'calendar_list_events',
    title: { it: 'Leggi il calendario Google', en: 'Read Google Calendar' },
    description: "Elenca gli eventi del calendario Google dell'utente in un intervallo di tempo.",
    input: z.object({
      from: DateOrTime.describe('Inizio, ora locale: AAAA-MM-GGThh:mm'),
      to: DateOrTime.describe('Fine, ora locale: AAAA-MM-GGThh:mm'),
      query: z
        .string()
        .max(200)
        .optional()
        .describe('Solo gli eventi che contengono queste parole'),
    }),
    risk: 'read_external',
    provider: 'google',
    scopes: ['google.calendar:read'],
    untrustedOutput: true,
    summarize: ({ from, to }, locale) =>
      say(
        locale,
        `Leggere il calendario dal ${showTime(from)} al ${showTime(to)}`,
        `Read the calendar from ${showTime(from)} to ${showTime(to)}`,
      ),
    execute: async ({ from, to, query }, { services, userId, timezone, signal }) => {
      const google = await services.integrations.google(userId);
      const { items } = await google.json(
        eventsUrl(google),
        z.object({ items: z.array(EventSchema).default([]) }),
        {
          query: {
            timeMin: parseUserTime(from, timezone).toISOString(),
            timeMax: parseUserTime(to, timezone).toISOString(),
            q: query,
            singleEvents: true,
            orderBy: 'startTime',
            maxResults: 60,
          },
          signal,
        },
      );
      return {
        content: items.map((event) => ({
          id: event.id,
          title: event.summary,
          start: showWhen(event.start, timezone),
          end: showWhen(event.end, timezone),
          location: event.location,
          notes: event.description && truncate(collapseWhitespace(event.description), 300),
          guests: event.attendees?.length,
        })),
        source: 'Google Calendar',
      };
    },
  }),

  tool({
    name: 'calendar_create_event',
    title: { it: 'Crea un evento', en: 'Create an event' },
    description:
      'Crea un evento nel calendario Google. Se ci sono invitati, Google manda loro un invito: serve sempre la conferma dell’utente.',
    input: z.object({
      title: z.string().min(1).max(200),
      start: DateOrTime.describe(
        'Ora locale AAAA-MM-GGThh:mm, o AAAA-MM-GG se dura tutto il giorno',
      ),
      end: DateOrTime.describe('Come start. Per un evento di un giorno intero, lo stesso giorno'),
      allDay: z.boolean().default(false),
      location: z.string().max(300).optional(),
      notes: z.string().max(4_000).optional(),
      guests: z.array(z.email()).max(30).default([]),
    }),
    risk: 'sensitive',
    riskOf: ({ guests }) => (guests.length > 0 ? 'sensitive' : 'write_external'),
    provider: 'google',
    scopes: ['google.calendar:write'],
    summarize: ({ title, start, end, guests }, locale) => {
      const invited = guests.length > 0 ? guests.join(', ') : null;
      return say(
        locale,
        `Creare l'evento "${title}" dal ${showTime(start)} al ${showTime(end)}${invited ? ` e invitare ${invited}` : ''}`,
        `Create the event "${title}" from ${showTime(start)} to ${showTime(end)}${invited ? ` and invite ${invited}` : ''}`,
      );
    },
    execute: async (input, { services, userId, timezone, signal }) => {
      const google = await services.integrations.google(userId);
      const start = parseUserTime(input.start, timezone);
      const end = parseUserTime(input.end, timezone);
      if (input.allDay ? end < start : end <= start) {
        throw new AppError('validation_error', "La fine dell'evento deve essere dopo l'inizio");
      }
      const event = await google.json(eventsUrl(google), EventSchema, {
        method: 'POST',
        query: { sendUpdates: input.guests.length > 0 ? 'all' : 'none' },
        body: {
          summary: input.title,
          location: input.location,
          description: input.notes,
          attendees: input.guests.map((email) => ({ email })),
          ...(input.allDay
            ? {
                // Google does not include the last day.
                start: { date: dayOf(start, timezone) },
                end: { date: dayAfter(dayOf(end, timezone)) },
              }
            : {
                start: { dateTime: start.toISOString(), timeZone: timezone },
                end: { dateTime: end.toISOString(), timeZone: timezone },
              }),
        },
        signal,
      });
      return { content: { id: event.id, title: input.title, link: event.htmlLink } };
    },
  }),

  tool({
    name: 'calendar_delete_event',
    title: { it: 'Elimina un evento', en: 'Delete an event' },
    description:
      'Elimina un evento dal calendario Google. Id e titolo vengono da calendar_list_events.',
    input: z.object({
      id: z.string().regex(/^[\w-]{3,1024}$/),
      title: z.string().min(1).max(500).describe("Titolo esatto dell'evento"),
    }),
    risk: 'sensitive',
    provider: 'google',
    scopes: ['google.calendar:write'],
    summarize: ({ title }, locale) =>
      say(locale, `Eliminare l'evento "${title}"`, `Delete the event "${title}"`),
    execute: async ({ id, title }, { services, userId, signal }) => {
      const google = await services.integrations.google(userId);
      const url = `${eventsUrl(google)}/${encodeURIComponent(id)}`;
      const event = await google.json(url, EventSchema, { signal });
      if (event.summary !== title) {
        throw new AppError('conflict', `L'evento con questo id si chiama "${event.summary}"`);
      }
      await google.run(url, { method: 'DELETE', query: { sendUpdates: 'none' }, signal });
      return { content: { deleted: title } };
    },
  }),
];

function dayAfter(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

// Gmail ---------------------------------------------------------------------------------------------------

const HeaderSchema = z.object({ name: z.string(), value: z.string() });
const PartSchema = z.object({
  mimeType: z.string().default(''),
  filename: z.string().default(''),
  headers: z.array(HeaderSchema).default([]),
  body: z.object({ data: z.string().optional() }).default({}),
  get parts() {
    return z.array(PartSchema).optional();
  },
});
type Part = z.infer<typeof PartSchema>;

const MessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  snippet: z.string().default(''),
  labelIds: z.array(z.string()).default([]),
  payload: PartSchema.optional(),
});
type GmailMessage = z.infer<typeof MessageSchema>;

const GmailId = z.string().regex(/^[\w-]{5,100}$/);
const messagesUrl = (google: GoogleClient) => `${google.urls.gmail}/users/me/messages`;

function header(message: GmailMessage, name: string): string {
  const found = message.payload?.headers.find(
    (candidate) => candidate.name.toLowerCase() === name.toLowerCase(),
  );
  return found?.value ?? '';
}

function flatten(part: Part): Part[] {
  return [part, ...(part.parts ?? []).flatMap(flatten)];
}

async function bodyOf(
  message: GmailMessage,
  services: ToolServices,
  signal: AbortSignal,
): Promise<string> {
  const parts = message.payload ? flatten(message.payload) : [];
  const content = (type: string) =>
    parts
      .filter((part) => part.mimeType === type && !part.filename && part.body.data)
      .map((part) => Buffer.from(part.body.data ?? '', 'base64url').toString('utf8'))
      .join('\n');
  const plain = content('text/plain').trim();
  if (plain) return plain;
  const html = content('text/html');
  if (!html) return message.snippet;
  const { text } = await services.isolated.extractText('html', Buffer.from(html), { signal });
  return text;
}

export const emailTools = [
  tool({
    name: 'email_search',
    title: { it: 'Cerca nelle email', en: 'Search email' },
    description:
      'Cerca in Gmail con la sintassi di ricerca di Gmail (from:, subject:, newer_than:7d, is:unread...). Restituisce le anteprime: per il testo completo usa email_read.',
    input: z.object({
      query: z.string().max(500).describe('Ricerca Gmail, vuota per le più recenti'),
      limit: z.number().int().min(1).max(20).default(10),
    }),
    risk: 'read_external',
    provider: 'google',
    scopes: ['google.gmail:read'],
    untrustedOutput: true,
    summarize: ({ query }, locale) =>
      say(
        locale,
        query ? `Cercare nelle email "${query}"` : 'Leggere le ultime email',
        query ? `Search email for "${query}"` : 'Read the latest email',
      ),
    execute: async ({ query, limit }, { services, userId, signal }) => {
      const google = await services.integrations.google(userId);
      const { messages } = await google.json(
        messagesUrl(google),
        z.object({ messages: z.array(z.object({ id: z.string() })).default([]) }),
        { query: { q: query || undefined, maxResults: limit }, signal },
      );
      const details = await Promise.all(
        messages.map(({ id }) =>
          google.json(`${messagesUrl(google)}/${id}`, MessageSchema, {
            query: { format: 'metadata', metadataHeaders: ['From', 'To', 'Subject', 'Date'] },
            signal,
          }),
        ),
      );
      return {
        content: details.map((message) => ({
          id: message.id,
          from: header(message, 'From'),
          to: header(message, 'To'),
          subject: header(message, 'Subject'),
          date: header(message, 'Date'),
          unread: message.labelIds.includes('UNREAD'),
          preview: message.snippet,
        })),
        source: 'Gmail',
      };
    },
  }),

  tool({
    name: 'email_read',
    title: { it: "Leggi un'email", en: 'Read an email' },
    description: "Legge il testo completo di un'email trovata con email_search.",
    input: z.object({ id: GmailId }),
    risk: 'read_external',
    provider: 'google',
    scopes: ['google.gmail:read'],
    untrustedOutput: true,
    summarize: (_input, locale) => say(locale, "Leggere un'email", 'Read an email'),
    execute: async ({ id }, { services, userId, signal }) => {
      const google = await services.integrations.google(userId);
      const message = await google.json(`${messagesUrl(google)}/${id}`, MessageSchema, {
        query: { format: 'full' },
        signal,
      });
      const attachments = message.payload
        ? flatten(message.payload).flatMap((part) => (part.filename ? [part.filename] : []))
        : [];
      return {
        content: {
          from: header(message, 'From'),
          to: header(message, 'To'),
          cc: header(message, 'Cc') || undefined,
          subject: header(message, 'Subject'),
          date: header(message, 'Date'),
          attachments,
          text: truncate(await bodyOf(message, services, signal), 24_000),
        },
        source: 'Gmail',
      };
    },
  }),

  tool({
    name: 'email_send',
    title: { it: "Invia un'email", en: 'Send an email' },
    description:
      "Invia un'email dal Gmail dell'utente. Serve sempre la sua conferma: scrivi il testo definitivo, senza segnaposto. Per rispondere a un messaggio indica replyTo.",
    input: z.object({
      to: z.array(z.email()).min(1).max(20),
      cc: z.array(z.email()).max(20).default([]),
      subject: z.string().min(1).max(300),
      body: z.string().min(1).max(20_000).describe('Testo semplice, firma compresa'),
      replyTo: GmailId.optional().describe("Id dell'email a cui rispondere"),
    }),
    risk: 'sensitive',
    provider: 'google',
    scopes: ['google.gmail:send'],
    summarize: ({ to, cc, subject }, locale) => {
      const recipients = [...to, ...cc].join(', ');
      return say(
        locale,
        `Inviare un'email a ${recipients} con oggetto "${subject}"`,
        `Send an email to ${recipients} with subject "${subject}"`,
      );
    },
    execute: async (input, { services, userId, signal }) => {
      const google = await services.integrations.google(userId);
      let thread: { id: string; messageId: string; references: string } | null = null;
      if (input.replyTo) {
        const original = await google.json(
          `${messagesUrl(google)}/${input.replyTo}`,
          MessageSchema,
          {
            query: { format: 'metadata', metadataHeaders: ['Message-ID', 'References'] },
            signal,
          },
        );
        const messageId = header(original, 'Message-ID');
        thread = {
          id: original.threadId,
          messageId,
          references: `${header(original, 'References')} ${messageId}`.trim(),
        };
      }
      const raw = await new MailComposer({
        to: input.to,
        cc: input.cc,
        subject: input.subject,
        text: input.body,
        ...(thread ? { inReplyTo: thread.messageId, references: thread.references } : {}),
      })
        .compile()
        .build();
      const sent = await google.json(`${messagesUrl(google)}/send`, z.object({ id: z.string() }), {
        method: 'POST',
        body: { raw: raw.toString('base64url'), ...(thread ? { threadId: thread.id } : {}) },
        signal,
      });
      return { content: { sent: true, id: sent.id, to: input.to, subject: input.subject } };
    },
  }),
];

// Contacts ----------------------------------------------------------------------------------------------

const PersonSchema = z.object({
  names: z.array(z.object({ displayName: z.string().default('') })).default([]),
  emailAddresses: z.array(z.object({ value: z.string().default('') })).default([]),
  phoneNumbers: z.array(z.object({ value: z.string().default('') })).default([]),
});

export const contactTools = [
  tool({
    name: 'contacts_search',
    title: { it: 'Cerca nei contatti Google', en: 'Search Google Contacts' },
    description: "Cerca nome, email e telefono nei Contatti Google dell'utente.",
    input: z.object({ query: z.string().min(1).max(100) }),
    risk: 'read_external',
    provider: 'google',
    scopes: ['google.contacts:read'],
    summarize: ({ query }, locale) =>
      say(locale, `Cercare "${query}" nei contatti`, `Search contacts for "${query}"`),
    execute: async ({ query }, { services, userId, signal }) => {
      const google = await services.integrations.google(userId);
      const search = (text: string) =>
        google.json(
          `${google.urls.people}/people:searchContacts`,
          z.object({ results: z.array(z.object({ person: PersonSchema })).default([]) }),
          {
            query: { query: text, readMask: 'names,emailAddresses,phoneNumbers', pageSize: 15 },
            signal,
          },
        );
      // Google asks for an empty search first, to refresh its index.
      await search('');
      const { results } = await search(query);
      return {
        content: results.map(({ person }) => ({
          name: person.names[0]?.displayName ?? '',
          emails: person.emailAddresses.map(({ value }) => value),
          phones: person.phoneNumbers.map(({ value }) => value),
        })),
      };
    },
  }),
];

// Drive ----------------------------------------------------------------------------------------------------

const FileSchema = z.object({
  id: z.string(),
  name: z.string(),
  mimeType: z.string().default(''),
  modifiedTime: z.string().optional(),
  webViewLink: z.string().optional(),
  size: z.coerce.number().optional(),
});
const FILE_FIELDS = 'id,name,mimeType,modifiedTime,webViewLink,size';

const EXPORT_AS: Record<string, string> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.presentation': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
};
const PAGE_CHARS = 24_000;

export const driveTools = [
  tool({
    name: 'drive_search',
    title: { it: 'Cerca in Google Drive', en: 'Search Google Drive' },
    description: 'Cerca file in Google Drive per nome o contenuto. Per leggerli usa drive_read.',
    input: z.object({ query: z.string().min(1).max(200) }),
    risk: 'read_external',
    provider: 'google',
    scopes: ['google.drive:read'],
    untrustedOutput: true,
    summarize: ({ query }, locale) =>
      say(locale, `Cercare "${query}" in Google Drive`, `Search Google Drive for "${query}"`),
    execute: async ({ query }, { services, userId, timezone, signal }) => {
      const google = await services.integrations.google(userId);
      const quoted = query.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const { files } = await google.json(
        `${google.urls.drive}/files`,
        z.object({ files: z.array(FileSchema).default([]) }),
        {
          query: {
            q: `(name contains '${quoted}' or fullText contains '${quoted}') and trashed = false`,
            fields: `files(${FILE_FIELDS})`,
            pageSize: 20,
          },
          signal,
        },
      );
      return {
        content: files.map((file) => ({
          id: file.id,
          name: file.name,
          type: file.mimeType,
          modified: file.modifiedTime && formatLocal(new Date(file.modifiedTime), timezone),
          link: file.webViewLink,
        })),
        source: 'Google Drive',
      };
    },
  }),

  tool({
    name: 'drive_read',
    title: { it: 'Leggi un file di Drive', en: 'Read a Drive file' },
    description:
      'Legge il testo di un file di Google Drive: documenti Google, fogli, presentazioni, PDF, DOCX e testi. Se la risposta indica nextOffset, richiama con quell’offset per il seguito.',
    input: z.object({
      id: z.string().regex(/^[\w-]{5,200}$/),
      offset: z.number().int().min(0).default(0),
    }),
    risk: 'read_external',
    provider: 'google',
    scopes: ['google.drive:read'],
    untrustedOutput: true,
    timeoutMs: 90_000,
    summarize: (_input, locale) =>
      say(locale, 'Leggere un file di Google Drive', 'Read a Google Drive file'),
    execute: async ({ id, offset }, { services, userId, signal }) => {
      const google = await services.integrations.google(userId);
      const url = `${google.urls.drive}/files/${id}`;
      const file = await google.json(url, FileSchema, { query: { fields: FILE_FIELDS }, signal });
      const exportAs = EXPORT_AS[file.mimeType];
      let text: string;
      if (exportAs) {
        const data = await google.download(`${url}/export`, {
          query: { mimeType: exportAs },
          signal,
        });
        text = Buffer.from(data).toString('utf8');
      } else {
        const data = await google.download(url, { query: { alt: 'media' }, signal });
        const format = detectFormat(file.name, file.mimeType, data);
        if (!format) {
          throw new AppError('unsupported_media_type', `Non posso leggere file ${file.mimeType}`);
        }
        text =
          format === 'text'
            ? decodeText(data)
            : (await services.isolated.extractText(format, data, { signal })).text;
      }
      const end = offset + PAGE_CHARS;
      return {
        content: {
          name: file.name,
          text: text.slice(offset, end),
          nextOffset: end < text.length ? end : undefined,
        },
        source: `Google Drive: ${file.name}`,
      };
    },
  }),
];
