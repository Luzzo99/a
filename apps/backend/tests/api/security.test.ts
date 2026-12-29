import { API, type DeviceInfo, type SecurityOverview } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeOf as totp, stepAt } from '../../src/security/one-time-codes';
import { codeOf, failure } from '../support/errors';
import { Harness, PASSWORD, type TestUser } from '../support/harness';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const PHONE: DeviceInfo = { name: 'iPhone di Anna', platform: 'ios' };
const STRANGER: DeviceInfo = { name: 'Computer ignoto', platform: 'web' };

let server: Harness;
beforeAll(async () => {
  server = await Harness.start();
});
afterAll(() => server.close());

const enter = (
  { user }: TestUser,
  code?: string,
  {
    device = PHONE,
    password = PASSWORD,
    ip,
  }: { device?: DeviceInfo; password?: string; ip?: string } = {},
) =>
  server.client(null, ip).call(API.login, { body: { email: user.email, password, code, device } });

const overview = ({ api }: TestUser): Promise<SecurityOverview> => api.call(API.getSecurity);
const titles = async ({ api }: TestUser) =>
  (await api.call(API.listNotifications, { query: {} })).items.map(({ title }) => title);
const register = async ({ api }: TestUser) =>
  (await api.call(API.listAudit, { query: { area: 'auth' } })).items.map(({ action }) => action);

/** The phone of the user: gives the code of now, or of another half minute. */
const phone =
  (secret: string) =>
  (steps = 0) =>
    totp(secret, stepAt(server.clock.now()) + steps);

async function protect(user: TestUser) {
  const { secret, link, qr } = await user.api.call(API.beginSecondFactor, {
    body: { password: PASSWORD },
  });
  const code = phone(secret);
  const { recoveryCodes } = await user.api.call(API.confirmSecondFactor, {
    body: { code: code() },
  });
  // A code is good once: the next one that is needed belongs to the next half minute.
  server.clock.advance(MINUTE);
  return { secret, link, qr, code, recoveryCodes };
}

/** Moving the clock ends the access of a quarter of an hour. */
async function later(user: TestUser, ms: number): Promise<TestUser> {
  server.clock.advance(ms);
  return server.asUser(
    await server.client().call(API.refresh, { body: { refreshToken: user.tokens.refreshToken } }),
  );
}

