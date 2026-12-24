import type { Database } from '../database/client';

/** Remembers which stored items may repeat third-party text. See `untrusted_items`. */
export class Provenance {
  constructor(private readonly db: Database) {}

  async mark(userId: string, itemId: string): Promise<void> {
    await this.db.query(
      'insert into untrusted_items (item_id, user_id) values ($2, $1) on conflict do nothing',
      [userId, itemId],
    );
  }

  async anyUntrusted(userId: string, items: readonly { id: string }[]): Promise<boolean> {
    if (items.length === 0) return false;
    const { rowCount } = await this.db.query(
      'select 1 from untrusted_items where user_id = $1 and item_id = any($2::uuid[]) limit 1',
      [userId, items.map((item) => item.id)],
    );
    return rowCount > 0;
  }
}
