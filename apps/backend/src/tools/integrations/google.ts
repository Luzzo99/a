import { AppError, type Clock } from '@jarvis/shared';
import type { Scope } from '@jarvis/types';
import { z } from 'zod';
import type { Config } from '../../core/config';

/** Addresses of Google. Tests point them to a local server. */
export interface GoogleUrls {
  authorize: string;
  token: string;
  revoke: string;
  userInfo: string;
  calendar: string;
  gmail: string;
  people: string;
  drive: string;
}

export const GOOGLE_URLS: GoogleUrls = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  userInfo: 'https://openidconnect.googleapis.com/v1/userinfo',
  calendar: 'https://www.googleapis.com/calendar/v3',
  gmail: 'https://gmail.googleapis.com/gmail/v1',
  people: 'https://people.googleapis.com/v1',
  drive: 'https://www.googleapis.com/drive/v3',
};

/** The narrowest Google permission that covers each JARVIS permission. */
export const GOOGLE_SCOPES: Partial<Record<Scope, string>> = {
  'google.calendar:read': 'https://www.googleapis.com/auth/calendar.events.readonly',
  'google.calendar:write': 'https://www.googleapis.com/auth/calendar.events',
  'google.gmail:read': 'https://www.googleapis.com/auth/gmail.readonly',
  'google.gmail:send': 'https://www.googleapis.com/auth/gmail.send',
  'google.contacts:read': 'https://www.googleapis.com/auth/contacts.readonly',
  'google.drive:read': 'https://www.googleapis.com/auth/drive.readonly',
};

export const GoogleCredentialsSchema = z.object({
  refreshToken: z.string(),
  accessToken: z.string(),
  expiresAt: z.number(),
});
export type GoogleCredentials = z.infer<typeof GoogleCredentialsSchema>;

const TokenResponseSchema = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
  scope: z.string().default(''),
});

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 10 * 1024 * 1024;

/** The user removed the access from their Google account: only connecting again helps. */
export class GoogleAccessLost extends AppError {
  constructor() {
    super('integration_not_connected', "L'accesso a Google è stato revocato: ricollega l'account");
  }
}

async function send(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw new AppError('integration_error', 'Google non è raggiungibile in questo momento', {
      cause: error,
    });
  }
}

/** Authorization flow and tokens. */
export class GoogleOAuth {
  constructor(
    private readonly config: NonNullable<Config['google']>,
    private readonly redirectUri: string,
    readonly urls: GoogleUrls,
    private readonly clock: Clock,
  ) {}

  authorizeUrl(input: { state: string; challenge: string; scopes: readonly Scope[] }): string {
    const scopes = input.scopes.flatMap((scope) => GOOGLE_SCOPES[scope] ?? []);
    const url = new URL(this.urls.authorize);
    url.search = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: ['openid', 'email', ...scopes].join(' '),
      state: input.state,
      code_challenge: input.challenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      include_granted_scopes: 'true',
      // Google returns a refresh token only when the consent page is shown.
      prompt: 'consent',
    }).toString();
    return url.toString();
  }

  private async tokenRequest(params: Record<string, string>) {
    const response = await send(this.urls.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        ...params,
      }),
    });
    if (response.ok) return TokenResponseSchema.parse(await response.json());
    const body = await response.text();
    if (body.includes('invalid_grant')) throw new GoogleAccessLost();
    throw new AppError(
      'integration_error',
      `Google ha rifiutato la richiesta (${response.status})`,
      {
        retryable: response.status >= 500,
      },
    );
  }

  async exchange(
    code: string,
    verifier: string,
  ): Promise<{ credentials: GoogleCredentials; scopes: Scope[]; email: string | null }> {
    const token = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: this.redirectUri,
    });
    if (!token.refresh_token) {
      throw new AppError(
        'integration_error',
        'Google non ha concesso un accesso duraturo: riprova',
      );
    }
    // The user can untick single permissions on Google's page.
    const granted = new Set(token.scope.split(' '));
    const scopes = Object.entries(GOOGLE_SCOPES)
      .filter(([, value]) => granted.has(value))
      .map(([scope]) => scope as Scope);
    const profile = await send(this.urls.userInfo, {
      headers: { authorization: `Bearer ${token.access_token}` },
    });
    const { email } = profile.ok
      ? z.object({ email: z.string().optional() }).parse(await profile.json())
      : {};
    return {
      credentials: {
        refreshToken: token.refresh_token,
        accessToken: token.access_token,
        expiresAt: this.clock().getTime() + token.expires_in * 1000,
      },
      scopes,
      email: email ?? null,
    };
  }

  async refresh(credentials: GoogleCredentials): Promise<GoogleCredentials> {
    const token = await this.tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: credentials.refreshToken,
    });
    return {
      refreshToken: token.refresh_token ?? credentials.refreshToken,
      accessToken: token.access_token,
      expiresAt: this.clock().getTime() + token.expires_in * 1000,
    };
  }

  /** Tells Google to forget the authorization, so that the stored token is worthless. */
  async revoke(credentials: GoogleCredentials): Promise<void> {
    await send(this.urls.revoke, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: credentials.refreshToken }),
    });
  }
}

