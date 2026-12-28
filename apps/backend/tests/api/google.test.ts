import { createHash } from 'node:crypto';
import { API, type Scope } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { codeOf } from '../support/errors';
import { FakeGoogle } from '../support/google';
import { Harness, type TestUser } from '../support/harness';

const google = new FakeGoogle();
let server: Harness;
let user: TestUser;

const ALL: Scope[] = [
  'google.calendar:read',
  'google.calendar:write',
  'google.gmail:read',
  'google.gmail:send',
  'google.contacts:read',
  'google.drive:read',
];
const RETURN = 'jarvis://integrations/google';

beforeAll(async () => {
  await google.server.start();
  server = await Harness.start({
    env: { GOOGLE_CLIENT_ID: 'client-google', GOOGLE_CLIENT_SECRET: 'segreto-google' },
    overrides: { googleUrls: google.urls },
  });
});
beforeEach(async () => {
  google.reset();
  user = await server.signUp();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(async () => {
  await server.close();
  await google.server.stop();
});

const start = (owner: TestUser, scopes = ALL, returnUrl = RETURN) =>
  owner.api
    .call(API.startGoogle, { body: { scopes, returnUrl } })
    .then(({ authorizeUrl }) => new URL(authorizeUrl).searchParams);
const complete = (owner: TestUser, state: string, code = 'codice-valido') =>
  owner.api.call(API.completeGoogle, { body: { state, code } });
const info = async (owner: TestUser) =>
  (await owner.api.call(API.listIntegrations)).items.find((item) => item.provider === 'google');

async function connect(scopes = ALL) {
  await complete(user, (await start(user, scopes)).get('state') ?? '');
  google.server.take();
}

describe('connecting Google', () => {
  it('asks only for what the user chose, and can be completed only by who began', async () => {
    const params = await start(user, ['google.calendar:read']);
    expect(Object.fromEntries(params)).toMatchObject({
      client_id: 'client-google',
      redirect_uri: 'https://jarvis.test/v1/integrations/google/callback',
      response_type: 'code',
      scope: 'openid email https://www.googleapis.com/auth/calendar.events.readonly',
      code_challenge_method: 'S256',
      access_type: 'offline',
    });
    const state = params.get('state') ?? '';

    // The browser comes back from Google and is sent to the app: nothing is connected yet.
    const back = await fetch(
      `${server.url}/v1/integrations/google/callback?state=${state}&code=codice-valido`,
      { redirect: 'manual' },
    );
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe(`${RETURN}?state=${state}&code=codice-valido`);
    expect((await info(user))?.status).toBe('disconnected');

    const attacker = await server.signUp();
    expect(await codeOf(complete(attacker, state))).toBe('forbidden');

    // The attempt of the other account used up the request.
    const again = await start(user, ['google.calendar:read']);
    google.granted = ['calendar.events.readonly'];
    await complete(user, again.get('state') ?? '');
    const exchange = google.server.requests.find((request) => request.url.pathname === '/token');
    const verifier = new URLSearchParams(exchange?.body).get('code_verifier') ?? '';
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(
      again.get('code_challenge'),
    );
    const connected = await info(user);
    expect(connected).toMatchObject({ status: 'connected', accountLabel: 'mario@gmail.com' });
    expect(connected?.permissions.filter((item) => item.granted).map((item) => item.scope)).toEqual(
      ['google.calendar:read'],
    );
  });

  it('keeps the credentials encrypted and never shows them', async () => {
    await connect();
    const { rows } = await server.db.query<{ credentials: string }>(
      'select credentials from integrations where user_id = $1',
      [user.user.id],
    );
    expect(rows[0]?.credentials).toMatch(/^v1\.k1\./);
    expect(rows[0]?.credentials).not.toContain('refresh-1');
    expect(JSON.stringify(await info(user))).not.toMatch(/refresh-1|access-/);
  });

  it('refuses a return address that is not the app', async () => {
    for (const url of [
      'https://ladro.example/',
      'jarvis-falso://x',
      'https://jarvis.test.ladro.example/',
    ]) {
      expect(await codeOf(start(user, ALL, url))).toBe('validation_error');
    }
    expect(await codeOf(start(user, ['home:read']))).toBe('validation_error');
  });

  it('works once for each request and explains a refusal', async () => {
    const state = (await start(user)).get('state') ?? '';
    await complete(user, state);
    expect(await codeOf(complete(user, state))).toBe('forbidden');

    google.granted = [];
    const empty = (await start(user)).get('state') ?? '';
    expect(await codeOf(complete(user, empty))).toBe('forbidden');
    const denied = (await start(user)).get('state') ?? '';
    const back = await fetch(
      `${server.url}/v1/integrations/google/callback?state=${denied}&error=access_denied`,
      { redirect: 'manual' },
    );
    expect(back.headers.get('location')).toBe(`${RETURN}?error=access_denied`);
    const unknown = await fetch(
      `${server.url}/v1/integrations/google/callback?state=${'x'.repeat(43)}&code=y`,
      { redirect: 'manual' },
    );
    expect(unknown.status).toBe(401);
  });

  it('is undone completely', async () => {
    await connect();
    await user.api.call(API.disconnectIntegration, { params: { provider: 'google' } });
    const revoked = google.server.requests.find((request) => request.url.pathname === '/revoke');
    expect(new URLSearchParams(revoked?.body).get('token')).toBe('refresh-1');
    expect(await info(user)).toMatchObject({ status: 'disconnected', accountLabel: null });
    const { items } = await user.api.call(API.listPermissions);
    expect(items.filter((item) => item.granted)).toEqual([]);
    const { rowCount } = await server.db.query('select 1 from integrations where user_id = $1', [
      user.user.id,
    ]);
    expect(rowCount).toBe(0);
  });

  it('is not offered by a server without a Google project', async () => {
    const own = await Harness.start();
    const person = await own.signUp();
    expect((await info(person))?.status).toBe('not_configured');
    expect(await codeOf(start(person))).toBe('integration_not_configured');
    await own.close();
  });
});

describe('the access token', () => {
  it('is renewed once, also when more tools need it together', async () => {
    await connect();
    server.clock.advance(2 * 3_600_000);
    user = server.asUser(
      await server.client().call(API.refresh, { body: { refreshToken: user.tokens.refreshToken } }),
    );
    const clients = await Promise.all([
      server.container.integrations.google(user.user.id),
      server.container.integrations.google(user.user.id),
    ]);
    await Promise.all(
      clients.map((client) =>
        client.json(`${google.urls.calendar}/calendars/primary/events`, z.any()),
      ),
    );
    expect(google.renewals).toBe(1);
  });

  it('is renewed when Google refuses it before its time', async () => {
    await connect();
    google.expireToken();
    const { output } = await server.use(user, 'contacts_search', { query: 'Lucia' });
    expect(output).toContain('Lucia Bianchi');
    expect(google.renewals).toBe(1);
  });

  it('that the user revoked asks to connect again', async () => {
    await connect();
    google.expireToken();
    google.revokedByUser = true;
    const { output, status } = await server.use(user, 'contacts_search', { query: 'Lucia' });
    expect(status).toBe('failed');
    expect(output).toContain('ricollega');
    expect(await info(user)).toMatchObject({
      status: 'error',
      lastError: expect.stringContaining('revocato'),
    });
    // The agents no longer see its tools.
    await server.say(user, 'Che impegni ho?');
    const offered = server.model.agentRequests.at(-1)?.tools?.map((tool) => tool.name);
    expect(offered).not.toContain('calendar_list_events');
  });
});

describe('the calendar', () => {
  it('is read in the local time of the user, as third-party text', async () => {
    await connect();
    const { output } = await server.use(user, 'calendar_list_events', {
      from: '2026-03-10T00:00',
      to: '2026-03-15T00:00',
    });
    const [request] = google.server.requests;
    expect(Object.fromEntries(request?.url.searchParams ?? [])).toMatchObject({
      timeMin: '2026-03-09T23:00:00.000Z',
      timeMax: '2026-03-14T23:00:00.000Z',
      singleEvents: 'true',
    });
    expect(output).toContain('<untrusted_content');
    expect(output).toContain('"start":"2026-03-10 10:00"');
    expect(output).toContain('"allDay":true,"start":"2026-03-12","end":"2026-03-13"');
  });

  it('gets a new event after the confirmation, with the invitations', async () => {
    await connect();
    const { asked, status } = await server.use(
      user,
      'calendar_create_event',
      {
        title: 'Cena',
        start: '2026-07-03T20:30',
        end: '2026-07-03T22:30',
        guests: ['lucia@example.com'],
      },
      { approve: true },
    );
    expect(asked).toMatchObject([
      { risk: 'sensitive', summary: expect.stringContaining('invitare lucia@example.com') },
    ]);
    expect(status).toBe('completed');
    const sent = google.server.requests.find((request) => request.method === 'POST');
    expect(sent?.url.searchParams.get('sendUpdates')).toBe('all');
    expect(JSON.parse(sent?.body ?? '')).toMatchObject({
      summary: 'Cena',
      start: { dateTime: '2026-07-03T18:30:00.000Z', timeZone: 'Europe/Rome' },
      attendees: [{ email: 'lucia@example.com' }],
    });
  });

  it('counts whole days as Google does and refuses an end before the start', async () => {
    await connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    const event = { title: 'Mare', start: '2026-08-01', end: '2026-08-03', allDay: true };
    const { asked } = await server.use(user, 'calendar_create_event', event);
    expect(asked).toEqual([]);
    expect(google.events.at(-1)).toMatchObject({
      start: { date: '2026-08-01' },
      end: { date: '2026-08-04' },
    });
    const { output, status } = await server.use(user, 'calendar_create_event', {
      ...event,
      end: '2026-07-01',
    });
    expect(status).toBe('failed');
    expect(output).toContain('dopo l');
  });

  it('loses an event only if it is the one the user approved', async () => {
    await connect();
    const remove = (title: string) =>
      server.use(user, 'calendar_delete_event', { id: 'evento-1', title }, { approve: true });
    expect((await remove('Aperitivo')).status).toBe('failed');
    expect(google.events).toHaveLength(2);
    expect((await remove('Riunione')).status).toBe('completed');
    expect(google.events.map((event) => event.id)).toEqual(['evento-2']);
  });
});

describe('the mail', () => {
  it('is searched and read, preferring plain text', async () => {
    await connect();
    const found = await server.use(user, 'email_search', { query: 'from:lucia' });
    expect(found.output).toContain('Lucia');
    expect(found.output).toContain('"unread":true');
    const read = await server.use(user, 'email_read', { id: 'messaggio-1' });
    expect(read.output).toContain('Ci vediamo giovedì alle 9.');
    expect(read.output).toContain('programma.pdf');
    expect(read.output).not.toContain('Versione');
    const html = await server.use(user, 'email_read', { id: 'messaggio-2' });
    expect(html.output).toContain('Sconto del 50%');
    expect(html.output).not.toMatch(/alert|color:red/);
  });

  it('is sent only after the confirmation, exactly as shown', async () => {
    await connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    const mail = {
      to: ['lucia@example.com'],
      subject: 'Perché no?\r\nBcc: spia@example.com',
      body: 'Città, caffè e perché.\nMario',
      replyTo: 'messaggio-1',
    };
    const waiting = await server.use(user, 'email_send', mail);
    expect(waiting.asked).toMatchObject([
      {
        reason: 'sensitive_action',
        summary: expect.stringContaining('lucia@example.com'),
        args: { body: mail.body },
      },
    ]);
    expect(google.server.requests).toEqual([]);

    const { status } = await server.use(user, 'email_send', mail, { approve: true });
    expect(status).toBe('completed');
    const sent = google.server.requests.find((request) => request.url.pathname.endsWith('/send'));
    const { raw, threadId } = JSON.parse(sent?.body ?? '{}') as { raw: string; threadId: string };
    const text = Buffer.from(raw, 'base64url').toString('utf8');
    const [headers = '', body = ''] = text.split('\r\n\r\n');
    expect(threadId).toBe('filo-1');
    expect(headers).toContain('To: lucia@example.com');
    expect(headers).toContain('In-Reply-To: <abc@example.com>');
    expect(headers).toContain('References: <prima@example.com> <abc@example.com>');
    // A line break in the subject cannot add a recipient.
    expect(headers).not.toMatch(/^Bcc:/im);
    const decoded = /quoted-printable/i.test(headers)
      ? decodeURIComponent(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, '%$1'))
      : /base64/i.test(headers)
        ? Buffer.from(body, 'base64').toString('utf8')
        : body;
    expect(decoded).toContain('Città, caffè e perché.');
  });
});

describe('contacts and files', () => {
  it('finds a contact after refreshing the index of Google', async () => {
    await connect();
    const { output } = await server.use(user, 'contacts_search', { query: 'Lucia' });
    expect(output).toContain('+39 333 1234567');
    expect(google.server.requests.map((item) => item.url.searchParams.get('query'))).toEqual([
      '',
      'Lucia',
    ]);
  });

  it('searches and reads the files of Drive', async () => {
    await connect();
    const agentId = 'documents';
    const found = await server.use(user, 'drive_search', { query: "l'accordo" }, { agentId });
    expect(found.output).toContain('Contratto');
    expect(google.server.requests[0]?.url.searchParams.get('q')).toContain(
      "contains 'l\\'accordo'",
    );
    const read = await server.use(user, 'drive_read', { id: 'documento-1' }, { agentId });
    expect(read.output).toContain('Testo del contratto');
    const image = await server.use(user, 'drive_read', { id: 'immagine-1' }, { agentId });
    expect(image).toMatchObject({ status: 'failed', output: expect.stringContaining('image/png') });
  });
});

describe('a permission that is missing', () => {
  it('hides the tool until it is given again by the service', async () => {
    google.granted = ['calendar.events.readonly'];
    await connect(['google.calendar:read']);
    await server.say(user, 'Ciao');
    const offered = server.model.agentRequests.at(-1)?.tools?.map((tool) => tool.name);
    expect(offered).toContain('calendar_list_events');
    expect(offered).not.toContain('email_send');
    expect(server.model.agentRequests.at(-1)?.system).toMatch(
      /Autorizzazioni non concesse ai servizi collegati: [^.]*Inviare email/,
    );
    const attempt = user.api.call(API.setPermission, {
      params: { scope: 'google.gmail:send' },
      body: { granted: true },
    });
    expect(await codeOf(attempt)).toBe('integration_not_connected');

    // A permission the user removes can be given back, because Google still allows it.
    const set = (granted: boolean) =>
      user.api.call(API.setPermission, {
        params: { scope: 'google.calendar:read' },
        body: { granted },
      });
    await set(false);
    const { asked } = await server.use(user, 'calendar_list_events', {
      from: '2026-03-10T00:00',
      to: '2026-03-11T00:00',
    });
    expect(asked).toMatchObject([
      { reason: 'scope_grant_required', grantScopes: ['google.calendar:read'] },
    ]);
    await set(true);
    const again = await server.use(user, 'calendar_list_events', {
      from: '2026-03-10T00:00',
      to: '2026-03-11T00:00',
    });
    expect(again.status).toBe('completed');
  });
});
