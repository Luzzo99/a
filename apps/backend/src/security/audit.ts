import type { Clock } from '@jarvis/shared';
import type { AuditEntry, Page, PageQuery } from '@jarvis/types';
import { toJson, type Database, type Queryable } from '../database/client';

export interface AuditEvent {
  userId: string | null;
  actor: AuditEntry['actor'];
  /** Dotted name, for example `auth.login` or `tool.email_send`. */
  action: string;
  target?: string | null;
  outcome?: AuditEntry['outcome'];
  /** Facts about the event. Never contents or credentials. */
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

const RETENTION_DAYS = 365;

/** Append-only record of what users, agents and the system did. */
export class AuditLog {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async record(event: AuditEvent, db: Queryable = this.db): Promise<void> {
    await db.query(
      `insert into audit_log (user_id, actor, action, target, outcome, metadata, ip, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        event.userId,
        event.actor,
        event.action,
        event.target ?? null,
        event.outcome ?? 'success',
        toJson(event.metadata ?? {}),
        event.ip ?? null,
        this.clock(),
      ],
    );
  }

  async list(
    userId: string,
    query: PageQuery & { actionPrefix?: string },
  ): Promise<Page<AuditEntry>> {
    const { rows } = await this.db.query<{
      id: number;
      actor: AuditEntry['actor'];
      action: string;
      target: string | null;
      outcome: AuditEntry['outcome'];
      metadata: Record<string, unknown>;
      created_at: Date;
    }>(
      `select id, actor, action, target, outcome, metadata, created_at from audit_log
       where user_id = $1 and ($2::bigint is null or id < $2)
         and ($3::text is null or starts_with(action, $3))
       order by id desc limit $4`,
      [userId, parseCursor(query.cursor), query.actionPrefix ?? null, query.limit + 1],
    );
    const items = rows.slice(0, query.limit).map((row) => ({
      id: String(row.id),
      actor: row.actor,
      action: row.action,
      target: row.target,
      outcome: row.outcome,
      metadata: row.metadata,
      createdAt: row.created_at.toISOString(),
    }));
    return { items, nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null };
  }

  async purge(): Promise<void> {
    await this.db.query(`delete from audit_log where created_at < now() - $1 * interval '1 day'`, [
      RETENTION_DAYS,
    ]);
  }
}

function parseCursor(cursor: string | undefined): number | null {
  return cursor && /^\d{1,15}$/.test(cursor) ? Number(cursor) : null;
}
