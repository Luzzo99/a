import { API, TokenPairSchema, type AuthResponse, type TokenPair, type User } from '@jarvis/types';
import { ApiClient, isAppError, type HttpFetch } from '@jarvis/shared';
import { create } from 'zustand';
import { secureStorage } from './secure-storage';
import { server } from './server';

const KEY = 'jarvis-session';
/** Tokens are renewed a little early, so that a slow request does not arrive with an expired one. */
const EARLY_MS = 30_000;

interface SessionState {
  status: 'loading' | 'signedOut' | 'signedIn';
  user: User | null;
  /** Why the session ended, when it was not the user who closed it. */
  expired: boolean;
}

export const useSession = create<SessionState>(() => ({
  status: 'loading',
  user: null,
  expired: false,
}));

let tokens: TokenPair | null = null;
let renewal: Promise<TokenPair | null> | null = null;
const endings = new Set<() => void>();

/** Runs when the user leaves the account, to forget what belongs to them. */
export function onSessionEnd(listener: () => void): void {
  endings.add(listener);
}

const http: HttpFetch = (url, request) => fetch(url, request as RequestInit);

/** For the operations that work without signing in, including the renewal of the tokens. */
export const publicApi = new ApiClient({ baseUrl: () => server.url, fetch: http });
export const api = new ApiClient({ baseUrl: () => server.url, fetch: http, accessToken });

async function read(): Promise<TokenPair | null> {
  const stored = await secureStorage.get(KEY).catch(() => null);
  if (!stored) return null;
  try {
    return TokenPairSchema.parse(JSON.parse(stored));
  } catch {
    return null;
  }
}

const expiry = (pair: TokenPair) => Date.parse(pair.accessTokenExpiresAt);

async function accessToken(rejected: string | null): Promise<string | null> {
  const usable = (pair: TokenPair | null) =>
    pair && pair.accessToken !== rejected && expiry(pair) - EARLY_MS > Date.now();
  if (!tokens) return null;
  if (usable(tokens)) return tokens.accessToken;
  renewal ??= renew(usable).finally(() => {
    renewal = null;
  });
  return (await renewal)?.accessToken ?? null;
}

async function renew(usable: (pair: TokenPair | null) => unknown): Promise<TokenPair | null> {
  // Another tab of the browser, or the background task, may have renewed them already.
  const stored = await read();
  if (stored) tokens = stored;
  if (!tokens || usable(tokens)) return tokens;
  const spent = tokens;
  try {
    const renewed = await publicApi.call(API.refresh, {
      body: { refreshToken: spent.refreshToken },
    });
    const latest = await read();
    // Meanwhile the user has left.
    if (tokens !== spent) return tokens;
    // A page that the browser had put to sleep receives its answer after another one has gone on.
    if (latest && expiry(latest) > expiry(renewed.tokens)) return (tokens = latest);
    tokens = renewed.tokens;
    await secureStorage.set(KEY, JSON.stringify(tokens));
    useSession.setState({ user: renewed.user });
    return tokens;
  } catch (error) {
    // A server that cannot be reached is not a reason to sign the user out.
    if (tokens === spent && isAppError(error) && error.status === 401) {
      await endSession({ expired: true });
      return null;
    }
    throw error;
  }
}

/** Opens the session kept on the phone. Works without a network too. */
export async function restoreSession(): Promise<void> {
  tokens = await read();
  if (!tokens) {
    useSession.setState({ status: 'signedOut' });
    return;
  }
  useSession.setState({ status: 'signedIn' });
  const user = await api.call(API.getMe).catch(() => null);
  if (user && tokens) useSession.setState({ user });
}

export async function startSession({ user, tokens: received }: AuthResponse): Promise<void> {
  tokens = received;
  await secureStorage.set(KEY, JSON.stringify(received));
  useSession.setState({ status: 'signedIn', user, expired: false });
}

export async function endSession({ expired = false } = {}): Promise<void> {
  tokens = null;
  await secureStorage.remove(KEY).catch(() => undefined);
  for (const listener of endings) listener();
  useSession.setState({ status: 'signedOut', user: null, expired });
}

export async function signOut(): Promise<void> {
  // The phone forgets the session even when the server cannot be told.
  await api.call(API.logout).catch(() => undefined);
  await endSession();
}
