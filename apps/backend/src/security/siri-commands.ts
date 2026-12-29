import { AppError, type Clock } from '@jarvis/shared';
import type { SiriCommand, SiriCommandCreated, SiriProblem } from '@jarvis/types';
import type { UserEvents } from '../core/events';
import { say } from '../core/language';
import type { Database, Queryable } from '../database/client';
import { getSettings, getUser, type UserRow } from '../database/users';
import type { NotificationService } from '../notifications/notification-service';
import type { AuditLog } from './audit';
import { hashToken, randomToken } from './crypto';
import { assertUnlocked } from './lock';
import type { UsageService } from './usage-service';

/** How long it is is known: it is found whatever was left beside it. */
const KEY = /jvs_[\w-]{43}/g;
const DAY_MS = 86_400_000;

export interface SiriCommandRow {
  user_id: string;
  key_hash: string;
  tells_all: boolean;
  created_at: Date;
  proved_at: Date | null;
  last_used_at: Date | null;
  renewed: boolean;
  problem: SiriProblem | null;
  conversation_id: string | null;
  asked_since: Date;
}

/** Who has made the shortcut. Nobody knows who is speaking to it. */
export interface SiriCaller {
  user: UserRow;
  command: SiriCommandRow;
}

/** Something has asked with its key: the shortcut is on the iPhone, and only its address has to change. */
const IS_THERE = 'before.renewed or before.proved_at is not null or before.problem is not null';

/**
 * From now on its key opens nothing. That there has been one is remembered, because the shortcut stays
 * on the iPhone. True if there was one to close.
 */
export async function closeSiriCommand(
  db: Queryable,
  userId: string,
  /** Only if it was made by one of these sessions, or by one that has been forgotten in the meantime. */
  madeBy?: { sessions: string[]; orForgotten: boolean },
): Promise<boolean> {
  const { rowCount } = await db.query(
    `update siri_commands as before set key_hash = null, session_id = null, tells_all = false,
       renewed = ${IS_THERE}, proved_at = null, last_used_at = null, problem = null,
       conversation_id = null
     where user_id = $1 and key_hash is not null
       and ($2::uuid[] is null or session_id = any($2) or (session_id is null and $3))`,
    [userId, madeBy?.sessions ?? null, madeBy?.orForgotten ?? false],
  );
  return rowCount !== 0;
}

const toCommand = (row: SiriCommandRow): SiriCommand => ({
  createdAt: row.created_at.toISOString(),
  provedAt: row.proved_at?.toISOString() ?? null,
  lastUsedAt: row.last_used_at?.toISOString() ?? null,
  isRenewed: row.renewed,
  problem: row.problem,
  tellsAll: row.tells_all,
});

/**
 * The shortcut with which Siri asks. Its key lives in the address of a shortcut, which is copied to
 * iCloud and leaves with whoever is given it: so it opens one door only, and is easy to close.
 */
export class SiriCommands {
  constructor(
    private readonly options: {
      db: Database;
      usage: UsageService;
      audit: AuditLog;
      notifications: NotificationService;
      events: UserEvents;
      /** Inside a page there is nothing a phone could call. */
      standalone: boolean;
      clock: Clock;
    },
  ) {}

  get offered(): boolean {
    return !this.options.standalone;
  }

  async get(userId: string): Promise<SiriCommand | null> {
    const { rows } = await this.options.db.query<SiriCommandRow>(
      'select * from siri_commands where user_id = $1 and key_hash is not null',
      [userId],
    );
    return rows[0] && !(await this.isForgotten(rows[0])) ? toCommand(rows[0]) : null;
  }

  /** Like a device that nobody uses any more: its key opens nothing. */
  private async isForgotten(row: SiriCommandRow): Promise<boolean> {
    const { sessionDays } = await getSettings(this.options.db, row.user_id);
    const last = row.last_used_at ?? row.created_at;
    return this.options.clock().getTime() - last.getTime() > sessionDays * DAY_MS;
  }

  /** The key is given now and never again. The one of before stops working. */
  async create(user: UserRow, sessionId: string, ip: string | null): Promise<SiriCommandCreated> {
    const { db, usage, audit, events, clock } = this.options;
    if (!this.offered) {
      throw new AppError(
        'integration_not_configured',
        'Siri può chiedere solo a un server JARVIS, non a questa pagina di prova',
      );
    }
    // Asked here, or the first question would stop without it.
    usage.assertConsent(user);
    // One that nobody has used for long ends here, with what it was allowed to tell.
    if (!(await this.get(user.id))) await closeSiriCommand(db, user.id);
    const key = `jvs_${randomToken()}`;
    const row = await db.transaction(async (tx) => {
      await assertUnlocked(tx, user.id);
      const { rows } = await tx.query<SiriCommandRow>(
        `insert into siri_commands as before (user_id, key_hash, session_id, created_at)
         values ($1, $2, $3, $4)
         on conflict (user_id) do update set key_hash = excluded.key_hash,
           session_id = excluded.session_id, created_at = excluded.created_at,
           renewed = ${IS_THERE}, proved_at = null, last_used_at = null, problem = null,
           conversation_id = null, asked_since = now()
         returning *`,
        [user.id, hashToken(key), sessionId, clock()],
      );
      await audit.record(
        { userId: user.id, actor: 'user', action: 'security.siri_linked', ip },
        tx,
      );
      return rows[0] as SiriCommandRow;
    });
    events.publish(user.id, { type: 'siri.updated' });
    return { command: toCommand(row), path: `/v1/ask/${key}` };
  }

