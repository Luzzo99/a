import { connect, constants, type ClientHttp2Session } from 'node:http2';
import { AppError, type Clock } from '@jarvis/shared';
import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';
import type { Config } from '../core/config';

export interface PushMessage {
  id: string;
  title: string;
  body: string;
  data: Record<string, string>;
  /** Wakes the phone even when it is saving battery. For what the user is waiting for. */
  urgent: boolean;
}

export interface PushTarget {
  token: string;
  environment: 'development' | 'production';
}

/** `unregistered`: the app was removed or the token expired, so the token must be deleted. */
export type PushOutcome = 'sent' | 'unregistered' | 'rejected';

export interface PushSender {
  send(target: PushTarget, message: PushMessage): Promise<PushOutcome>;
  close(): Promise<void>;
}

const REQUEST_TIMEOUT_MS = 10_000;

const APNS_HOSTS = {
  production: 'https://api.push.apple.com',
  development: 'https://api.sandbox.push.apple.com',
};
/** Apple accepts a token for an hour and complains if it changes more often than every 20 minutes. */
const APNS_TOKEN_MS = 45 * 60_000;
const APNS_GONE = new Set([
  'Unregistered',
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
  'ExpiredToken',
]);

export class ApnsSender implements PushSender {
  private token: { value: string; issuedAt: number } | undefined;
  private readonly sessions = new Map<string, ClientHttp2Session>();

  constructor(
    private readonly config: NonNullable<Config['apns']>,
    private readonly clock: Clock,
    private readonly hosts: Record<PushTarget['environment'], string> = APNS_HOSTS,
    private readonly ca?: string,
  ) {}

  private async authorization(): Promise<string> {
    const now = this.clock().getTime();
    if (!this.token || now - this.token.issuedAt > APNS_TOKEN_MS) {
      const key = await importPKCS8(this.config.key, 'ES256');
      const value = await new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', kid: this.config.keyId })
        .setIssuer(this.config.teamId)
        .setIssuedAt(Math.floor(now / 1000))
        .sign(key);
      this.token = { value, issuedAt: now };
    }
    return `bearer ${this.token.value}`;
  }

  private session(host: string): ClientHttp2Session {
    const open = this.sessions.get(host);
    if (open && !open.closed && !open.destroyed) return open;
    const session = connect(host, this.ca ? { ca: this.ca } : undefined);
    const forget = () => {
      if (this.sessions.get(host) === session) this.sessions.delete(host);
    };
    // Errors also reach the pending requests: here it is enough to open a new connection next time.
    session.on('error', forget);
    session.on('goaway', forget);
    session.on('close', forget);
    session.unref();
    this.sessions.set(host, session);
    return session;
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
    const authorization = await this.authorization();
    const payload = JSON.stringify({
      aps: {
        alert: { title: message.title, body: message.body },
        sound: 'default',
        'thread-id': message.data.screen ?? 'jarvis',
        'interruption-level': message.urgent ? 'time-sensitive' : 'active',
      },
      ...message.data,
    });
    const { status, body } = await new Promise<{ status: number; body: string }>(
      (resolve, reject) => {
        const request = this.session(this.hosts[target.environment]).request({
          [constants.HTTP2_HEADER_METHOD]: 'POST',
          [constants.HTTP2_HEADER_PATH]: `/3/device/${encodeURIComponent(target.token)}`,
          authorization,
          'apns-topic': this.config.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': message.urgent ? '10' : '5',
          'apns-collapse-id': message.id,
          'apns-expiration': String(Math.floor(this.clock().getTime() / 1000) + 86_400),
        });
        let responseStatus = 0;
        let responseBody = '';
        request.setEncoding('utf8');
        request.setTimeout(REQUEST_TIMEOUT_MS, () => request.close(constants.NGHTTP2_CANCEL));
        request.on('response', (headers) => {
          responseStatus = headers[':status'] ?? 0;
        });
        request.on('data', (chunk: string) => {
          responseBody += chunk;
        });
        request.on('error', reject);
        request.on('close', () => resolve({ status: responseStatus, body: responseBody }));
        request.end(payload);
      },
    ).catch((error: unknown) => {
      throw new AppError('integration_error', 'APNs non raggiungibile', { cause: error });
    });

    if (status === 200) return 'sent';
    const reason = /"reason"\s*:\s*"(\w+)"/.exec(body)?.[1] ?? '';
    if (status === 410 || APNS_GONE.has(reason)) return 'unregistered';
    if (reason === 'ExpiredProviderToken' || reason === 'InvalidProviderToken') {
      this.token = undefined;
    }
    if (status === 0 || status === 429 || status >= 500 || reason === 'ExpiredProviderToken') {
      throw new AppError('integration_error', `APNs ha risposto ${status} ${reason}`);
    }
    return 'rejected';
  }

  async close(): Promise<void> {
    for (const session of this.sessions.values()) session.destroy();
    this.sessions.clear();
  }
}

const FcmTokenSchema = z.object({ access_token: z.string(), expires_in: z.number() });

export class FcmSender implements PushSender {
  private token: { value: string; expiresAt: number } | undefined;

  constructor(
    private readonly config: NonNullable<Config['fcm']>,
    private readonly clock: Clock,
    private readonly urls = {
      token: 'https://oauth2.googleapis.com/token',
      api: 'https://fcm.googleapis.com',
    },
  ) {}

  private async accessToken(): Promise<string> {
    const now = this.clock().getTime();
    if (this.token && this.token.expiresAt - now > 60_000) return this.token.value;
    const key = await importPKCS8(this.config.privateKey, 'RS256');
    const issuedAt = Math.floor(now / 1000);
    const assertion = await new SignJWT({
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(this.config.clientEmail)
      .setAudience('https://oauth2.googleapis.com/token')
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + 3_600)
      .sign(key);
    const response = await this.request(this.urls.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });
    if (!response.ok) {
      throw new AppError('integration_error', `Google ha rifiutato l'accesso (${response.status})`);
    }
    const parsed = FcmTokenSchema.parse(await response.json());
    this.token = { value: parsed.access_token, expiresAt: now + parsed.expires_in * 1000 };
    return parsed.access_token;
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      throw new AppError('integration_error', 'FCM non raggiungibile', { cause: error });
    }
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
    const token = await this.accessToken();
    const response = await this.request(
      `${this.urls.api}/v1/projects/${this.config.projectId}/messages:send`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: target.token,
            notification: { title: message.title, body: message.body },
            data: message.data,
            android: {
              priority: message.urgent ? 'HIGH' : 'NORMAL',
              ttl: '86400s',
              collapse_key: message.id,
              notification: { tag: message.id, channel_id: 'default', sound: 'default' },
            },
          },
        }),
      },
    );
    if (response.ok) return 'sent';
    const body = await response.text();
    if (response.status === 404 || body.includes('UNREGISTERED')) return 'unregistered';
    if (response.status === 401) this.token = undefined;
    if (response.status === 401 || response.status === 429 || response.status >= 500) {
      throw new AppError('integration_error', `FCM ha risposto ${response.status}`);
    }
    // INVALID_ARGUMENT about the token means it is malformed and will never work.
    return /registration token/i.test(body) ? 'unregistered' : 'rejected';
  }

  async close(): Promise<void> {
    this.token = undefined;
  }
}
