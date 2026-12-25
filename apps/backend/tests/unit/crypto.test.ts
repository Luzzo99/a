import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AccessTokens } from '../../src/security/access-tokens';
import { SecretBox, userReference } from '../../src/security/crypto';
import { PasswordHasher } from '../../src/security/passwords';

const key = (id: string, fill: number) => ({ id, key: Buffer.alloc(32, fill) });

describe('SecretBox', () => {
  const box = new SecretBox([key('k1', 1)]);

  it('encrypts differently every time and decrypts in the same context', () => {
    const first = box.encrypt('segreto', 'integration:a:google');
    expect(first).not.toBe(box.encrypt('segreto', 'integration:a:google'));
    expect(first).not.toContain('segreto');
    expect(box.decrypt(first, 'integration:a:google')).toBe('segreto');
  });

  it('does not decrypt a value moved to another user', () => {
    const value = box.encrypt('segreto', 'integration:a:google');
    expect(() => box.decrypt(value, 'integration:b:google')).toThrow();
  });

  it('detects any change', () => {
    const parts = box.encrypt('segreto', 'x').split('.');
    for (const index of [2, 3, 4]) {
      const changed = [...parts];
      const text = changed[index] as string;
      changed[index] = (text.startsWith('A') ? 'B' : 'A') + text.slice(1);
      expect(() => box.decrypt(changed.join('.'), 'x')).toThrow();
    }
    // A shorter authentication tag would be easier to forge.
    const short = [...parts];
    short[3] = (parts[3] as string).slice(0, 6);
    expect(() => box.decrypt(short.join('.'), 'x')).toThrow();
  });

  it('reads old values after a key rotation', () => {
    const old = box.encrypt('segreto', 'x');
    const rotated = new SecretBox([key('k2', 2), key('k1', 1)]);
    expect(rotated.decrypt(old, 'x')).toBe('segreto');
    expect(rotated.encrypt('nuovo', 'x')).toMatch(/^v1\.k2\./);
    expect(() => new SecretBox([key('k2', 2)]).decrypt(old, 'x')).toThrow(/key/);
  });

  it('gives the AI provider a stable pseudonym', () => {
    const secret = new Uint8Array(32);
    expect(userReference('utente', secret)).toBe(userReference('utente', secret));
    expect(userReference('utente', secret)).not.toContain('utente');
    expect(userReference('utente', new Uint8Array(32).fill(1))).not.toBe(
      userReference('utente', secret),
    );
  });
});

describe('PasswordHasher', () => {
  const hasher = new PasswordHasher({ logN: 10, r: 8, p: 1 });

  it('verifies passwords, also when the same characters are composed differently', async () => {
    const stored = await hasher.hash('perché-no-però');
    expect(stored).toMatch(/^scrypt\$10\$8\$1\$/);
    expect((await hasher.verify('perché-no-però', stored)).valid).toBe(true);
    expect((await hasher.verify('perche-no-pero', stored)).valid).toBe(false);
    expect((await hasher.verify('x', 'formato-sconosciuto')).valid).toBe(false);
  });

  it('recognizes the quotes and the hyphens that an iPhone has changed by itself', async () => {
    const stored = await hasher.hash('l’“orto”—blu');
    expect((await hasher.verify(`l'"orto"--blu`, stored)).valid).toBe(true);
    expect((await hasher.verify(`l'"orto"-blu`, stored)).valid).toBe(false);
  });

  it('reports hashes made with a lower cost', async () => {
    const stored = await hasher.hash('una password');
    const stronger = new PasswordHasher({ logN: 11, r: 8, p: 1 });
    expect(await stronger.verify('una password', stored)).toEqual({ valid: true, outdated: true });
    expect(await stronger.verify('sbagliata', stored)).toEqual({ valid: false, outdated: false });
  });
});

describe('AccessTokens', () => {
  const secret = new TextEncoder().encode('s'.repeat(32));
  let now = new Date('2026-01-01T00:00:00Z');
  const tokens = new AccessTokens(secret, () => now);
  const [userId, sessionId] = [randomUUID(), randomUUID()];

  it('accepts its own tokens until they expire', async () => {
    const { token, expiresAt } = await tokens.issue(userId, sessionId);
    expect(await tokens.verify(token)).toEqual({ userId, sessionId });
    now = new Date(expiresAt.getTime() + 1000);
    await expect(tokens.verify(token)).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('refuses tokens signed by others, without signature or made for something else', async () => {
    now = new Date('2026-01-01T00:00:00Z');
    const { token } = await tokens.issue(userId, sessionId);
    const [, payload] = token.split('.');
    const none = Buffer.from('{"alg":"none","typ":"at+jwt"}').toString('base64url');
    const other = new AccessTokens(new TextEncoder().encode('t'.repeat(32)), () => now);
    for (const bad of [
      '',
      'abc',
      `${none}.${payload}.`,
      (await other.issue(userId, sessionId)).token,
      (await tokens.issue(userId, 'non un codice')).token,
    ]) {
      await expect(tokens.verify(bad)).rejects.toMatchObject({ code: 'unauthenticated' });
    }
  });
});
