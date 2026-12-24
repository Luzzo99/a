import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

/** Random URL-safe secret. 32 bytes are out of reach of any guessing attack. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** For high-entropy tokens only: passwords need a slow hash. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Encrypts secrets at rest with AES-256-GCM. The context (owner and purpose) is authenticated: a
 * value copied to another row does not decrypt. The key id allows rotating keys gradually.
 */
export class SecretBox {
  constructor(private readonly keys: readonly { id: string; key: Buffer }[]) {
    if (keys.length === 0) throw new Error('No encryption keys');
  }

  encrypt(plaintext: string, context: string): string {
    const { id, key } = this.keys[0] as { id: string; key: Buffer };
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return ['v1', id, iv, cipher.getAuthTag(), data]
      .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
      .join('.');
  }

  decrypt(value: string, context: string): string {
    const [version, id, iv, tag, data] = value.split('.');
    const entry = this.keys.find((candidate) => candidate.id === id);
    if (version !== 'v1' || !entry || !iv || !tag || data === undefined) {
      throw new Error('Encrypted value has an unknown format or key');
    }
    const decipher = createDecipheriv('aes-256-gcm', entry.key, Buffer.from(iv, 'base64url'), {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}

/** Pseudonym of a user for the AI provider: stable, but useless outside this server. */
export function userReference(userId: string, secret: Uint8Array): string {
  return createHmac('sha256', secret).update(`user-ref:${userId}`).digest('hex').slice(0, 32);
}
