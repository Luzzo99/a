import type { Usage as TokenUsage } from '@jarvis/ai-engine';
import { AppError, type Clock } from '@jarvis/shared';
import type { Usage } from '@jarvis/types';
import type { Config } from '../core/config';
import type { Metrics } from '../core/metrics';
import type { Database, Queryable } from '../database/client';

/** Daily limits of each plan. They bound what one account can cost. */
export class UsageService {
  constructor(
    private readonly db: Database,
    private readonly limits: Config['limits'],
    private readonly metrics: Metrics,
    private readonly clock: Clock,
  ) {}

  private today(): string {
    return this.clock().toISOString().slice(0, 10);
  }

  async get(user: { id: string; plan: 'free' | 'pro' }): Promise<Usage> {
    const day = this.today();
    const { rows } = await this.db.query<{ tokens: number; voice_seconds: number }>(
      'select tokens, voice_seconds from usage_daily where user_id = $1 and day = $2',
      [user.id, day],
    );
    const limits = this.limits[user.plan];
    return {
      day,
      tokens: { used: rows[0]?.tokens ?? 0, limit: limits.tokens },
      voiceSeconds: { used: rows[0]?.voice_seconds ?? 0, limit: limits.voiceSeconds },
    };
  }

  async assertTokens(user: { id: string; plan: 'free' | 'pro' }): Promise<void> {
    const { tokens } = await this.get(user);
    if (tokens.used >= tokens.limit) {
      throw new AppError(
        'quota_exceeded',
        'Hai raggiunto il limite giornaliero di utilizzo. Si azzera a mezzanotte UTC.',
      );
    }
  }

  /** Seconds of voice still available today. */
  async voiceSecondsLeft(user: { id: string; plan: 'free' | 'pro' }): Promise<number> {
    const { voiceSeconds } = await this.get(user);
    return Math.max(0, voiceSeconds.limit - voiceSeconds.used);
  }

  async recordTokens(userId: string, usage: TokenUsage, db: Queryable = this.db): Promise<void> {
    const total = usage.inputTokens + usage.outputTokens;
    if (total === 0) return;
    this.metrics.aiTokens.inc({ direction: 'input' }, usage.inputTokens);
    this.metrics.aiTokens.inc({ direction: 'output' }, usage.outputTokens);
    await this.add(userId, total, 0, db);
  }

  async recordVoice(userId: string, seconds: number, db: Queryable = this.db): Promise<void> {
    await this.add(userId, 0, seconds, db);
  }

  private async add(userId: string, tokens: number, voiceSeconds: number, db: Queryable) {
    await db.query(
      `insert into usage_daily (user_id, day, tokens, voice_seconds) values ($1, $2, $3, $4)
       on conflict (user_id, day) do update
         set tokens = usage_daily.tokens + excluded.tokens,
             voice_seconds = usage_daily.voice_seconds + excluded.voice_seconds`,
      [userId, this.today(), tokens, voiceSeconds],
    );
  }
}
