import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS, type NotificationKind } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  PushMessage,
  PushOutcome,
  PushSender,
  PushTarget,
} from '../../src/notifications/push';
import { Harness, PASSWORD, type TestUser } from '../support/harness';

class FakeSender implements PushSender {
  sent: { target: PushTarget; message: PushMessage }[] = [];
  outcomes: (PushOutcome | Error)[] = [];

  async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
    const outcome = this.outcomes.shift() ?? 'sent';
    if (outcome instanceof Error) throw outcome;
    this.sent.push({ target, message });
    return outcome;
  }
  async close() {}
}

const apns = new FakeSender();
const fcm = new FakeSender();
let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start({ overrides: { pushSenders: { apns, fcm } } });
});
beforeEach(async () => {
  for (const sender of [apns, fcm]) Object.assign(sender, new FakeSender());
  user = await server.signUp();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

const register = (owner: TestUser, provider: 'apns' | 'fcm', token: string) =>
  owner.api.call(API.registerPushDevice, { body: { provider, token } });
const inbox = () => user.api.call(API.listNotifications, { query: {} });

let count = 0;
async function notify(kind: NotificationKind, title = 'Titolo', owner = user) {
  count += 1;
  await server.container.notifications.notify(owner.user.id, {
    kind,
    title,
    body: 'Testo',
    data: { screen: 'home' },
    dedupeKey: `prova:${count}`,
  });
  await server.idle();
}
const signIn = async () =>
  server.asUser(
    await server.client().call(API.login, {
      body: {
        email: user.user.email,
        password: PASSWORD,
        device: { name: 'Pixel', platform: 'android' },
      },
    }),
  );

describe('a notification', () => {
  it('are possible on the phones that the server says it can reach', async () => {
    const { push } = await user.api.call(API.getCapabilities);
    expect(push).toEqual({ ios: true, android: true });
  });

  it('reaches every phone of the user and waits in the app', async () => {
    const other = await signIn();
    await server.idle();
    await register(user, 'apns', 'token-iphone');
    await register(other, 'fcm', 'token-pixel');
    await notify('goal', 'Obiettivo completato');
    expect(apns.sent).toMatchObject([
      {
        target: { token: 'token-iphone', environment: 'production' },
        message: {
          title: 'Obiettivo completato',
          data: { screen: 'home', kind: 'goal', notificationId: expect.any(String) },
          urgent: false,
        },
      },
    ]);
    expect(fcm.sent).toMatchObject([{ target: { token: 'token-pixel' } }]);

    const { items, unread } = await inbox();
    expect(items.map((item) => item.title)).toContain('Obiettivo completato');
    expect(unread).toBe(items.length);
    await user.api.call(API.readNotifications, { body: { id: items[0]?.id ?? null } });
    expect((await inbox()).unread).toBe(unread - 1);
    await user.api.call(API.readNotifications, { body: { id: null } });
    expect((await inbox()).unread).toBe(0);
  });

  it('is sent again only until it gets through', async () => {
    await register(user, 'apns', 'token-iphone');
    apns.outcomes.push(new AppError('integration_error', 'Guasto'));
    await notify('reminder');
    expect(apns.sent).toHaveLength(1);
  });

  it('is held back at night, unless it is a reminder or about security', async () => {
    await register(user, 'apns', 'token-iphone');
    await user.api.call(API.updateSettings, {
      body: {
        notifications: {
          ...DEFAULT_SETTINGS.notifications,
          quietHours: { enabled: true, start: '00:00', end: '23:59' },
        },
      },
    });
    server.clock.set('2026-05-04T10:00:00Z');
    await notify('goal', 'Obiettivo');
    await notify('approval', 'Conferma');
    await notify('reminder', 'Promemoria');
    await notify('security', 'Sicurezza');
    server.clock.set(new Date().toISOString());
    expect(apns.sent.map(({ message }) => message.title)).toEqual(['Promemoria', 'Sicurezza']);
    // Nothing is lost: the others are in the app.
    expect(
      (await server.db.query('select 1 from notifications where user_id = $1', [user.user.id]))
        .rowCount,
    ).toBe(4);
  });

  it('respects the kinds the user switched off', async () => {
    await register(user, 'apns', 'token-iphone');
    await user.api.call(API.updateSettings, {
      body: { notifications: { ...DEFAULT_SETTINGS.notifications, goals: false } },
    });
    await notify('goal', 'Obiettivo');
    await notify('approval', 'Conferma');
    expect(apns.sent.map(({ message }) => message.title)).toEqual(['Conferma']);
  });
});

describe('a phone', () => {
  const devices = async () =>
    (
      await server.db.query<{ user_id: string; token: string }>(
        'select user_id, token from push_devices',
      )
    ).rows;

  it('is stored without a readable token and replaces the old registration', async () => {
    await register(user, 'apns', 'primo-token');
    await register(user, 'apns', 'secondo-token');
    const own = (await devices()).filter((device) => device.user_id === user.user.id);
    expect(own).toHaveLength(1);
    expect(own[0]?.token).not.toContain('secondo-token');
    await notify('reminder');
    expect(apns.sent.map(({ target }) => target.token)).toEqual(['secondo-token']);
  });

  it('follows the account that uses it', async () => {
    await register(user, 'apns', 'stesso-telefono');
    const next = await server.signUp();
    await register(next, 'apns', 'stesso-telefono');
    await notify('reminder', 'Per il primo');
    expect(apns.sent).toEqual([]);
    await notify('reminder', 'Per il secondo', next);
    expect(apns.sent).toHaveLength(1);
  });

  it('is forgotten when the app is gone, when it is asked and at sign out', async () => {
    const own = async () =>
      (await devices()).filter((device) => device.user_id === user.user.id).length;
    await register(user, 'fcm', 'disinstallata');
    fcm.outcomes.push('unregistered');
    await notify('reminder');
    expect(await own()).toBe(0);

    await register(user, 'fcm', 'notifiche-spente');
    await user.api.call(API.unregisterPushDevice);
    expect(await own()).toBe(0);

    await register(user, 'fcm', 'uscita-dal-conto');
    await user.api.call(API.logout);
    expect(await own()).toBe(0);
  });
});
