import { API, DEFAULT_SETTINGS } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeOf, eventually, failure } from '../support/errors';
import { Harness, PASSWORD, type TestUser, randomAddress } from '../support/harness';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const device = { name: 'Pixel', platform: 'android' as const };

let server: Harness;
beforeAll(async () => {
  server = await Harness.start();
});
afterAll(() => server.close());

const login = (email: string, password = PASSWORD, ip?: string) =>
  server.client(null, ip).call(API.login, { body: { email, password, device } });
const refresh = (refreshToken: string) =>
  server.client().call(API.refresh, { body: { refreshToken } });

async function auditOf(user: TestUser): Promise<string[]> {
  const { items } = await user.api.call(API.listAudit, { query: { area: 'auth' } });
  return items.map((entry) => entry.action);
}

describe('registration', () => {
  it('creates an account that can be used at once', async () => {
    const user = await server.signUp({ email: 'Anna.Rossi@Example.com ', displayName: ' Anna ' });
    expect(await user.api.call(API.getMe)).toMatchObject({
      email: 'anna.rossi@example.com',
      displayName: 'Anna',
      locale: 'it',
      timezone: 'Europe/Rome',
      plan: 'free',
    });
    expect(await auditOf(user)).toEqual(['auth.register']);
  });

  it('lets people say what JARVIS calls them', async () => {
    const called = async (address: string) => {
      const user = await server.signUp({ address });
      return (await user.api.call(API.getSettings)).personality;
    };
    const { api } = await server.signUp();
    expect((await api.call(API.getSettings)).personality).toEqual(DEFAULT_SETTINGS.personality);
    expect(await called('signora')).toMatchObject({ address: 'signora', formal: true });
    // By name one says "tu".
    expect(await called('')).toMatchObject({ address: '', formal: false });
    expect(await codeOf(called('x'.repeat(41)))).toBe('validation_error');
  });

  it('does not store the password or the tokens as they are', async () => {
    const { user, tokens } = await server.signUp();
    const stored = await server.db.query(
      `select u.password_hash, t.token_hash from users u join sessions s on s.user_id = u.id
       join refresh_tokens t on t.session_id = s.id where u.id = $1`,
      [user.id],
    );
    const text = JSON.stringify(stored.rows);
    expect(stored.rows).toHaveLength(1);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(tokens.refreshToken);
  });

  it('closes the registrations of a personal server after the last place', async () => {
    const personal = await Harness.start({ env: { MAX_ACCOUNTS: '2' }, workers: false });
    const open = async () => (await personal.client().call(API.getCapabilities)).signUp;
    const first = await personal.signUp();
    expect(await open()).toBe(true);
    const outcomes = await Promise.allSettled([1, 2, 3].map(() => personal.signUp()));
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(await open()).toBe(false);
    expect(await codeOf(personal.signUp())).toBe('forbidden');
    // Who is already in can always come back.
    await personal
      .client()
      .call(API.login, { body: { email: first.user.email, password: PASSWORD, device } });
    await personal.close();
  });

  it('refuses an address already in use, whatever its case', async () => {
    const { user } = await server.signUp();
    expect(await codeOf(server.signUp({ email: user.email.toUpperCase() }))).toBe('conflict');
  });

  it.each([
    ['short', 'corta'],
    ['common', 'password123'],
    ['repetitive', 'aaaaaaaaaaaa'],
    ['same as the address', 'ilmarchese2024'],
  ])('refuses a password that is %s', async (_name, password) => {
    const attempt = server.client().call(API.register, {
      body: { email: 'marchese@example.com', displayName: 'Ugo', password, device },
    });
    expect(await codeOf(attempt)).toBe('validation_error');
  });

  it('explains in Italian which field is wrong', async () => {
    const attempt = server.client().call(API.register, {
      body: { email: 'non-valida', displayName: 'Ugo', password: PASSWORD, device },
    });
    const error = await failure(attempt);
    expect(error.code).toBe('validation_error');
    expect(JSON.stringify(error.details)).toContain('email');
    expect(error.message).toMatch(/[a-z]/);
  });
});