  /** What was said before stays where it is: the next question begins a new conversation. */
  async update(userId: string, tellsAll: boolean, ip: string | null): Promise<SiriCommand> {
    const { db, audit, events } = this.options;
    const { rows } = await db.query<SiriCommandRow>(
      `update siri_commands set tells_all = $2, conversation_id = null, asked_since = now()
       where user_id = $1 and key_hash is not null returning *`,
      [userId, tellsAll],
    );
    if (!rows[0]) throw new AppError('not_found', 'Il comando di Siri non è collegato');
    await audit.record({
      userId,
      actor: 'user',
      action: 'security.siri_changed',
      metadata: { tellsAll },
      ip,
    });
    events.publish(userId, { type: 'siri.updated' });
    return toCommand(rows[0]);
  }

  async remove(userId: string, ip: string | null): Promise<void> {
    const { db, audit, events } = this.options;
    if (!(await closeSiriCommand(db, userId))) return;
    await audit.record({ userId, actor: 'user', action: 'security.siri_unlinked', ip });
    events.publish(userId, { type: 'siri.updated' });
  }

  /** Whose address it is, and whether it is alone: what is beside it is never read as words. */
  async find(written: string): Promise<(SiriCaller & { isAlone: boolean }) | null> {
    const { db } = this.options;
    // What is left of the address of before can hold a key too.
    const keys = written.match(KEY) ?? [];
    if (keys.length === 0) return null;
    const { rows } = await db.query<SiriCommandRow>(
      'select * from siri_commands where key_hash = any($1::text[])',
      [keys.map(hashToken)],
    );
    const command = rows[0];
    if (!command || (await this.isForgotten(command))) return null;
    return {
      user: await getUser(db, command.user_id),
      command,
      isAlone: written.trim() === keys[0],
    };
  }

  /** The same shortcut as it is now. Null when its key opens nothing any more. */
  async again({ key_hash }: SiriCommandRow): Promise<SiriCommandRow | null> {
    const { rows } = await this.options.db.query<SiriCommandRow>(
      'select * from siri_commands where key_hash = $1',
      [key_hash],
    );
    return rows[0] ?? null;
  }

  /** What is still wrong in it. Once it has worked, an odd request says nothing of how it is made. */
  async note({ key_hash }: SiriCommandRow, problem: SiriProblem): Promise<void> {
    const { db, events } = this.options;
    const { rows } = await db.query<{ user_id: string }>(
      `update siri_commands set problem = $2
       where key_hash = $1 and proved_at is null and problem is distinct from $2 returning user_id`,
      [key_hash, problem],
    );
    if (rows[0]) events.publish(rows[0].user_id, { type: 'siri.updated' });
  }

  /** The first words have arrived. True once, even if two arrive together. */
  async prove({ user_id, key_hash }: SiriCommandRow): Promise<boolean> {
    const { db, notifications, events, clock } = this.options;
    const isFirst = await db.transaction(async (tx) => {
      const { rowCount } = await tx.query(
        `update siri_commands set proved_at = $2, last_used_at = $2, problem = null
         where key_hash = $1 and proved_at is null`,
        [key_hash, clock()],
      );
      if (rowCount === 0) return false;
      // If somebody else had made it, the user finds out at once.
      await notifications.notify(
        user_id,
        {
          kind: 'security',
          text: (locale) => ({
            title: say(locale, 'Siri è collegato a JARVIS', 'Siri is connected to JARVIS'),
            body: say(
              locale,
              'Il comando «Chiedi a JARVIS» funziona. Se non sei stato tu, scollegalo in Altro > Sicurezza.',
              'The shortcut “Ask JARVIS” works. If it was not you, disconnect it in More > Security.',
            ),
          }),
          data: { screen: 'security' },
          dedupeKey: `siri-linked:${key_hash.slice(0, 16)}`,
        },
        tx,
      );
      return true;
    });
    if (isFirst) events.publish(user_id, { type: 'siri.updated' });
    return isFirst;
  }

  async use({ user_id, key_hash }: SiriCommandRow): Promise<void> {
    const { db, events, clock } = this.options;
    await db.query('update siri_commands set last_used_at = $2 where key_hash = $1', [
      key_hash,
      clock(),
    ]);
    events.publish(user_id, { type: 'siri.updated' });
  }

  /** So that the next question, soon after, goes on from this one. */
  async follow({ key_hash }: SiriCommandRow, conversationId: string): Promise<void> {
    await this.options.db.query(
      'update siri_commands set conversation_id = $2 where key_hash = $1',
      [key_hash, conversationId],
    );
  }
}
