import { AppError } from '@jarvis/shared';
import type { KeyValueStore } from '../core/kv';

export interface RateLimit {
  limit: number;
  windowSeconds: number;
}

export class RateLimiter {
  constructor(private readonly kv: KeyValueStore) {}

  /** Counts one attempt and fails when the limit for the window is exceeded. */
  async consume(bucket: string, subject: string, { limit, windowSeconds }: RateLimit) {
    const { count, resetSeconds } = await this.kv.increment(
      `rate:${bucket}:${subject}`,
      windowSeconds,
    );
    if (count > limit) {
      throw new AppError('rate_limited', 'Troppe richieste. Riprova tra poco.', {
        details: { retryAfterSeconds: resetSeconds },
      });
    }
    return { remaining: limit - count, resetSeconds };
  }

  async reset(bucket: string, subject: string): Promise<void> {
    await this.kv.delete(`rate:${bucket}:${subject}`);
  }
}
