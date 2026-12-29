import type { ToolContext } from '@jarvis/agent-sdk';
import type { Database } from '../database/client';

type Caller = Pick<ToolContext<unknown>, 'userId' | 'tainted' | 'unrecognized'>;

/** Remembers which stored items may repeat the words of somebody else. See `untrusted_items`. */
export class Provenance {
  constructor(private readonly db: Database) {}

  /**
   * Called by a tool for what it has written. Nothing to remember when it was surely the user: neither
   * after reading the words of others, nor through Siri, where nobody knows who speaks.
   */
  async mark(itemId: string, { userId, tainted, unrecognized }: Caller): Promise<void> {
    if (!tainted && !unrecognized) return;
    await this.db.query(
      `insert into untrusted_items (item_id, user_id, siri) values ($1, $2, $3)
       on conflict (item_id) do update set siri = untrusted_items.siri and excluded.siri`,
      [itemId, userId, !tainted],
    );
  }

  async anyUntrusted(
    reader: Omit<Caller, 'tainted'>,
    items: readonly { id: string }[],
  ): Promise<boolean> {
    return (await this.onlyTrusted(reader, items)).length < items.length;
  }

  /**
   * Those that can be repeated as words of the user. Whoever speaks to Siri can have no more done by
   * repeating what was said to it before.
   */
  async onlyTrusted<Item extends { id: string }>(
    { userId, unrecognized = false }: Omit<Caller, 'tainted'>,
    items: readonly Item[],
  ): Promise<Item[]> {
    if (items.length === 0) return [];
    const { rows } = await this.db.query<{ item_id: string }>(
      `select item_id from untrusted_items
       where user_id = $1 and item_id = any($2::uuid[]) and not (siri and $3)`,
      [userId, items.map((item) => item.id), unrecognized],
    );
    const untrusted = new Set(rows.map((row) => row.item_id));
    return items.filter(({ id }) => !untrusted.has(id));
  }
}
