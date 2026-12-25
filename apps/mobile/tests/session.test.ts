import { AppError, ConnectionError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import {
  api,
  endSession,
  onSessionEnd,
  restoreSession,
  signOut,
  useSession,
} from '@/services/session';
import { kept } from './fakes/secure-store';
import { session, signIn, tokens, user } from './support';

const ended = jest.fn();
onSessionEnd(ended);

beforeEach(async () => {
  await endSession();
  ended.mockClear();
  server.reset();
  server.on(API.getMe, user);
});

const stored = () => JSON.parse(kept.get('jarvis-session')?.value ?? 'null');

describe('the session', () => {
  it('is kept in the protected storage, never copied to another device', async () => {
    await signIn();
    expect(useSession.getState()).toMatchObject({ status: 'signedIn', user });
    expect(stored()).toMatchObject({ accessToken: 'first-access', refreshToken: 'first-refresh' });
    expect(kept.get('jarvis-session')?.options).toEqual({
      keychainAccessible: 'after-first-unlock-this-device-only',
    });
  });

  it('opens again without a network, and learns who the user is later', async () => {
    kept.set('jarvis-session', { value: JSON.stringify(tokens('kept')), options: null });
    server.offline = true;
    await restoreSession();
    expect(useSession.getState()).toMatchObject({ status: 'signedIn', user: null });
    server.offline = false;
    await restoreSession();
    expect(useSession.getState().user).toEqual(user);
    expect(server.received(API.getMe)[0]?.token).toBe('kept-access');
  });

  it.each([null, 'not json', '{"accessToken":"a"}'])('is closed when %s is kept', async (value) => {
    if (value) kept.set('jarvis-session', { value, options: null });
    await restoreSession();
    expect(useSession.getState().status).toBe('signedOut');
  });

  it('forgets everything when the user leaves, even if the server cannot be told', async () => {
    await signIn();
    server.offline = true;
    await signOut();
    expect(kept.size).toBe(0);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(useSession.getState()).toMatchObject({
      status: 'signedOut',
      user: null,
      expired: false,
    });
  });
});

describe('the renewal of the tokens', () => {
  it('happens once for all the requests that need it', async () => {
    await signIn('old', -1);
    server.on(API.refresh, () => session('new'));
    await Promise.all([api.call(API.getMe), api.call(API.getMe), api.call(API.getMe)]);
    expect(server.received(API.refresh).map(({ body }) => body)).toEqual([
      { refreshToken: 'old-refresh' },
    ]);
    expect(server.received(API.getMe).map(({ token }) => token)).toEqual(
      Array.from({ length: 3 }, () => 'new-access'),
    );
    expect(stored().refreshToken).toBe('new-refresh');
  });

  it('happens when the server refuses a token that looked good', async () => {
    await signIn('old');
    server.on(API.refresh, () => session('new'));
    server.on(API.getMe, ({ token }) => {
      if (token === 'old-access') throw new AppError('unauthenticated', 'Scaduto');
      return user;
    });
    expect(await api.call(API.getMe)).toEqual(user);
  });

  it('uses the tokens already renewed by another tab or by the background task', async () => {
    await signIn('old', -1);
    kept.set('jarvis-session', { value: JSON.stringify(tokens('other')), options: null });
    await api.call(API.getMe);
    expect(server.received(API.refresh)).toEqual([]);
    expect(server.received(API.getMe)[0]?.token).toBe('other-access');
  });

  it('never puts back older tokens, when a page wakes up with an old answer', async () => {
    await signIn('old', -1);
    server.on(API.refresh, () => {
      // Meanwhile another page has gone on.
      kept.set('jarvis-session', { value: JSON.stringify(tokens('latest', 20)), options: null });
      return session('late', 15);
    });
    await api.call(API.getMe);
    expect(server.received(API.getMe)[0]?.token).toBe('latest-access');
    expect(stored().refreshToken).toBe('latest-refresh');
  });

  it('does not open again the session of who has left meanwhile', async () => {
    await signIn('old', -1);
    server.on(API.refresh, async () => {
      await endSession();
      return session('late');
    });
    server.on(API.getMe, () => {
      throw new AppError('unauthenticated', 'Accedi');
    });
    await expect(api.call(API.getMe)).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(kept.size).toBe(0);
    expect(useSession.getState().status).toBe('signedOut');
  });

  it('closes the session when the server no longer accepts it', async () => {
    await signIn('old', -1);
    server.on(API.refresh, () => {
      throw new AppError('session_revoked', 'Sessione chiusa');
    });
    server.on(API.getMe, ({ token }) => {
      expect(token).toBeNull();
      throw new AppError('unauthenticated', 'Accedi');
    });
    await expect(api.call(API.getMe)).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(useSession.getState()).toMatchObject({ status: 'signedOut', expired: true });
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('does not close it only because the network is missing', async () => {
    await signIn('old', -1);
    server.offline = true;
    await expect(api.call(API.getMe)).rejects.toBeInstanceOf(ConnectionError);
    expect(useSession.getState().status).toBe('signedIn');
    expect(stored().refreshToken).toBe('old-refresh');
  });

  it('never happens because of a wrong password', async () => {
    await signIn();
    server.on(API.changePassword, () => {
      throw new AppError('invalid_credentials', 'Password errata');
    });
    const body = { currentPassword: 'sbagliata', newPassword: 'una-nuova-password' };
    await expect(api.call(API.changePassword, { body })).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
    expect(useSession.getState().status).toBe('signedIn');
  });
});
