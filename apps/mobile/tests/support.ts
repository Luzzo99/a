import type { AuthResponse, ServerCapabilities, TokenPair, User } from '@jarvis/types';
import { startSession } from '@/services/session';

export const user: User = {
  id: '5d1a3f9e-6c0b-4b3e-9a55-0d6f5a1c2b3d',
  email: 'anna@example.com',
  displayName: 'Anna',
  locale: 'it',
  timezone: 'Europe/Rome',
  plan: 'free',
  aiConsentAt: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
};

/** What a server without any key can do. */
export const capabilities: ServerCapabilities = {
  version: '1',
  ai: 'demo',
  standalone: false,
  voiceRealtime: false,
  naturalVoice: null,
  ears: null,
  speech: false,
  webSearch: false,
  siri: false,
  images: false,
  signUp: true,
  passwordReset: false,
  privacyUrl: null,
  termsUrl: null,
  supportEmail: null,
  push: { ios: false, android: false, web: null },
  integrations: [],
};

/** Tokens valid for `minutes`. A negative number makes one that has already expired. */
export const tokens = (name: string, minutes = 15): TokenPair => ({
  accessToken: `${name}-access`,
  accessTokenExpiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
  refreshToken: `${name}-refresh`,
  refreshTokenExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
});

export const session = (name = 'first', minutes = 15): AuthResponse => ({
  user,
  tokens: tokens(name, minutes),
});

export const signIn = (name?: string, minutes?: number) => startSession(session(name, minutes));

/** Lets everything that is only waiting for an answer go on. */
export async function settle(turns = 40): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
}
