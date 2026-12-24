import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { createServer, type Http2Server, type IncomingHttpHeaders } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { jwtVerify } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApnsSender, FcmSender, type PushMessage } from '../../src/notifications/push';
import { isQuietTime } from '../../src/notifications/push-service';
import { codeOf } from '../support/errors';
import { TestClock } from '../support/harness';
import { MockServer, type MockAnswer } from '../support/http';

const message: PushMessage = {
  id: 'b6d1f1a6-8f0c-4a52-9f0e-0a4e3d3f4c11',
  title: 'Promemoria',
  body: 'Chiamare Lucia',
  data: { screen: 'automations', kind: 'reminder' },
  urgent: true,
};
const pem = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }).toString();

describe('Apple', () => {
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const target = { token: 'a1b2c3', environment: 'production' as const };
  let requests: { headers: IncomingHttpHeaders; body: string }[];
  let answers: { status: number; reason?: string }[];
  let connections: number;
  let apple: Http2Server;
  let clock: TestClock;
  let sender: ApnsSender;

  beforeEach(async () => {
    requests = [];
    answers = [];
    connections = 0;
    apple = createServer();
    apple.on('session', () => (connections += 1));
    apple.on('stream', (stream, headers) => {
      let body = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => (body += chunk));
      stream.on('end', () => {
        requests.push({ headers, body });
        const { status, reason } = answers.shift() ?? { status: 200 };
        stream.respond({ ':status': status });
        stream.end(reason ? JSON.stringify({ reason }) : undefined);
      });
    });
    await new Promise<void>((resolve) => apple.listen(0, '127.0.0.1', resolve));
    const host = `http://127.0.0.1:${(apple.address() as AddressInfo).port}`;
    clock = new TestClock();
    sender = new ApnsSender(
      { key: pem(keys.privateKey), keyId: 'KEY1234567', teamId: 'TEAM123456', bundleId: 'app.x' },
      clock.now,
      { production: host, development: 'http://127.0.0.1:1' },
    );
  });
  afterEach(async () => {
    await sender.close();
    apple.close();
  });

  const signature = (index: number) =>
    requests[index]?.headers.authorization?.replace('bearer ', '') ?? '';

  it('receives a signed notification with everything the app needs to open it', async () => {
    expect(await sender.send(target, message)).toBe('sent');
    const [request] = requests;
    expect(request?.headers).toMatchObject({
      ':method': 'POST',
      ':path': '/3/device/a1b2c3',
      'apns-topic': 'app.x',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-collapse-id': message.id,
    });
    expect(JSON.parse(request?.body ?? '')).toMatchObject({
      aps: { alert: { title: 'Promemoria', body: 'Chiamare Lucia' }, sound: 'default' },
      screen: 'automations',
      kind: 'reminder',
    });
    const { payload, protectedHeader } = await jwtVerify(signature(0), keys.publicKey);
    expect(protectedHeader).toMatchObject({ alg: 'ES256', kid: 'KEY1234567' });
    expect(payload.iss).toBe('TEAM123456');
  });

  it('gets many notifications on one connection, with a signature renewed in time', async () => {
    await sender.send(target, message);
    await sender.send(target, { ...message, urgent: false });
    expect(signature(1)).toBe(signature(0));
    expect(requests[1]?.headers['apns-priority']).toBe('5');
    clock.advance(46 * 60_000);
    await sender.send(target, message);
    expect(signature(2)).not.toBe(signature(0));
    expect(connections).toBe(1);
  });

  it.each([
    [410, 'Unregistered', 'unregistered'],
    [400, 'BadDeviceToken', 'unregistered'],
    [400, 'DeviceTokenNotForTopic', 'unregistered'],
    [413, 'PayloadTooLarge', 'rejected'],
  ])('that answers %s %s means %s', async (status, reason, outcome) => {
    answers.push({ status, reason });
    expect(await sender.send(target, message)).toBe(outcome);
  });

  it('is tried again later when it is in trouble or the signature is too old', async () => {
    for (const [status, reason] of [
      [503, 'ServiceUnavailable'],
      [429, 'TooManyRequests'],
      [403, 'ExpiredProviderToken'],
    ] as const) {
      answers.push({ status, reason });
      expect(await codeOf(sender.send(target, message))).toBe('integration_error');
    }
    clock.advance(1_000);
    expect(await sender.send(target, message)).toBe('sent');
    expect(signature(3)).not.toBe(signature(2));
  });

  it('is reached again after the connection is lost', async () => {
    await sender.send(target, message);
    const closed = new Promise<void>((resolve) => {
      apple.once('session', () => resolve());
    });
    await sender.close();
    expect(await sender.send(target, message)).toBe('sent');
    await closed;
    expect(connections).toBe(2);
    const unreachable = sender.send({ ...target, environment: 'development' }, message);
    expect(await codeOf(unreachable)).toBe('integration_error');
  });
});

