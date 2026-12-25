import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { Semaphore } from '@jarvis/shared';

const KEY_LENGTH = 32;
const SALT_LENGTH = 16;

export interface ScryptCost {
  /** log2 of the CPU/memory cost. 17 means 128 MiB for each hash (OWASP recommendation). */
  logN: number;
  r: number;
  p: number;
}

const DEFAULT_COST: ScryptCost = { logN: 17, r: 8, p: 1 };

/**
 * The same password on every device. While it is shown, an iPhone turns its quotes and double hyphens
 * into the typographic ones; while it is hidden it does not.
 */
const canonical = (password: string) =>
  password
    .normalize('NFKC')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[–—]/g, '--');

function derive(password: string, salt: Buffer, cost: ScryptCost): Promise<Buffer> {
  const options: ScryptOptions = {
    N: 2 ** cost.logN,
    r: cost.r,
    p: cost.p,
    maxmem: 256 * 2 ** cost.logN * cost.r,
  };
  return new Promise((resolve, reject) => {
    scrypt(canonical(password), salt, KEY_LENGTH, options, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

/** Hashes in the form `scrypt$logN$r$p$salt$key`, so the cost can be raised without a migration. */
export class PasswordHasher {
  // Each hash fills a thread and 128 MiB: without a limit a burst of logins exhausts the server.
  private readonly slots = new Semaphore(Math.max(1, Math.min(4, availableParallelism() - 1)));
  private decoy: Promise<string> | undefined;

  constructor(private readonly cost: ScryptCost = DEFAULT_COST) {}

  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_LENGTH);
    const key = await this.slots.run(() => derive(password, salt, this.cost));
    const { logN, r, p } = this.cost;
    return ['scrypt', logN, r, p, salt.toString('base64'), key.toString('base64')].join('$');
  }

  async verify(password: string, stored: string): Promise<{ valid: boolean; outdated: boolean }> {
    const [scheme, logN, r, p, salt, key] = stored.split('$');
    if (scheme !== 'scrypt' || !salt || !key) return { valid: false, outdated: false };
    const cost = { logN: Number(logN), r: Number(r), p: Number(p) };
    const expected = Buffer.from(key, 'base64');
    const actual = await this.slots.run(() => derive(password, Buffer.from(salt, 'base64'), cost));
    const valid = actual.length === expected.length && timingSafeEqual(actual, expected);
    return { valid, outdated: valid && cost.logN < this.cost.logN };
  }

  /** Takes as long as a real check, so timing does not reveal whether an account exists. */
  async verifyDecoy(password: string): Promise<void> {
    this.decoy ??= this.hash(randomBytes(16).toString('hex'));
    await this.verify(password, await this.decoy);
  }
}