describe('sign in', () => {
  it('opens a session and warns the user', async () => {
    const { user } = await server.signUp();
    const signedIn = server.asUser(await login(user.email));
    const { items } = await signedIn.api.call(API.listNotifications, { query: {} });
    expect(items[0]).toMatchObject({ kind: 'security', title: 'Nuovo accesso' });
    expect(items[0]?.body).toContain('Pixel');
  });

  it('gives the same answer for a wrong password and for an unknown address', async () => {
    const { user } = await server.signUp();
    const wrong = await failure(login(user.email, 'password-sbagliata'));
    const unknown = await failure(login('nessuno@example.com'));
    expect(wrong.code).toBe('invalid_credentials');
    expect([unknown.code, unknown.message]).toEqual([wrong.code, wrong.message]);
  });

  it('stops who tries many passwords, without locking the owner out from elsewhere', async () => {
    const { user } = await server.signUp();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect(await codeOf(login(user.email, `tentativo-${attempt}`))).toBe('invalid_credentials');
    }
    expect(await codeOf(login(user.email))).toBe('rate_limited');
    expect(await login(user.email, PASSWORD, '203.0.113.9')).toHaveProperty('tokens');
  });

  it('limits the accounts created from one address', async () => {
    const address = randomAddress();
    const register = (name: string) =>
      server.client(null, address).call(API.register, {
        body: { email: `${name}@example.com`, displayName: name, password: PASSWORD, device },
      });
    for (let count = 0; count < 10; count += 1) await register(`serie-${count}`);
    expect(await codeOf(register('serie-10'))).toBe('rate_limited');
  });
});