describe('Firebase', () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const target = { token: 'dispositivo', environment: 'production' as const };
  let answers: MockAnswer[];
  let logins: number;
  const google = new MockServer(({ url }) => {
    if (url.pathname === '/token') {
      logins += 1;
      return { body: { access_token: `accesso-${logins}`, expires_in: 3_600 } };
    }
    return answers.shift() ?? { body: { name: 'messaggio' } };
  });
  let clock: TestClock;
  let sender: FcmSender;

  beforeEach(async () => {
    answers = [];
    logins = 0;
    await google.start();
    google.take();
    clock = new TestClock();
    sender = new FcmSender(
      { projectId: 'progetto', clientEmail: 'jarvis@progetto', privateKey: pem(keys.privateKey) },
      clock.now,
      { token: `${google.url}/token`, api: google.url },
    );
  });
  afterEach(() => google.stop());

  it('receives the notification after a login with the service account', async () => {
    expect(await sender.send(target, message)).toBe('sent');
    const [login, push] = google.requests;
    const assertion = new URLSearchParams(login?.body).get('assertion') ?? '';
    const { payload } = await jwtVerify(assertion, keys.publicKey, {
      audience: 'https://oauth2.googleapis.com/token',
      currentDate: clock.now(),
    });
    expect(payload).toMatchObject({
      iss: 'jarvis@progetto',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    });
    expect(push?.url.pathname).toBe('/v1/projects/progetto/messages:send');
    expect(push?.headers.authorization).toBe('Bearer accesso-1');
    expect(JSON.parse(push?.body ?? '')).toMatchObject({
      message: {
        token: 'dispositivo',
        notification: { title: 'Promemoria', body: 'Chiamare Lucia' },
        data: message.data,
        android: { priority: 'HIGH', notification: { tag: message.id } },
      },
    });
  });

  it('is asked for a new access only when the old one is about to expire', async () => {
    await sender.send(target, message);
    await sender.send(target, message);
    expect(logins).toBe(1);
    clock.advance(3_590_000);
    await sender.send(target, message);
    expect(logins).toBe(2);
  });

  it('says which phones no longer have the app', async () => {
    answers.push(
      { status: 404, body: { error: { details: [{ errorCode: 'UNREGISTERED' }] } } },
      { status: 400, body: { error: { message: 'The registration token is not a valid FCM' } } },
      { status: 400, body: { error: { message: 'Invalid value at message.data' } } },
    );
    const send = () => sender.send(target, message);
    expect([await send(), await send(), await send()]).toEqual([
      'unregistered',
      'unregistered',
      'rejected',
    ]);
  });

  it('is tried again later when it is in trouble', async () => {
    answers.push({ status: 503, body: {} }, { status: 401, body: {} });
    expect(await codeOf(sender.send(target, message))).toBe('integration_error');
    expect(await codeOf(sender.send(target, message))).toBe('integration_error');
    expect(await sender.send(target, message)).toBe('sent');
    expect(logins).toBe(2);
  });
});

describe('quiet hours', () => {
  const at = (iso: string, start: string, end: string, enabled = true) =>
    isQuietTime({ enabled, start, end }, new Date(iso), 'Europe/Rome');

  it('follow the clock of the user, also across midnight', () => {
    expect(at('2026-01-10T21:30:00Z', '22:00', '07:00')).toBe(true);
    expect(at('2026-01-10T20:59:00Z', '22:00', '07:00')).toBe(false);
    expect(at('2026-01-11T05:59:00Z', '22:00', '07:00')).toBe(true);
    expect(at('2026-01-11T06:00:00Z', '22:00', '07:00')).toBe(false);
    // In summer Rome is two hours ahead.
    expect(at('2026-07-10T20:00:00Z', '22:00', '07:00')).toBe(true);
    expect(at('2026-01-10T12:30:00Z', '13:00', '15:00')).toBe(true);
  });

  it('do nothing when they are off or empty', () => {
    expect(at('2026-01-10T23:00:00Z', '22:00', '07:00', false)).toBe(false);
    expect(at('2026-01-10T23:00:00Z', '08:00', '08:00')).toBe(false);
  });
});
