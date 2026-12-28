import { AppError, type Clock } from '@jarvis/shared';
import type { UserEvents } from '../core/events';
import type { Database, Transaction } from '../database/client';
import type { UserRow } from '../database/users';
import type { ActivityService } from '../orchestrator/activity-service';
import type { AuditLog } from './audit';
import type { AuthService } from './auth-service';

/** Why something does not start. */
export const jarvisIsLocked = () =>
  new AppError('locked', 'JARVIS è bloccato: puoi sbloccarlo in Altro > Sicurezza.');

/**
 * Fails while JARVIS is locked. Holding the row of the user makes the answer true also for a JARVIS
 * that is being locked right now.
 */
export async function assertUnlocked(tx: Transaction, userId: string): Promise<void> {
  const { rows } = await tx.query<{ locked_at: Date | null }>(
    'select locked_at from users where id = $1 for no key update',
    [userId],
  );
  if (rows[0]?.locked_at) throw jarvisIsLocked();
}

/**
 * The emergency brake. Everything stops, and from then on JARVIS answers and reads what it already
 * has: it searches nothing, changes nothing and starts nothing. Reminders go on ringing. Locking is a
 * touch, or a word to JARVIS; unlocking takes the password, and no tool can do it.
 */
export class LockService {
  constructor(
    private readonly options: {
      db: Database;
      auth: AuthService;
      activities: ActivityService;
      audit: AuditLog;
      events: UserEvents;
      clock: Clock;
    },
  ) {}

  async lock(
    userId: string,
    {
      by = 'user',
      except,
      ip = null,
    }: {
      by?: 'user' | 'agent';
      /** The run that is asking. */
      except?: string;
      ip?: string | null;
    } = {},
  ): Promise<{ lockedAt: string; stopped: number }> {
    const { db, activities, audit, events, clock } = this.options;
    // First the lock, then the stop: what tries to start in between already finds it.
    const { rows } = await db.query<{ locked_at: Date; was_locked: boolean }>(
      `update users u set locked_at = coalesce(u.locked_at, $2) from users before
       where u.id = $1 and before.id = u.id
       returning u.locked_at, before.locked_at is not null as was_locked`,
      [userId, clock()],
    );
    const row = rows[0];
    if (!row) throw new AppError('not_found', 'Utente non trovato');
    const lockedAt = row.locked_at.toISOString();
    if (!row.was_locked) {
      await audit.record({ userId, actor: by, action: 'security.locked', ip });
      events.publish(userId, { type: 'lock.changed', lockedAt });
    }
    // A computer that does not answer takes a few seconds, and in the meantime JARVIS is locked already.
    return { lockedAt, stopped: await activities.stopAll(userId, { by, except }) };
  }

  async unlock(user: UserRow, password: string, ip: string | null): Promise<void> {
    const { db, auth, audit, events } = this.options;
    await auth.confirmPassword(user, password);
    const { rowCount } = await db.query(
      'update users set locked_at = null where id = $1 and locked_at is not null',
      [user.id],
    );
    if (rowCount === 0) return;
    await audit.record({ userId: user.id, actor: 'user', action: 'security.unlocked', ip });
    events.publish(user.id, { type: 'lock.changed', lockedAt: null });
  }
}
