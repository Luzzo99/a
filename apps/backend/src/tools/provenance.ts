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
    return (await this.onlyTrusted(userId, items)).length < items.length;
  }

  /** Those that can be repeated as words of the user. */
  async onlyTrusted<Item extends { id: string }>(
    userId: string,
    items: readonly Item[],
  ): Promise<Item[]> {
    if (items.length === 0) return [];
    const { rows } = await this.db.query<{ item_id: string }>(
      'select item_id from untrusted_items where user_id = $1 and item_id = any($2::uuid[])',
      [userId, items.map((item) => item.id)],
    );
    const untrusted = new Set(rows.map((row) => row.item_id));
    return items.filter(({ id }) => !untrusted.has(id));
  }
}