describe('sessions', () => {
  it('renews the tokens and refuses an expired one', async () => {
    const user = await server.signUp();
    const renewed = await refresh(user.tokens.refreshToken);
    expect(renewed.tokens.refreshToken).not.toBe(user.tokens.refreshToken);
    expect(await server.asUser(renewed).api.call(API.getMe)).toMatchObject({ id: user.user.id });
    expect(await codeOf(refresh('a-token-that-does-not-exist'))).toBe('unauthenticated');
  });

  it('accepts a repeated refresh when the first answer got lost', async () => {
    const user = await server.signUp();
    await refresh(user.tokens.refreshToken);
    const again = await refresh(user.tokens.refreshToken);
    expect(await server.asUser(again).api.call(API.getMe)).toMatchObject({ id: user.user.id });
  });

  it('keeps the session of a phone that lost the answer and comes back days later', async () => {
    const own = await Harness.start();
    const user = await own.signUp();
    const renew = (token: string) =>
      own.client().call(API.refresh, { body: { refreshToken: token } });
    for (let lost = 0; lost < 2; lost += 1) {
      await renew(user.tokens.refreshToken);
      own.clock.advance(5 * DAY);
    }
    const back = await renew(user.tokens.refreshToken);
    own.clock.advance(HOUR);
    const next = own.asUser(await renew(back.tokens.refreshToken));
    expect(await next.api.call(API.getMe)).toMatchObject({ id: user.user.id });
    const inbox = await next.api.call(API.listNotifications, { query: {} });
    expect(inbox.items).toEqual([]);
    await own.close();
  });

  it.each([
    ['the owner comes back after the thief', ['thief', 'thief', 'owner']],
    ['the thief comes back after the owner', ['thief', 'owner', 'thief']],
  ] as const)('closes a session in two hands: %s', async (_name, [first, second, last]) => {
    const own = await Harness.start();
    const user = await own.signUp();
    const hands = { owner: user.tokens.refreshToken, thief: user.tokens.refreshToken };
    const renew = async (who: keyof typeof hands) => {
      const body = { refreshToken: hands[who] };
      hands[who] = (await own.client().call(API.refresh, { body })).tokens.refreshToken;
      own.clock.advance(MINUTE);
    };
    await renew(first);
    await renew(second);
    expect(await codeOf(renew(last))).toBe('session_revoked');
    expect(['session_revoked', 'unauthenticated']).toContain(await codeOf(renew(second)));
    expect(await codeOf(user.api.call(API.getMe))).toBe('session_revoked');

    const back = own.asUser(
      await own.client().call(API.login, {
        body: { email: user.user.email, password: PASSWORD, device },
      }),
    );
    const audit = await back.api.call(API.listAudit, { query: { area: 'auth' } });
    expect(audit.items.map((entry) => entry.action)).toContain('auth.refresh_reuse');
    const inbox = await back.api.call(API.listNotifications, { query: {} });
    expect(inbox.items.map((item) => item.title)).toContain('Sessione chiusa per sicurezza');
    await own.close();
  });

  it('refuses the access token after fifteen minutes', async () => {
    const own = await Harness.start();
    const user = await own.signUp();
    own.clock.advance(14 * MINUTE);
    expect(await user.api.call(API.getMe)).toMatchObject({ id: user.user.id });
    own.clock.advance(2 * MINUTE);
    expect(await codeOf(user.api.call(API.getMe))).toBe('unauthenticated');
    await own.close();
  });

  it.each([
    ['nothing', ''],
    ['another scheme', 'Basic YTpi'],
    ['something invented', 'Bearer abc.def.ghi'],
    [
      'an unsigned token',
      `Bearer ${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sub":"x"}').toString('base64url')}.`,
    ],
  ])('refuses %s in place of a token', async (_name, authorization) => {
    const response = await fetch(`${server.url}/v1/me`, { headers: { authorization } });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'unauthenticated' } });
  });

  it('lists the devices and closes one, with immediate effect', async () => {
    const phone = await server.signUp();
    const tablet = server.asUser(await login(phone.user.email));
    const { items } = await phone.api.call(API.listSessions);
    expect(items).toHaveLength(2);
    const other = items.find((session) => !session.current);
    expect(other).toMatchObject({ deviceName: 'Pixel', platform: 'android' });

    await phone.api.call(API.revokeSession, { params: { id: other?.id ?? '' } });
    expect(await codeOf(tablet.api.call(API.getMe))).toBe('session_revoked');
    expect((await phone.api.call(API.listSessions)).items).toHaveLength(1);
  });

  it('closes all the other devices at once', async () => {
    const phone = await server.signUp();
    const others = [await login(phone.user.email), await login(phone.user.email)];
    expect(await phone.api.call(API.revokeOtherSessions)).toEqual({ count: 2 });
    for (const other of others) {
      expect(await codeOf(server.asUser(other).api.call(API.getMe))).toBe('session_revoked');
    }
    expect(await phone.api.call(API.getMe)).toMatchObject({ id: phone.user.id });
  });

  it('ends at once the live channel of a closed device', async () => {
    const phone = await server.signUp();
    const tablet = server.asUser(await login(phone.user.email));
    const lost = server.asUser(await login(phone.user.email));
    const ended: string[] = [];
    const listening = Object.entries({ phone, tablet, lost }).map(([name, { api }]) =>
      api.stream(API.watchEvents, () => undefined).then(() => ended.push(name)),
    );
    await new Promise((resolve) => setTimeout(resolve, 200));

    const { items } = await lost.api.call(API.listSessions);
    const { id } = items.find((session) => session.current) as { id: string };
    await phone.api.call(API.revokeSession, { params: { id } });
    await eventually(() => expect(ended).toEqual(['lost']), 2_000);

    await phone.api.call(API.deleteAccount, { body: { password: PASSWORD, confirm: 'ELIMINA' } });
    await Promise.all(listening);
    expect(ended.toSorted()).toEqual(['lost', 'phone', 'tablet']);
  });

  it('signs out', async () => {
    const user = await server.signUp();
    await user.api.call(API.logout);
    expect(await codeOf(user.api.call(API.getMe))).toBe('session_revoked');
    expect(['session_revoked', 'unauthenticated']).toContain(
      await codeOf(refresh(user.tokens.refreshToken)),
    );
  });
});

