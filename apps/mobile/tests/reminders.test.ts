import { API, type UpcomingReminder } from '@jarvis/types';
import { Platform } from 'react-native';
import { pushState, registerPush, setBadge } from '@/services/push';
import { refresh } from '@/services/query';
import { makeExact, syncReminders } from '@/services/reminders';
import { saidAlready } from '@/services/said';
import { endSession } from '@/services/session';
import { system } from './fakes/notifications';
import { capabilities, settle, signIn } from './support';

jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-application', () => ({
  getIosPushNotificationServiceEnvironmentAsync: async () => 'development',
}));

const PLANTS = '5d1a3f9e-6c0b-4b3e-9a55-000000000001';
const PILLS = '5d1a3f9e-6c0b-4b3e-9a55-000000000002';
const reminder = (id: string, hours: number, message = 'È ora'): UpcomingReminder => ({
  kind: 'reminder',
  id,
  title: id === PLANTS ? 'Piante' : 'Pillola',
  message,
  at: new Date(Date.now() + hours * 3_600_000).toISOString(),
  day: '2026-05-31',
});
const reaching = (ios: boolean, android: boolean) => ({
  ...capabilities,
  push: { ios, android, web: null },
});
const waiting = () =>
  [...system.scheduled.values()].map(({ content, trigger }) => [
    content.title,
    trigger.date?.toISOString(),
  ]);

let upcoming: UpcomingReminder[];
beforeEach(async () => {
  await endSession();
  await settle();
  system.reset();
  server.reset();
  system.granted = true;
  upcoming = [reminder(PLANTS, 2), reminder(PILLS, 5)];
  server
    .on(API.getCapabilities, reaching(false, false))
    .on(API.registerPushDevice)
    .on(API.listUpcomingReminders, () => ({ items: upcoming }));
  await signIn();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('a phone the server cannot reach', () => {
  it('rings by itself at the time of each reminder', async () => {
    await syncReminders();
    expect(waiting()).toEqual(upcoming.map(({ title, at }) => [title, at]));
    expect([...system.scheduled.values()][0]).toMatchObject({
      content: { body: 'È ora', data: { screen: 'automations', id: PLANTS } },
      trigger: { channelId: 'default' },
    });
    expect(await pushState()).toBe('reminders');
    expect(server.received(API.registerPushDevice)).toEqual([]);
  });

  it('opens the day of an appointment and of the summary, which can come at the same time', async () => {
    const at = reminder(PLANTS, 2).at;
    upcoming = (['reminder', 'appointment', 'briefing'] as const).map((kind) => ({
      ...reminder(PLANTS, 2),
      kind,
      at,
    }));
    await syncReminders();
    expect([...system.scheduled.values()].map(({ content }) => content.data)).toEqual(
      ['automations', 'agenda', 'agenda'].map((screen) =>
        expect.objectContaining({ screen, id: PLANTS, day: '2026-05-31' }),
      ),
    );
  });

  it('follows the changes: what is new, what moves and what is gone', async () => {
    await syncReminders();
    const kept = [...system.scheduled.values()][1];
    upcoming = [reminder(PLANTS, 3), upcoming[1]!, reminder(PLANTS, 27)];
    await syncReminders();
    expect(waiting().sort()).toEqual(upcoming.map(({ title, at }) => [title, at]).sort());
    // One that is still right is not touched.
    expect([...system.scheduled.values()]).toContain(kept);

    upcoming = [{ ...upcoming[1]!, message: 'Dopo cena' }];
    await syncReminders();
    expect([...system.scheduled.values()].map(({ content }) => content.body)).toEqual([
      'Dopo cena',
    ]);
  });

  it('keeps the reminders it has when the network is missing', async () => {
    await syncReminders();
    server.offline = true;
    await expect(syncReminders()).rejects.toBeTruthy();
    expect(waiting()).toHaveLength(2);
  });

  it.each([
    ['an automation', API.listAutomations],
    ['an appointment', API.getAgenda],
  ])('reads them again when JARVIS or the user changes %s', async (_, changed) => {
    jest.useFakeTimers();
    refresh(changed);
    refresh(changed);
    expect(server.received(API.listUpcomingReminders)).toEqual([]);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(server.received(API.listUpcomingReminders)).toHaveLength(1);
    expect(waiting()).toHaveLength(2);
  });

  it('forgets them when the user leaves, together with what is still on the screen', async () => {
    await syncReminders();
    setBadge(3);
    system.shown = 3;
    await endSession();
    await settle();
    expect(system).toMatchObject({ badge: 0, shown: 0 });
    expect(waiting()).toEqual([]);
  });

  it('prepares them again once it may ring at the exact minute', async () => {
    system.exact = false;
    await syncReminders();
    const [first] = system.scheduled.keys();
    await makeExact();
    await syncReminders();
    expect(waiting()).toHaveLength(2);
    expect([...system.scheduled.keys()]).not.toContain(first);
  });

  it('rings with JARVIS open too, unless the server has just said the same', async () => {
    jest.useFakeTimers();
    await syncReminders();
    const [plants, pills] = system.scheduled.values();
    const ring = (request: typeof plants) => system.handler?.({ request: request! });
    expect(await ring(plants)).toMatchObject({ shouldShowBanner: true, shouldPlaySound: true });
    expect(saidAlready(PLANTS, 'server')).toBe(true);

    expect(saidAlready(PILLS, 'server')).toBe(false);
    expect(await ring(pills)).toMatchObject({ shouldShowBanner: false, shouldPlaySound: false });
    // The next day it is another reminder.
    jest.setSystemTime(Date.now() + 24 * 3_600_000);
    expect(await ring(pills)).toMatchObject({ shouldShowBanner: true, shouldPlaySound: true });
  });

  it('rings when JARVIS opens for what Android has not said yet', async () => {
    jest.useFakeTimers();
    upcoming = [reminder(PLANTS, 0.01), reminder(PILLS, 0.02), reminder(PLANTS, 24)];
    await syncReminders();
    const [plants, , tomorrow] = upcoming;
    jest.setSystemTime(Date.now() + 120_000);
    // It has already appeared inside the app.
    saidAlready(PILLS, 'server');
    upcoming = [tomorrow!];
    await syncReminders();
    await syncReminders();
    expect(system.rung).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({
          title: 'Piante',
          body: 'È ora',
          data: {
            screen: 'automations',
            id: PLANTS,
            at: plants!.at,
            day: '2026-05-31',
            onPhone: 'true',
          },
        }),
        trigger: { channelId: 'default' },
      }),
    ]);
    expect(waiting()).toEqual([['Piante', tomorrow!.at]]);
  });
});

