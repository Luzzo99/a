import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { jwtVerify, importJWK, type JWTPayload } from 'jose';
import {
  SafeFetcher,
  type SafeFetchOptions,
  type SafeResponse,
} from '../../src/security/safe-fetch';

/** A browser that asked for the notifications, with the keys that only it has. */
export class FakeBrowser {
  private readonly pair = createECDH('prime256v1');
  private readonly auth = randomBytes(16);
  readonly subscription: string;

  constructor(readonly endpoint = `https://web.push.apple.com/${randomBytes(8).toString('hex')}`) {
    this.pair.generateKeys();
    this.subscription = JSON.stringify({
      endpoint,
      expirationTime: null,
      keys: {
        p256dh: this.pair.getPublicKey('base64url'),
        auth: this.auth.toString('base64url'),
      },
    });
  }

  /** What the browser gives to its page: RFC 8291, from the side of who receives. */
  read(message: Buffer): unknown {
    const salt = message.subarray(0, 16);
    const keyLength = message[20] ?? 0;
    const theirs = message.subarray(21, 21 + keyLength);
    const data = message.subarray(21 + keyLength);
    const derive = (secret: Uint8Array, from: Uint8Array, info: Buffer, length: number) =>
      Buffer.from(hkdfSync('sha256', secret, from, info, length));
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), this.pair.getPublicKey(), theirs]);
    const secret = derive(this.pair.computeSecret(theirs), this.auth, info, 32);
    const decipher = createDecipheriv(
      'aes-128-gcm',
      derive(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
      derive(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
    );
    decipher.setAuthTag(data.subarray(-16));
    const text = Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
    if (text.at(-1) !== 2) throw new Error('The last block must say that it is the last');
    return JSON.parse(text.subarray(0, -1).toString('utf8'));
  }
}

interface Delivery {
  url: string;
  headers: Record<string, string>;
  body: Buffer;
}

/** The services of Apple, Google and Mozilla, all in one. */
export class FakePushService extends SafeFetcher {
  readonly received: Delivery[] = [];
  statuses: number[] = [];

  override async fetch(url: string, options: SafeFetchOptions = {}): Promise<SafeResponse> {
    this.received.push({
      url,
      headers: options.headers ?? {},
      body: Buffer.from(options.body ?? ''),
    });
    const status = this.statuses.shift() ?? 201;
    return { status, headers: {}, url, body: Buffer.alloc(0), truncated: false, text: () => '' };
  }

  /** Who says it has sent it, if the signature is the one of the key in the request. */
  async signerOf({ headers }: Delivery): Promise<{ key: string; claims: JWTPayload }> {
    const [, token = '', key = ''] =
      /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(headers.authorization ?? '') ?? [];
    const point = Buffer.from(key, 'base64url');
    const x = point.subarray(1, 33).toString('base64url');
    const y = point.subarray(33).toString('base64url');
    const { payload } = await jwtVerify(
      token,
      await importJWK({ kty: 'EC', crv: 'P-256', x, y }, 'ES256'),
    );
    return { key, claims: payload };
  }
}