export interface GoogleRequest {
  method?: 'GET' | 'POST' | 'DELETE';
  query?: Record<string, string | number | boolean | string[] | undefined>;
  body?: unknown;
  signal?: AbortSignal;
}

/** Calls Google on behalf of one user, renewing the access token when needed. */
export class GoogleClient {
  constructor(
    readonly urls: GoogleUrls,
    private readonly accessToken: (renew: boolean) => Promise<string>,
  ) {}

  private async request(url: string, options: GoogleRequest): Promise<Response> {
    const target = new URL(url);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item !== undefined) target.searchParams.append(name, String(item));
      }
    }
    const attempt = async (renew: boolean) =>
      send(
        target.toString(),
        {
          method: options.method ?? 'GET',
          headers: {
            authorization: `Bearer ${await this.accessToken(renew)}`,
            ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        },
        options.signal,
      );
    let response = await attempt(false);
    if (response.status === 401) response = await attempt(true);
    if (response.ok) return response;

    const body = await response.text();
    if (response.status === 401) throw new GoogleAccessLost();
    if (response.status === 404 || response.status === 410) {
      throw new AppError('not_found', 'Elemento non trovato su Google');
    }
    if (response.status === 403 && /insufficient|scope/i.test(body)) {
      throw new AppError(
        'forbidden',
        "Google non ha concesso questa autorizzazione: ricollega l'account e selezionala",
      );
    }
    const limited = response.status === 429 || /rateLimitExceeded|quotaExceeded/i.test(body);
    throw new AppError(
      'integration_error',
      limited
        ? 'Google ha ricevuto troppe richieste: riprova tra poco'
        : `Google ha risposto con un errore (${response.status})`,
      { retryable: limited || response.status >= 500 },
    );
  }

  async json<T>(url: string, schema: z.ZodType<T>, options: GoogleRequest = {}): Promise<T> {
    const response = await this.request(url, options);
    const parsed = schema.safeParse(await response.json());
    if (parsed.success) return parsed.data;
    throw new AppError('integration_error', 'Google ha risposto in un formato inatteso', {
      cause: parsed.error,
      retryable: false,
    });
  }

  async run(url: string, options: GoogleRequest = {}): Promise<void> {
    const response = await this.request(url, options);
    await response.body?.cancel();
  }

  async download(url: string, options: GoogleRequest = {}): Promise<Uint8Array> {
    const response = await this.request(url, options);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += (chunk as Uint8Array).length;
      if (size > MAX_BYTES) throw new AppError('payload_too_large', 'Il file supera i 10 MB');
      chunks.push(chunk as Uint8Array);
    }
    return Buffer.concat(chunks);
  }
}
