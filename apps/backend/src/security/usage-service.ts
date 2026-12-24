import type { Usage as TokenUsage } from '@jarvis/ai-engine';
import { AppError, type Clock } from '@jarvis/shared';
import type { Usage } from '@jarvis/types';
import type { Config } from '../core/config';
import type { Metrics } from '../core/metrics';
import type { Database, Queryable } from '../database/client';
import type { UserRow } from '../database/users';

/**
 * Whether the AI may work for a person: their consent, when the AI belongs to another company, and
 * the daily limits of their plan, which bound what one account can cost.
 */
export class UsageService {
  constructor(
    private readonly db: Database,
    private readonly limits: Config['limits'],
    /** False with the demo model: nothing leaves the server. */
    readonly externalAi: boolean,
    private readonly metrics: Metrics,
    private readonly clock: Clock,
  ) {}

  hasConsent(user: Pick<UserRow, 'ai_consent_at'>): boolean {
    return !this.externalAi || user.ai_consent_at !== null;
  }

  /** To be called before anything of the user reaches the AI, whatever the reason. */
  assertConsent(user: Pick<UserRow, 'ai_consent_at'>): void {
    if (this.hasConsent(user)) return;
    throw new AppError(
      'consent_required',
      "Serve il tuo consenso all'uso dell'intelligenza artificiale. Puoi darlo in Altro > Dati e privacy.",
    );
  }

  private today(): string {
    return this.clock().toISOString().slice(0, 10);
  }

  async get(user: Pick<UserRow, 'id' | 'plan'>): Promise<Usage> {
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

  async assertTokens(user: Pick<UserRow, 'id' | 'plan' | 'ai_consent_at'>): Promise<void> {
    this.assertConsent(user);
    const { tokens } = await this.get(user);
    if (tokens.used >= tokens.limit) {
      throw new AppError(
        'quota_exceeded',
        'Hai raggiunto il limite giornaliero di utilizzo. Si azzera a mezzanotte UTC.',
      );
    }
  }

  /** Seconds of voice still available today. */
  async voiceSecondsLeft(user: Pick<UserRow, 'id' | 'plan'>): Promise<number> {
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
