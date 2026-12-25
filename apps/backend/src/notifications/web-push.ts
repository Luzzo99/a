import { createCipheriv, createECDH, hkdfSync, randomBytes, type ECDH } from 'node:crypto';
import { AppError, truncate, type Clock } from '@jarvis/shared';
import { importJWK, SignJWT, type CryptoKey, type JWK } from 'jose';
import { z } from 'zod';
import type { Config } from '../core/config';
import type { SafeFetcher } from '../security/safe-fetch';
import type { PushMessage, PushOutcome, PushSender, PushTarget } from './push';

const REQUEST_TIMEOUT_MS = 10_000;
/** At most a day for all of them. */
const TOKEN_MS = 12 * 3_600_000;
/** A notification shows a few lines, and the whole message must fit in 4 KB. */
const MAX_BODY_CHARS = 500;
/** Of an uncompressed point of the curve, and of the secret shared with the browser. */
const POINT_BYTES = 65;
const SECRET_BYTES = 16;

/**
 * Those of Apple, Google, Mozilla and Microsoft, that each browser uses for its own. With any other
 * address this server would send requests on behalf of whoever wrote it.
 */
const SERVICES =
  /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

const bytes = (length: number) =>
  z.string().refine((value) => Buffer.from(value, 'base64url').length === length);
const SubscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }),
  keys: z.object({ p256dh: bytes(POINT_BYTES), auth: bytes(SECRET_BYTES) }),
});
type Subscription = z.infer<typeof SubscriptionSchema>;

/** The address that a browser gives to receive the notifications, as its `PushSubscription`. */
export function readSubscription(text: string): Subscription {
  try {
    const subscription = SubscriptionSchema.parse(JSON.parse(text));
    if (SERVICES.test(new URL(subscription.endpoint).hostname)) return subscription;
  } catch {
    // The same answer for whatever is not an address of a browser.
  }
  throw new AppError('validation_error', 'Questo browser non può ricevere le notifiche');
}

/** The same at every start: a browser accepts notifications only from the key it has met first. */
function deriveKey(secret: Uint8Array): { publicKey: string; jwk: JWK } {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(hkdfSync('sha256', secret, '', 'jarvis web push', 32)));
  const point = ecdh.getPublicKey();
  return {
    publicKey: point.toString('base64url'),
    jwk: {
      kty: 'EC',
      crv: 'P-256',
      d: ecdh.getPrivateKey('base64url'),
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    },
  };
}

function newPair(): ECDH {
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  return pair;
}

/** Only the browser that gave these keys can read it, not its service (RFC 8291). */
export function encryptFor(
  { p256dh, auth }: Subscription['keys'],
  text: string,
  salt = randomBytes(16),
  pair = newPair(),
): Buffer {
  const theirs = Buffer.from(p256dh, 'base64url');
  const ours = pair.getPublicKey();
  const derive = (secret: Uint8Array, from: Uint8Array, info: string | Buffer, length: number) =>
    Buffer.from(hkdfSync('sha256', secret, from, info, length));
  const secret = derive(
    pair.computeSecret(theirs),
    Buffer.from(auth, 'base64url'),
    Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]),
    32,
  );
  const cipher = createCipheriv(
    'aes-128-gcm',
    derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16),
    derive(secret, salt, 'Content-Encoding: nonce\0', 12),
  );
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4_096);
  return Buffer.concat([
    salt,
    size,
    Buffer.from([ours.length]),
    ours,
    cipher.update(text, 'utf8'),
    // The end of the last block.
    cipher.update(Buffer.from([2])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

export interface WebPushOptions {
  config: Pick<Config, 'jwtSecret' | 'publicUrl' | 'contacts'>;
  fetcher: SafeFetcher;
  clock: Clock;
}

/** Reaches the browsers, and the pages that an iPhone keeps on its home screen. */
export class WebPushSender implements PushSender {
  /** What the browsers ask for, to know who will write to them. */
  readonly publicKey: string;
  private readonly key: Promise<CryptoKey | Uint8Array>;
  private readonly tokens = new Map<string, { value: string; issuedAt: number }>();

  constructor(private readonly options: WebPushOptions) {
    const { publicKey, jwk } = deriveKey(options.config.jwtSecret);
    this.publicKey = publicKey;
    this.key = importJWK(jwk, 'ES256');
  }

  private async authorization(service: string): Promise<string> {
    const { clock, config } = this.options;
    const { supportEmail } = config.contacts;
    const now = clock().getTime();
    let token = this.tokens.get(service);
    if (!token || now - token.issuedAt > TOKEN_MS / 2) {
      const value = await new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', typ: 'JWT' })
        .setAudience(service)
        // Whom the service can write to when something goes wrong.
        .setSubject(supportEmail ? `mailto:${supportEmail}` : config.publicUrl)
        .setExpirationTime(Math.floor((now + TOKEN_MS) / 1000))
        .sign(await this.key);
      token = { value, issuedAt: now };
      this.tokens.set(service, token);
    }
    return `vapid t=${token.value}, k=${this.publicKey}`;
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
    const { endpoint, keys } = readSubscription(target.token);
    const { id, title, body, data, urgent } = message;
    const text = JSON.stringify({ id, title, body: truncate(body, MAX_BODY_CHARS), data });
    const { status } = await this.options.fetcher.fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: await this.authorization(new URL(endpoint).origin),
        'content-type': 'application/octet-stream',
        'content-encoding': 'aes128gcm',
        ttl: '86400',
        urgency: urgent ? 'high' : 'normal',
        // Sent twice, it takes the place of the first. At most 32 characters.
        topic: id.replaceAll('-', ''),
      },
      body: encryptFor(keys, text),
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxRedirects: 0,
    });
    if (status >= 200 && status < 300) return 'sent';
    if (status === 404 || status === 410) return 'unregistered';
    if (status === 429 || status >= 500) {
      throw new AppError('integration_error', `Il servizio delle notifiche ha risposto ${status}`);
    }
    return 'rejected';
  }

  async close(): Promise<void> {
    this.tokens.clear();
  }
}