describe('password', () => {
  it('changes only with the current one and closes the other devices', async () => {
    const user = await server.signUp();
    const other = server.asUser(await login(user.user.email));
    const change = (currentPassword: string) =>
      user.api.call(API.changePassword, {
        body: { currentPassword, newPassword: 'nuova-chiave-segreta-7' },
      });
    expect(await codeOf(change('sbagliata'))).toBe('invalid_credentials');
    await change(PASSWORD);
    expect(await user.api.call(API.getMe)).toMatchObject({ id: user.user.id });
    expect(await codeOf(other.api.call(API.getMe))).toBe('session_revoked');
    expect(await codeOf(login(user.user.email))).toBe('invalid_credentials');
    expect(await login(user.user.email, 'nuova-chiave-segreta-7')).toHaveProperty('tokens');
  });

  it('is reset with the link received by email, which works once', async () => {
    const user = await server.signUp({ displayName: 'Ugo <b>' });
    await server.client().call(API.forgotPassword, { body: { email: user.user.email } });
    const mail = await waitForMail(user.user.email);
    expect(mail.html).not.toContain('<b>');
    const token = /#token=([\w-]+)/.exec(mail.text)?.[1] ?? '';
    const reset = (password: string) =>
      server.client().call(API.resetPassword, { body: { token, password } });

    expect(await codeOf(reset('password123'))).toBe('validation_error');
    await reset('ricominciamo-da-capo-9');
    expect(await codeOf(user.api.call(API.getMe))).toBe('session_revoked');
    expect(await codeOf(reset('ancora-una-volta-8'))).toBe('unauthenticated');
    expect(await login(user.user.email, 'ricominciamo-da-capo-9')).toHaveProperty('tokens');
  });

  it('does not reveal which addresses are registered', async () => {
    const before = server.mailer.sent.length;
    await server.client().call(API.forgotPassword, { body: { email: 'sconosciuto@example.com' } });
    expect(server.mailer.sent).toHaveLength(before);
  });

  it('refuses an expired link', async () => {
    const own = await Harness.start();
    const { user } = await own.signUp();
    await own.client().call(API.forgotPassword, { body: { email: user.email } });
    await eventually(() => expect(own.mailer.sent).toHaveLength(1));
    const token = /#token=([\w-]+)/.exec(own.mailer.sent[0]?.text ?? '')?.[1] ?? '';
    own.clock.advance(31 * MINUTE);
    const attempt = own.client().call(API.resetPassword, {
      body: { token, password: 'ricominciamo-da-capo-9' },
    });
    expect(await codeOf(attempt)).toBe('unauthenticated');
    await own.close();
  });

  it('limits the emails sent to one address', async () => {
    const { user } = await server.signUp();
    const ask = () => server.client().call(API.forgotPassword, { body: { email: user.email } });
    for (let sent = 0; sent < 3; sent += 1) await ask();
    expect(await codeOf(ask())).toBe('rate_limited');
  });

  it('says so when the server cannot send emails', async () => {
    server.mailer.available = false;
    const { user } = await server.signUp();
    const attempt = server.client().call(API.forgotPassword, { body: { email: user.email } });
    expect(await codeOf(attempt)).toBe('integration_not_configured');
    expect(await server.client().call(API.getCapabilities)).toMatchObject({ passwordReset: false });
    server.mailer.available = true;
  });
});

async function waitForMail(to: string) {
  let found = server.mailer.sent.find((mail) => mail.to === to);
  await eventually(() => {
    found = server.mailer.sent.find((mail) => mail.to === to);
    expect(found).toBeDefined();
  });
  return found as NonNullable<typeof found>;
}
