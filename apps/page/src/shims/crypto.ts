import { gcm } from '@noble/ciphers/aes.js';
import { hmac } from '@noble/hashes/hmac.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { Buffer } from './buffer';
import { unavailable } from './unavailable';

/**
 * The part of `node:crypto` that the server uses. The browser has the same algorithms, but only
 * asynchronous, and the code of the server is not.
 */

type Data = string | Uint8Array;
type Encoding = 'hex' | 'base64' | 'base64url';

const bytes = (data: Data) => (typeof data === 'string' ? new TextEncoder().encode(data) : data);

function onlySha256(algorithm: string): void {
  if (algorithm !== 'sha256') throw new Error(`Algorithm not available: ${algorithm}`);
}

interface Incremental {
  update(data: Uint8Array): unknown;
  digest(): Uint8Array;
}

class Digest {
  constructor(private readonly hash: Incremental) {}

  update(data: Data): this {
    this.hash.update(bytes(data));
    return this;
  }

  digest(): Buffer;
  digest(encoding: Encoding): string;
  digest(encoding?: Encoding): Buffer | string {
    const result = Buffer.from(this.hash.digest());
    return encoding ? result.toString(encoding) : result;
  }
}

export function createHash(algorithm: string): Digest {
  onlySha256(algorithm);
  return new Digest(sha256.create());
}

export function createHmac(algorithm: string, key: Data): Digest {
  onlySha256(algorithm);
  return new Digest(hmac.create(sha256, bytes(key)));
}

export function randomBytes(size: number): Buffer {
  const result = Buffer.alloc(size);
  crypto.getRandomValues(result);
  return result;
}

/** From 0 to `max`, which is left out. Every number has the same chance. */
export function randomInt(max: number): number {
  if (!Number.isSafeInteger(max) || max < 1 || max > 2 ** 32) throw new RangeError('Out of range');
  // The last numbers of 32 bits would favour the first results.
  const fair = 2 ** 32 - (2 ** 32 % max);
  for (;;) {
    const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
    if (value < fair) return value % max;
  }
}

export const randomUUID = () => crypto.randomUUID();

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length');
  let difference = 0;
  a.forEach((byte, index) => (difference |= byte ^ (b[index] as number)));
  return difference === 0;
}

export function scrypt(
  password: Data,
  salt: Data,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number },
  done: (error: Error | null, key: Buffer) => void,
): void {
  scryptAsync(bytes(password), bytes(salt), { ...options, dkLen: length }).then(
    (key) => done(null, Buffer.from(key)),
    (error: Error) => done(error, Buffer.alloc(0)),
  );
}

const TAG_LENGTH = 16;

/** Works on the whole text at the end: until then nothing comes out. */
class Gcm {
  private readonly chunks: Uint8Array[] = [];
  private context: Uint8Array | undefined;
  private tag: Uint8Array | undefined;

  constructor(
    algorithm: string,
    private readonly key: Uint8Array,
    private readonly iv: Uint8Array,
    private readonly encrypts: boolean,
  ) {
    if (algorithm !== 'aes-256-gcm' || key.length !== 32) {
      throw new Error(`Cipher not available: ${algorithm}`);
    }
  }

  setAAD(context: Uint8Array): this {
    this.context = context;
    return this;
  }

  setAuthTag(tag: Uint8Array): this {
    if (tag.length !== TAG_LENGTH) throw new TypeError('Invalid authentication tag length');
    this.tag = tag;
    return this;
  }

  getAuthTag(): Buffer {
    if (!this.tag) throw new Error('Not encrypted yet');
    return Buffer.from(this.tag);
  }

  update(data: Data, _encoding?: string): Buffer {
    this.chunks.push(bytes(data));
    return Buffer.alloc(0);
  }

  final(): Buffer {
    const cipher = gcm(this.key, this.iv, this.context);
    const data = Buffer.concat(this.chunks);
    if (!this.encrypts) {
      if (!this.tag) throw new Error('Unable to authenticate data');
      return Buffer.from(cipher.decrypt(Buffer.concat([data, this.tag])));
    }
    const sealed = Buffer.from(cipher.encrypt(data));
    this.tag = sealed.subarray(sealed.length - TAG_LENGTH);
    return sealed.subarray(0, sealed.length - TAG_LENGTH);
  }
}

export const createCipheriv = (algorithm: string, key: Uint8Array, iv: Uint8Array) =>
  new Gcm(algorithm, key, iv, true);
export const createDecipheriv = (algorithm: string, key: Uint8Array, iv: Uint8Array) =>
  new Gcm(algorithm, key, iv, false);

/** Needed only to send notifications to closed pages. */
export { unavailable as createECDH, unavailable as hkdfSync };
