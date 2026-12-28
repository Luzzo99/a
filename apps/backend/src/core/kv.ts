import type { Redis } from 'ioredis';

/** Short-lived shared state: counters, one-time codes, live text of running answers. */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Reads and deletes in one step, so that a one-time code cannot be used twice. */
  take(key: string): Promise<string | null>;
  append(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Adds to a counter that resets `ttlSeconds` after its first increment. */
  increment(key: string, ttlSeconds: number): Promise<{ count: number; resetSeconds: number }>;
  delete(key: string): Promise<void>;
  /** Deletes only what still holds this value, in one step. False when it was no longer there. */
  release(key: string, value: string): Promise<boolean>;
  ping(): Promise<void>;
  close(): Promise<void>;
}

const SWEEP_INTERVAL_MS = 60_000;

/** Used when Redis is not configured. Correct only with a single server process. */
export class MemoryKeyValueStore implements KeyValueStore {
  private readonly entries = new Map<string, { value: string; expiresAt: number }>();
  private readonly sweeper: NodeJS.Timeout;

  constructor(private readonly now: () => number = Date.now) {
    this.sweeper = setInterval(() => {
      const current = this.now();
      for (const [key, entry] of this.entries) {
        if (entry.expiresAt <= current) this.entries.delete(key);
      }
    }, SWEEP_INTERVAL_MS);
    this.sweeper.unref();
  }

  private live(key: string) {
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  async get(key: string) {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds: number) {
    this.entries.set(key, { value, expiresAt: this.now() + ttlSeconds * 1000 });
  }

  async take(key: string) {
    const value = this.live(key)?.value ?? null;
    this.entries.delete(key);
    return value;
  }

  async append(key: string, value: string, ttlSeconds: number) {
    await this.set(key, (this.live(key)?.value ?? '') + value, ttlSeconds);
  }

  async increment(key: string, ttlSeconds: number) {
    const entry = this.live(key);
    const count = Number(entry?.value ?? 0) + 1;
    const expiresAt = entry?.expiresAt ?? this.now() + ttlSeconds * 1000;
    this.entries.set(key, { value: String(count), expiresAt });
    return { count, resetSeconds: Math.max(1, Math.ceil((expiresAt - this.now()) / 1000)) };
  }

  async delete(key: string) {
    this.entries.delete(key);
  }

  async release(key: string, value: string) {
    return this.live(key)?.value === value && this.entries.delete(key);
  }

  async ping() {
    return undefined;
  }

  async close() {
    clearInterval(this.sweeper);
    this.entries.clear();
  }
}

const INCREMENT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('TTL', KEYS[1]) }`;

const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])`;

export class RedisKeyValueStore implements KeyValueStore {
  constructor(private readonly redis: Redis) {}

  async get(key: string) {
    return this.redis.get(key);
  }

  async set(key: string, value: string, ttlSeconds: number) {
    await this.redis.set(key, value, 'EX', ttlSeconds);
  }

  async take(key: string) {
    return this.redis.getdel(key);
  }

  async append(key: string, value: string, ttlSeconds: number) {
    await this.redis.multi().append(key, value).expire(key, ttlSeconds).exec();
  }

  async increment(key: string, ttlSeconds: number) {
    const [count, ttl] = (await this.redis.eval(INCREMENT_SCRIPT, 1, key, ttlSeconds)) as [
      number,
      number,
    ];
    return { count, resetSeconds: Math.max(1, ttl) };
  }

  async delete(key: string) {
    await this.redis.del(key);
  }

  async release(key: string, value: string) {
    return (await this.redis.eval(RELEASE_SCRIPT, 1, key, value)) === 1;
  }

  async ping() {
    await this.redis.ping();
  }

  async close() {
    await this.redis.quit().catch(() => this.redis.disconnect());
  }
}
