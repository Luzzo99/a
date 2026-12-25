import { createECDH } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PushMessage } from '../../src/notifications/push';
import { encryptFor, readSubscription, WebPushSender } from '../../src/notifications/web-push';
import { codeOf } from '../support/errors';
import { TestClock } from '../support/harness';
import { FakeBrowser, FakePushService } from '../support/web-push';

const message: PushMessage = {
  id: 'b6d1f1a6-8f0c-4a52-9f0e-0a4e3d3f4c11',
  title: 'Promemoria',
  body: 'Chiamare Lucia',
  data: { screen: 'automations', kind: 'reminder' },
  urgent: true,
};
const contacts = { privacyUrl: null, termsUrl: null, supportEmail: null };
const config = {
  jwtSecret: new TextEncoder().encode('un segreto lungo abbastanza per le prove'),
  publicUrl: 'https://jarvis.example.com',
  contacts,
};
const environment = 'production' as const;

it('encrypts as in the example of the standard', () => {
  const pair = createECDH('prime256v1');
  pair.setPrivateKey('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url');
  const keys = {
    p256dh:
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  };
  const salt = Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url');
  // https://www.rfc-editor.org/rfc/rfc8291#section-5
  expect(
    encryptFor(keys, 'When I grow up, I want to be a watermelon', salt, pair).toString('base64url'),
  ).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6Tlz' +
      'AC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

describe('a browser', () => {
  let service: FakePushService;
  let clock: TestClock;
  let sender: WebPushSender;
  const browser = new FakeBrowser();
  const target = { token: browser.subscription, environment };
  beforeEach(() => {
    service = new FakePushService();
    clock = new TestClock();
    sender = new WebPushSender({ config, fetcher: service, clock: clock.now });
  });

  it('receives what only it can read, signed by this server', async () => {
    expect(await sender.send(target, message)).toBe('sent');
    const [delivery] = service.received;
    expect(delivery).toMatchObject({
      url: browser.endpoint,
      headers: {
        'content-encoding': 'aes128gcm',
        ttl: '86400',
        urgency: 'high',
        topic: 'b6d1f1a68f0c4a529f0e0a4e3d3f4c11',
      },
    });
    const { id, title, body, data } = message;
    expect(browser.read(delivery!.body)).toEqual({ id, title, body, data });
    const { key, claims } = await service.signerOf(delivery!);
    expect(key).toBe(sender.publicKey);
    expect(claims).toMatchObject({
      aud: 'https://web.push.apple.com',
      sub: 'https://jarvis.example.com',
    });
    // Apple refuses what lasts more than a day.
    expect(claims.exp! * 1000 - Date.now()).toBeLessThan(24 * 3_600_000);
  });

  it('always knows this server by the same key, and another one by another', () => {
    const other = {
      ...config,
      jwtSecret: new TextEncoder().encode('il segreto di un altro server'),
    };
    const again = new WebPushSender({ config, fetcher: service, clock: clock.now });
    expect(again.publicKey).toBe(sender.publicKey);
    expect(
      new WebPushSender({ config: other, fetcher: service, clock: clock.now }).publicKey,
    ).not.toBe(sender.publicKey);
  });

  it('gets a signature renewed in time, that says who to write to', async () => {
    const supported = { ...config, contacts: { ...contacts, supportEmail: 'aiuto@example.com' } };
    sender = new WebPushSender({ config: supported, fetcher: service, clock: clock.now });
    await sender.send(target, message);
    await sender.send(target, message);
    clock.advance(7 * 3_600_000);
    await sender.send(target, message);
    const [first, second, third] = service.received.map(({ headers }) => headers.authorization);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect((await service.signerOf(service.received[0]!)).claims.sub).toBe(
      'mailto:aiuto@example.com',
    );
  });

  it('gets a long message cut, because the services refuse more than 4 KB', async () => {
    await sender.send(target, { ...message, title: '😀'.repeat(100), body: '😀'.repeat(4_000) });
    const [delivery] = service.received;
    expect(delivery!.body.length).toBeLessThan(4_096);
    expect(browser.read(delivery!.body)).toMatchObject({ body: expect.stringMatching(/…$/) });
  });

  it.each([
    [404, 'unregistered'],
    [410, 'unregistered'],
    [400, 'rejected'],
    [413, 'rejected'],
  ])('whose service answers %s is %s', async (status, outcome) => {
    service.statuses.push(status);
    expect(await sender.send(target, message)).toBe(outcome);
  });

  it('is tried again later when its service is in trouble', async () => {
    for (const status of [429, 503]) {
      service.statuses.push(status);
      expect(await codeOf(sender.send(target, message))).toBe('integration_error');
    }
  });
});

describe('the address of a browser', () => {
  const { keys } = JSON.parse(new FakeBrowser().subscription) as {
    keys: { p256dh: string; auth: string };
  };
  const written = (endpoint: string, change: object = {}) =>
    JSON.stringify({ endpoint, keys: { ...keys, ...change } });

  it.each([
    'https://web.push.apple.com/QKZ',
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAA',
    'https://db5p.notify.windows.com/w/?token=BQY',
  ])('may be %s', (endpoint) => {
    expect(readSubscription(written(endpoint)).endpoint).toBe(endpoint);
  });

  it.each([
    ['of somebody else', written('https://example.com/push')],
    ['that only looks like one', written('https://web.push.apple.com.example.com/')],
    ['of this network', written('https://192.168.1.10/')],
    ['without encryption', written('http://web.push.apple.com/QKZ')],
    ['with a wrong key', written('https://web.push.apple.com/QKZ', { p256dh: 'abc' })],
    ['with a wrong secret', written('https://web.push.apple.com/QKZ', { auth: '' })],
    ['that is not one', 'null'],
    ['that is not even JSON', 'https://web.push.apple.com/QKZ'],
  ])('is refused when it is one %s', (_name, text) => {
    expect(() => readSubscription(text)).toThrow('Questo browser non può ricevere le notifiche');
  });
});