describe('the second factor', () => {
  it('counts only once a first code has been given', async () => {
    const user = await server.signUp();
    const off = { enabledAt: null, recoveryCodes: 0 };
    expect((await overview(user)).secondFactor).toEqual(off);

    const begin = (password: string) =>
      user.api.call(API.beginSecondFactor, { body: { password } });
    expect(await codeOf(begin('un-altra-password'))).toBe('invalid_credentials');
    const first = await begin(PASSWORD);
    expect(first.link).toContain(`secret=${first.secret}`);
    expect(first.qr).toHaveLength(first.qr[0]?.length ?? 0);
    // The phone may never have received it: nothing has changed for who comes in.
    expect((await overview(user)).secondFactor).toEqual(off);
    expect(await enter(user)).toHaveProperty('tokens');

    // Who begins again gets a new key, and the one of before is good no more.
    const second = await begin(PASSWORD);
    const confirm = (code: string) => user.api.call(API.confirmSecondFactor, { body: { code } });
    expect(await codeOf(confirm(phone(first.secret)()))).toBe('wrong_code');
    const { recoveryCodes } = await confirm(phone(second.secret)());
    expect(recoveryCodes).toHaveLength(10);
    expect((await overview(user)).secondFactor).toMatchObject({
      enabledAt: expect.any(String),
      recoveryCodes: 10,
    });
    expect(await titles(user)).toContain('Secondo fattore attivo');
    expect(await codeOf(begin(PASSWORD))).toBe('conflict');
    expect(await codeOf(confirm(phone(second.secret)()))).toBe('conflict');
  });

  it('keeps out who has only the password, and tells it to who has both', async () => {
    const user = await server.signUp();
    const { code } = await protect(user);

    const asked = await failure(enter(user));
    expect(asked.code).toBe('second_factor_required');
    expect(await codeOf(enter(user, '000000'))).toBe('wrong_code');
    // Who does not have the password learns nothing about the codes.
    expect(await codeOf(enter(user, code(), { password: 'un-altra-password' }))).toBe(
      'invalid_credentials',
    );

    // As the apps show it, in two groups.
    const now = code();
    const typed = `${now.slice(0, 3)} ${now.slice(3)}`;
    expect(await enter(user, typed)).toHaveProperty('tokens');
    expect(await register(user)).toEqual([
      'auth.login',
      'auth.login',
      'auth.second_factor_failed',
      'auth.second_factor_asked',
      'auth.second_factor_enabled',
      'auth.register',
    ]);
  });

  it('accepts each code once, whoever has seen it', async () => {
    const user = await server.signUp();
    const { code } = await protect(user);
    const seen = code();
    expect(await enter(user, seen)).toHaveProperty('tokens');
    expect(await codeOf(enter(user, seen))).toBe('wrong_code');
    // Nor the one of before, which the one just used has made old.
    expect(await codeOf(enter(user, code(-1)))).toBe('wrong_code');
    expect(await enter(user, code(1))).toHaveProperty('tokens');
  });

  it('accepts one of two people who type the same code together', async () => {
    const user = await server.signUp();
    const { code } = await protect(user);
    const both = await Promise.allSettled([enter(user, code()), enter(user, code())]);
    expect(both.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
  });

  it('lets in with a recovery code, once each', async () => {
    const user = await server.signUp();
    const { recoveryCodes } = await protect(user);
    const [first = '', second = ''] = recoveryCodes;
    expect(await enter(user, first.toLowerCase().replaceAll('-', ' '))).toHaveProperty('tokens');
    expect(await codeOf(enter(user, first))).toBe('wrong_code');
    expect((await overview(user)).secondFactor.recoveryCodes).toBe(9);
    expect(await register(user)).toContain('auth.recovery_code_used');

    const renew = (code: string, password = PASSWORD) =>
      user.api.call(API.renewRecoveryCodes, { body: { password, code } });
    expect(await codeOf(renew(second, 'un-altra-password'))).toBe('invalid_credentials');
    const renewed = await renew(second);
    expect(renewed.recoveryCodes).toHaveLength(10);
    expect((await overview(user)).secondFactor.recoveryCodes).toBe(10);
    expect(await codeOf(enter(user, recoveryCodes[2]))).toBe('wrong_code');
    expect(await enter(user, renewed.recoveryCodes[0])).toHaveProperty('tokens');
  });

  it('stops who tries many codes, from wherever they try, and warns the user', async () => {
    const user = await server.signUp();
    const { code } = await protect(user);
    const guess = (attempt: number) =>
      enter(user, String(attempt).padStart(6, '0'), {
        device: STRANGER,
        ip: `203.0.113.${attempt + 1}`,
      });
    for (const attempt of [0, 1, 2, 3, 4]) expect(await codeOf(guess(attempt))).toBe('wrong_code');
    expect(await codeOf(guess(5))).toBe('rate_limited');
    const { items } = await user.api.call(API.listNotifications, { query: {} });
    const warnings = items.filter(
      ({ title }) => title === "Qualcuno conosce la password dell'account",
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.body).toContain('Computer ignoto');
    expect((await overview(user)).failedSignIns).toBe(5);

    // The right one has to wait too, or a lucky guess would go through.
    expect(await codeOf(enter(user, code()))).toBe('rate_limited');
    // Redis counts the time by itself.
    if (!process.env.TEST_REDIS_URL) {
      const again = await later(user, 16 * MINUTE);
      expect(await enter(again, code())).toHaveProperty('tokens');
    }
  });

  it('says when somebody knew the password, until it is changed', async () => {
    const user = await server.signUp();
    const { code } = await protect(user);
    // The user, who had to look for the phone.
    expect(await codeOf(enter(user, undefined, { ip: '198.51.100.1' }))).toBe(
      'second_factor_required',
    );
    expect(await enter(user, code(), { ip: '198.51.100.1' })).toHaveProperty('tokens');
    const quiet = await later(user, 16 * MINUTE);
    expect((await overview(quiet)).passwordKnown).toBeNull();

    expect(await codeOf(enter(user, undefined, { ip: '203.0.113.77', device: STRANGER }))).toBe(
      'second_factor_required',
    );
    // They may still be typing the code.
    expect((await overview(quiet)).passwordKnown).toBeNull();
    const warned = await later(quiet, 16 * MINUTE);
    expect((await overview(warned)).passwordKnown).toMatchObject({ device: 'Computer ignoto' });
    const { items } = await warned.api.call(API.listSuggestions);
    expect(items[0]).toMatchObject({
      kind: 'problem',
      title: 'Qualcuno conosce la sua password',
      action: { type: 'open', data: { screen: 'password' } },
    });
    expect(items[0]?.text).toContain('Computer ignoto');

    await warned.api.call(API.changePassword, {
      body: { currentPassword: PASSWORD, newPassword: 'treno-lampada-77' },
    });
    expect((await overview(warned)).passwordKnown).toBeNull();
    expect((await warned.api.call(API.listSuggestions)).items).not.toContainEqual(
      expect.objectContaining({ title: 'Qualcuno conosce la sua password' }),
    );
  });

  it('is turned off with the password and a code, never with one of the two', async () => {
    const user = await server.signUp();
    const { code } = await protect(user);
    const remove = (password: string, typed: string) =>
      user.api.call(API.removeSecondFactor, { body: { password, code: typed } });
    expect(await codeOf(remove('un-altra-password', code()))).toBe('invalid_credentials');
    expect(await codeOf(remove(PASSWORD, '000000'))).toBe('wrong_code');
    await remove(PASSWORD, code());
    expect(await titles(user)).toContain('Secondo fattore spento');
    expect(await enter(user)).toHaveProperty('tokens');
    expect(await codeOf(remove(PASSWORD, code()))).toBe('conflict');
  });

  it('is still asked after choosing a new password: who reads the mail stays out', async () => {
    const user = await server.signUp();
    const { code } = await protect(user);
    const { link } = await server.container.auth.createResetLink(user.user.id);
    const token = /#token=([\w-]+)/.exec(link)?.[1] ?? '';
    const password = 'nuova-chiave-segreta-7';
    await server.client().call(API.resetPassword, { body: { token, password } });
    expect(await codeOf(enter(user, undefined, { password }))).toBe('second_factor_required');
    expect(await enter(user, code(), { password })).toHaveProperty('tokens');
  });

  it('keeps the key encrypted, and of the recovery codes only what recognises them', async () => {
    const user = await server.signUp();
    const { secret, recoveryCodes } = await protect(user);
    const { rows } = await server.db.query('select * from second_factors where user_id = $1', [
      user.user.id,
    ]);
    const stored = JSON.stringify(rows);
    expect(rows).toHaveLength(1);
    expect(stored).not.toContain(secret);
    for (const code of recoveryCodes) expect(stored).not.toContain(code);
    // Nor do they leave with the data of the user.
    const exported = await user.api.download(API.exportData);
    expect(new TextDecoder().decode(exported.data)).not.toContain('recovery_codes');
  });
});

describe('the length of the sessions', () => {
  it('is what the user chooses, at once also for who is already in', async () => {
    const user = await server.signUp();
    const days = (iso: string) =>
      Math.round((Date.parse(iso) - server.clock.now().getTime()) / DAY);
    expect(days(user.tokens.refreshTokenExpiresAt)).toBe(60);
    const other = server.asUser(await enter(user));

    await user.api.call(API.updateSettings, { body: { sessionDays: 7 } });
    expect(days((await enter(user)).tokens.refreshTokenExpiresAt)).toBe(7);
    const { items } = await user.api.call(API.listAudit, { query: { area: 'settings' } });
    expect(items[0]).toMatchObject({ action: 'settings.session_days_changed', target: '7' });

    // A phone left in a drawer for eight days, which had signed in when they were sixty.
    server.clock.advance(8 * DAY);
    const back = server.client().call(API.refresh, {
      body: { refreshToken: other.tokens.refreshToken },
    });
    expect(await codeOf(back)).toBe('unauthenticated');
  });

  it('accepts only the lengths that are offered', async () => {
    const { api } = await server.signUp();
    const wrong = api.call(API.updateSettings, { body: { sessionDays: 3650 as 60 } });
    expect(await codeOf(wrong)).toBe('validation_error');
  });
});

describe('the overview', () => {
  it('counts what JARVIS may do', async () => {
    const user = await server.signUp();
    const { tools: before, ...rest } = await overview(user);
    expect(rest).toEqual({
      lockedAt: null,
      secondFactor: { enabledAt: null, recoveryCodes: 0 },
      passwordKnown: null,
      failedSignIns: 0,
      services: [],
      computers: 0,
      siri: null,
    });
    expect(before).toMatchObject({ off: 0, always: 0 });
    await user.api.call(API.setToolRule, {
      params: { name: 'note_delete' },
      body: { rule: 'never' },
    });
    await user.api.call(API.setToolRule, {
      params: { name: 'todo_create' },
      body: { rule: 'always_allow' },
    });
    await codeOf(enter(user, undefined, { password: 'un-altra-password' }));
    expect(await overview(user)).toMatchObject({
      tools: { total: before.total, off: 1, always: 1 },
      failedSignIns: 1,
    });
  });
});
