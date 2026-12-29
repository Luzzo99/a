import type { Locale, Notification, NotificationKind, Page, PageQuery } from '@jarvis/types';
import type { UserEvents } from '../core/events';
import type { JobQueue } from '../core/jobs';
import { toJson, type Database, type Queryable, type Transaction } from '../database/client';
import { decodeCursor, toPage } from '../database/pagination';
import { localeOf } from '../database/users';

interface NotificationRow {
  id: string;
  user_id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  data: Record<string, string>;
  read_at: Date | null;
  created_at: Date;
}

export function toNotification(row: NotificationRow): Notification {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    data: row.data,
    readAt: row.read_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export interface NotificationInput {
  kind: NotificationKind;
  /** In the language of who receives it. */
  text: (locale: Locale) => { title: string; body: string };
  /** Tells the app what to open. */
  data?: Record<string, string>;
  /** The same key never notifies twice: makes repeated jobs harmless. */
  dedupeKey: string;
}

export class NotificationService {
  constructor(
    private readonly db: Database,
    private readonly jobs: JobQueue,
    private readonly events: UserEvents,
  ) {}

  /** Stores the notification in the app's inbox and queues the push. */
  async notify(userId: string, input: NotificationInput, tx?: Transaction): Promise<void> {
    if (!tx) {
      await this.db.transaction((own) => this.notify(userId, input, own));
      return;
    }
    const { title, body } = input.text(await localeOf(tx, userId));
    const { rows } = await tx.query<NotificationRow>(
      `insert into notifications (user_id, kind, title, body, data, dedupe_key)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (user_id, dedupe_key) do nothing returning *`,
      [userId, input.kind, title, body, toJson(input.data ?? {}), input.dedupeKey],
    );
    const row = rows[0];
    if (!row) return;
    await this.jobs.enqueue(tx, 'push.send', { notificationId: row.id }, { maxAttempts: 4 });
    tx.afterCommit(() =>
      this.events.publish(userId, {
        type: 'notification.created',
        notification: toNotification(row),
      }),
    );
  }

  async list(userId: string, query: PageQuery): Promise<Page<Notification>> {
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.db.query<NotificationRow>(
      `select * from notifications
       where user_id = $1 and ($2::timestamptz is null or (created_at, id) < ($2, $3::uuid))
       order by created_at desc, id desc limit $4`,
      [userId, cursor?.at ?? null, cursor?.id ?? null, query.limit + 1],
    );
    return toPage(rows, query.limit, toNotification, (row) => ({ at: row.created_at, id: row.id }));
  }

  /** What the user has been told in the last minutes, from the newest. It is the database that says when. */
  async lately(userId: string, minutes: number, limit: number): Promise<Notification[]> {
    // The requests to the phone are not for the person.
    const { rows } = await this.db.query<NotificationRow>(
      `select * from notifications
       where user_id = $1 and kind <> 'device_command'
         and created_at > now() - make_interval(mins => $2)
       order by created_at desc, id desc limit $3`,
      [userId, minutes, limit],
    );
    return rows.map(toNotification);
  }

  async countUnread(userId: string): Promise<number> {
    const { rows } = await this.db.query<{ count: number }>(
      'select count(*) as count from notifications where user_id = $1 and read_at is null',
      [userId],
    );
    return rows[0]?.count ?? 0;
  }

  async markRead(userId: string, id: string | null, db: Queryable = this.db): Promise<void> {
    await db.query(
      `update notifications set read_at = now()
       where user_id = $1 and read_at is null and ($2::uuid is null or id = $2)`,
      [userId, id],
    );
  }
}
