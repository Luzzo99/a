import { AppError } from '@jarvis/shared';
import {
  API,
  DEVICE_COMMANDS,
  type DeviceCommand,
  type DeviceCommandArgs,
  type DeviceCommandKind,
  type DeviceCommandResult,
  type Scope,
} from '@jarvis/types';
import * as Calendar from 'expo-calendar';
import { Contact, ContactField, getPermissionsAsync, requestPermissionsAsync } from 'expo-contacts';
import { t } from '@/i18n';
import { onReconnect, onUserEvent } from './events';
import { refresh } from './query';
import { api } from './session';

type Handlers = {
  [K in DeviceCommandKind]: (args: DeviceCommandArgs<K>) => Promise<DeviceCommandResult<K>>;
};

/** What the server can ask to this phone. The system permission is checked again every time. */
const HANDLERS: Handlers = {
  async 'calendar.list_events'({ from, to }) {
    await requireCalendar();
    const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
    if (calendars.length === 0) return { events: [] };
    const titles = new Map(calendars.map((calendar) => [calendar.id, calendar.title]));
    const events = await Calendar.listEvents(calendars, new Date(from), new Date(to));
    return {
      events: events
        .map((event) => ({
          title: event.title ?? '',
          start: new Date(event.startDate).toISOString(),
          end: new Date(event.endDate).toISOString(),
          allDay: event.allDay ?? false,
          location: event.location ?? '',
          calendar: titles.get(event.calendarId ?? '') ?? '',
        }))
        .sort((a, b) => a.start.localeCompare(b.start))
        .slice(0, 200),
    };
  },
  async 'calendar.create_event'({ title, start, end, allDay, location, notes }) {
    await requireCalendar();
    const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
    const calendar =
      calendars.find((item) => item.isPrimary && item.allowsModifications) ??
      calendars.find((item) => item.allowsModifications);
    if (!calendar) throw new AppError('not_found', t('integrations.device.noCalendar'));
    await calendar.createEvent({
      title,
      startDate: new Date(start),
      endDate: new Date(end),
      allDay,
      location,
      notes,
    });
    return { calendar: calendar.title };
  },
  async 'contacts.search'({ query }) {
    if (!(await getPermissionsAsync()).granted) {
      throw new AppError('forbidden', t('integrations.device.noContacts'));
    }
    const found = await Contact.getAllDetails(
      [ContactField.FULL_NAME, ContactField.PHONES, ContactField.EMAILS],
      { name: query, limit: 50 },
    );
    return {
      contacts: found.map((contact) => ({
        name: contact.fullName ?? '',
        phones: (contact.phones ?? []).flatMap(({ number }) => number ?? []).slice(0, 20),
        emails: (contact.emails ?? []).flatMap(({ address }) => address ?? []).slice(0, 20),
      })),
    };
  },
};

async function requireCalendar(): Promise<void> {
  if ((await Calendar.getCalendarPermissions()).granted) return;
  throw new AppError('forbidden', t('integrations.device.noCalendarAccess'));
}

/** Asks the system for the permissions, then tells the server which ones it may count on. */
export async function allowDevice(scopes: Scope[]): Promise<boolean> {
  const allowed: Scope[] = [];
  const calendar = scopes.filter((scope) => scope.startsWith('device.calendar:'));
  if (calendar.length > 0 && (await Calendar.requestCalendarPermissions()).granted) {
    allowed.push(...calendar);
  }
  if (scopes.includes('device.contacts:read') && (await requestPermissionsAsync()).granted) {
    allowed.push('device.contacts:read');
  }
  if (allowed.length === 0) throw new AppError('forbidden', t('integrations.device.refused'));
  await api.call(API.connectDevice, { body: { scopes: allowed } });
  refresh(API.listIntegrations, API.listPermissions, API.listTools);
  return true;
}

const handled = new Set<string>();

async function run(command: DeviceCommand): Promise<void> {
  // The same command can arrive both as an event and in the list read at the opening.
  if (handled.has(command.id) || Date.parse(command.expiresAt) < Date.now()) return;
  handled.add(command.id);
  const { kind } = command;
  const params = { id: command.id };
  try {
    const args = DEVICE_COMMANDS[kind].args.parse(command.args);
    const result = await (HANDLERS[kind] as (args: unknown) => Promise<unknown>)(args);
    await api.call(API.completeDeviceCommand, { params, body: { status: 'completed', result } });
  } catch (error) {
    const reason = error instanceof AppError ? error.message : t('errors.unknown');
    await api
      .call(API.completeDeviceCommand, { params, body: { status: 'failed', error: reason } })
      .catch(() => undefined);
  }
}

/** Runs what the server is waiting for, and could not say while the app was away. */
export async function runDeviceCommands(): Promise<void> {
  const pending = await api.call(API.listDeviceCommands).catch(() => null);
  for (const command of pending?.items ?? []) await run(command);
}

onUserEvent((event) => {
  if (event.type === 'device.command') void run(event.command);
});
onReconnect(() => void runDeviceCommands());
