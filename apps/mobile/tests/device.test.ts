import { API, DEVICE_COMMANDS, type DeviceCommand } from '@jarvis/types';
import { i18n } from '@/i18n';
import { allowDevice, runDeviceCommands } from '@/services/device-bridge';
import { followUserEvents } from '@/services/events';
import { api } from '@/services/session';
import { phone } from './fakes/phone-data';
import { signIn } from './support';

let count = 0;
const command = (
  kind: DeviceCommand['kind'],
  args: Record<string, unknown>,
  seconds = 45,
): DeviceCommand => {
  count += 1;
  return {
    id: `5d1a3f9e-6c0b-4b3e-9a55-${String(count).padStart(12, '0')}`,
    kind,
    args,
    expiresAt: new Date(Date.now() + seconds * 1_000).toISOString(),
  };
};
const day = (hour: number) => new Date(Date.UTC(2026, 4, 12, hour));
const event = (title: string, hour: number, calendar: string) => ({
  title,
  startDate: day(hour),
  endDate: day(hour + 1),
  calendarId: `id of ${calendar}`,
});

/** Runs the commands and returns what the phone answered. */
async function answers(...items: DeviceCommand[]) {
  server.on(API.listDeviceCommands, { items });
  await runDeviceCommands();
  return server.received(API.completeDeviceCommand).map(({ body }) => body);
}

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  phone.reset();
  server.reset();
  server.on(API.completeDeviceCommand);
});

describe('the calendar of the phone', () => {
  const range = { from: day(0).toISOString(), to: day(23).toISOString() };

  it('is read in order of time, in the form the server expects', async () => {
    phone.addCalendar('Lavoro');
    phone.addCalendar('Casa');
    phone.events.push(event('Dentista', 15, 'Casa'), event('Riunione', 9, 'Lavoro'));
    const [answer] = await answers(command('calendar.list_events', range));
    expect(answer?.status).toBe('completed');
    const { events } = DEVICE_COMMANDS['calendar.list_events'].result.parse(
      (answer as { result: unknown }).result,
    );
    expect(events).toEqual([
      expect.objectContaining({
        title: 'Riunione',
        calendar: 'Lavoro',
        start: '2026-05-12T09:00:00.000Z',
        end: '2026-05-12T10:00:00.000Z',
        allDay: false,
      }),
      expect.objectContaining({ title: 'Dentista', calendar: 'Casa' }),
    ]);
  });

  it('receives a new event in the main calendar that can be changed', async () => {
    const args = {
      title: 'Cena',
      start: day(20).toISOString(),
      end: day(22).toISOString(),
      allDay: false,
      location: 'Da Anna',
      notes: '',
    };
    phone.addCalendar('Festività', { isPrimary: true, allowsModifications: false });
    phone.addCalendar('Abbonamenti', { allowsModifications: false });
    phone.addCalendar('Personale');
    const answer = await answers(command('calendar.create_event', args));
    expect(answer).toEqual([{ status: 'completed', result: { calendar: 'Personale' } }]);
    expect(phone.created).toEqual([
      {
        calendar: 'Personale',
        event: expect.objectContaining({ title: 'Cena', startDate: day(20), endDate: day(22) }),
      },
    ]);
  });

  it('is not touched without the permission of the system, even if it was given before', async () => {
    phone.calendarAllowed = false;
    phone.addCalendar('Casa');
    const [answer] = await answers(command('calendar.list_events', range));
    expect(answer).toMatchObject({ status: 'failed', error: expect.stringMatching(/calendario/i) });
  });
});

describe('the contacts of the phone', () => {
  it('are searched by the system, never read all', async () => {
    phone.contacts.push(
      {
        fullName: 'Marco Rossi',
        phones: [{ number: '+39 333 1234567' }, {}],
        emails: [{ address: 'marco@example.com' }],
      },
      {},
    );
    const [answer] = await answers(command('contacts.search', { query: 'Marco' }));
    expect(phone.searches).toEqual([{ name: 'Marco', limit: 50 }]);
    expect(answer).toEqual({
      status: 'completed',
      result: {
        contacts: [
          { name: 'Marco Rossi', phones: ['+39 333 1234567'], emails: ['marco@example.com'] },
          { name: '', phones: [], emails: [] },
        ],
      },
    });
  });

  it('are not touched without the permission of the system', async () => {
    phone.contactsAllowed = false;
    const [answer] = await answers(command('contacts.search', { query: 'Marco' }));
    expect(answer?.status).toBe('failed');
    expect(phone.searches).toEqual([]);
  });
});

describe('a command', () => {
  it('runs once, even if it arrives twice, and never when it has expired', async () => {
    phone.contacts.push({ fullName: 'Marco' });
    const valid = command('contacts.search', { query: 'Marco' });
    const late = command('contacts.search', { query: 'Marco' }, -1);
    expect(await answers(valid, valid, late)).toHaveLength(1);
    expect(phone.searches).toHaveLength(1);
  });

  it('that could not arrive is looked for at each new connection', async () => {
    jest.useFakeTimers();
    let lose = () => {};
    const stream = jest
      .spyOn(api, 'stream')
      .mockImplementation(() => new Promise((resolve) => (lose = resolve)));
    const stop = followUserEvents();
    lose();
    server.on(API.listDeviceCommands, { items: [command('contacts.search', { query: 'Marco' })] });
    await jest.advanceTimersByTimeAsync(1_100);
    expect(phone.searches).toHaveLength(1);
    stop();
    stream.mockRestore();
    jest.useRealTimers();
  });

  it('with unexpected arguments does nothing', async () => {
    const [answer] = await answers(command('contacts.search', { name: 'Marco' }));
    expect(answer?.status).toBe('failed');
    expect(phone.searches).toEqual([]);
  });
});

describe('the permissions', () => {
  it('reach the server only as the user gave them to the phone', async () => {
    server.on(API.connectDevice);
    phone.contactsAllowed = false;
    const calendar = ['device.calendar:read', 'device.calendar:write'] as const;
    await allowDevice([...calendar]);
    expect(server.received(API.connectDevice).map(({ body }) => body)).toEqual([
      { scopes: calendar },
    ]);
    phone.answer = false;
    await expect(allowDevice(['device.contacts:read'])).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(server.received(API.connectDevice)).toHaveLength(1);
  });
});