describe('a phone the server can reach', () => {
  const ios = Platform.OS === 'ios';
  beforeEach(() => {
    server.on(API.getCapabilities, reaching(ios, !ios));
  });

  it('gives its address and lets the server do the rest', async () => {
    system.scheduled.set('reminder:exact:old', {
      identifier: 'reminder:exact:old',
      content: { title: 'Vecchio', body: '', data: {} },
      trigger: { type: 'date', date: new Date(), channelId: 'default' },
    });
    await syncReminders();
    expect(server.received(API.registerPushDevice)[0]?.body).toMatchObject({
      provider: ios ? 'apns' : 'fcm',
      token: 'address-of-this-phone',
    });
    expect(await pushState()).toBe('on');
    // Otherwise it would ring twice.
    expect(waiting()).toEqual([]);
    expect(system.rung).toEqual([]);
  });

  it('rings by itself when the app was built without the files of Apple or Google', async () => {
    system.address = null;
    await syncReminders();
    expect(await pushState()).toBe('reminders');
    expect(waiting()).toHaveLength(2);
  });
});

it('a server that reaches only the other kind of phone changes nothing', async () => {
  server.on(API.getCapabilities, reaching(Platform.OS !== 'ios', Platform.OS === 'ios'));
  await syncReminders();
  expect(await pushState()).toBe('reminders');
});

describe('the permission for the notifications', () => {
  it('is asked only when the user wants them', async () => {
    system.granted = false;
    await syncReminders();
    expect(await registerPush({ ask: false })).toBe('off');
    expect(waiting()).toEqual([]);
    expect(await registerPush({ ask: true })).toBe('reminders');
    // Android shows nothing without a channel.
    expect(system.channels.includes('default')).toBe(Platform.OS === 'android');
  });

  it('once refused can be given only in the settings of the phone', async () => {
    Object.assign(system, { granted: false, answer: false });
    expect(await registerPush({ ask: true })).toBe('blocked');
    await syncReminders();
    expect(waiting()).toEqual([]);
  });
});
