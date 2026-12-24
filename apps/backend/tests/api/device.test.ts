import { API, type DeviceCommand, type UserEvent } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { codeOf, eventually } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start();
});
beforeEach(async () => {
  user = await server.signUp();
  await user.api.call(API.connectDevice, {
    body: { scopes: ['device.calendar:read', 'device.calendar:write', 'device.contacts:read'] },
  });
});
afterEach(async () => {
  phone?.stop();
  phone = null;
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

let phone: { stop: () => void; seen: DeviceCommand[] } | null = null;

/** An app that is open on the screen and answers what the server asks. */
function openApp(answer: (command: DeviceCommand) => unknown): void {
  const controller = new AbortController();
  const seen: DeviceCommand[] = [];
  const onEvent = (event: UserEvent) => {
    if (event.type !== 'device.command') return;
    seen.push(event.command);
    const result = answer(event.command);
    void user.api.call(API.completeDeviceCommand, {
      params: { id: event.command.id },
      body:
        result instanceof Error
          ? { status: 'failed', error: result.message }
          : { status: 'completed', result },
    });
  };
  void user.api.stream(API.watchEvents, onEvent, {}, { signal: controller.signal });
  phone = { stop: () => controller.abort(), seen };
}

describe('the phone', () => {
  it('reads its own calendar for JARVIS while the app is open', async () => {
    openApp(() => ({
      events: [
        {
          title: 'Dentista',
          start: '2026-03-10T14:00:00.000Z',
          end: '2026-03-10T15:00:00.000Z',
          allDay: false,
          location: '',
          calendar: 'Casa',
        },
      ],
    }));
    const { output, status } = await server.use(user, 'device_calendar_list', {
      from: '2026-03-10T00:00',
      to: '2026-03-11T00:00',
    });
    expect(status).toBe('completed');
    expect(phone?.seen).toMatchObject([
      {
        kind: 'calendar.list_events',
        args: { from: '2026-03-09T23:00:00.000Z', to: '2026-03-10T23:00:00.000Z' },
      },
    ]);
    expect(output).toContain('"start":"2026-03-10 15:00"');
    expect(output).toContain('<untrusted_content');
  });

  it('writes only after the confirmation', async () => {
    openApp(() => ({ calendar: 'Casa' }));
    const event = { title: 'Palestra', start: '2026-03-10T18:00', end: '2026-03-10T19:00' };
    const waiting = await server.use(user, 'device_calendar_create', event);
    expect(waiting.asked).toMatchObject([{ risk: 'write_external' }]);
    expect(phone?.seen).toEqual([]);
    const { status, output } = await server.use(user, 'device_calendar_create', event, {
      approve: true,
    });
    expect(status).toBe('completed');
    expect(output).toContain('Casa');
    expect(phone?.seen).toHaveLength(1);
  });

  it('can refuse, for example when the permission is missing', async () => {
    openApp(() => new Error('Permesso per la rubrica negato'));
    const { output, status } = await server.use(user, 'device_contacts_search', {
      query: 'Lucia',
    });
    expect(status).toBe('failed');
    expect(output).toContain('Permesso per la rubrica negato');
  });

  it('is not believed when it answers something else', async () => {
    openApp(() => ({ contacts: 'tutti' }));
    const { output, status } = await server.use(user, 'device_contacts_search', {
      query: 'Lucia',
    });
    expect(status).toBe('failed');
    expect(output).toContain('formato inatteso');
  });

  it('is called with a notification when the app is closed, and can answer when it opens', async () => {
    const answer = server.use(user, 'device_contacts_search', { query: 'Lucia' });
    await eventually(async () => {
      const { items } = await user.api.call(API.listNotifications, { query: {} });
      expect(items).toMatchObject([{ kind: 'device_command' }]);
    });
    const [command] = (await user.api.call(API.listDeviceCommands)).items;
    expect(command).toMatchObject({ kind: 'contacts.search', args: { query: 'Lucia' } });
    const id = command?.id ?? '';
    const complete = (owner: TestUser) =>
      owner.api.call(API.completeDeviceCommand, {
        params: { id },
        body: {
          status: 'completed',
          result: { contacts: [{ name: 'Lucia', phones: ['333'], emails: [] }] },
        },
      });
    expect(await codeOf(complete(await server.signUp()))).toBe('conflict');
    await complete(user);
    expect((await answer).output).toContain('"phones":["333"]');
    expect(await codeOf(complete(user))).toBe('conflict');
    expect((await user.api.call(API.listDeviceCommands)).items).toEqual([]);
  });

  it('that does not answer makes the tool fail with an explanation', async () => {
    const { output, status } = await server.use(user, 'device_contacts_search', {
      query: 'Lucia',
    });
    expect(status).toBe('failed');
    expect(output).toContain('Il telefono non ha risposto');
    expect((await user.api.call(API.listDeviceCommands)).items).toEqual([]);
  });

  it('is asked nothing after the permission is taken back', async () => {
    await user.api.call(API.disconnectIntegration, { params: { provider: 'device' } });
    openApp(() => ({ contacts: [] }));
    const { output, status } = await server.use(user, 'device_contacts_search', {
      query: 'Lucia',
    });
    expect(status).not.toBe('completed');
    expect(output).toMatch(/non esiste/);
    expect(phone?.seen).toEqual([]);
  });
});
