import type { PGlite } from '@electric-sql/pglite';

/**
 * A server of PostgreSQL does this by itself, in the background. The embedded one would only see its
 * journal grow, and with it the room of what has been deleted.
 */
const LONG_JOURNAL = 8 * 1024 * 1024;
export const UPKEEP_EVERY_MS = 60_000;

export async function tidyUp(db: Pick<PGlite, 'query' | 'exec'>): Promise<void> {
  const { rows } = await db.query<{ long: boolean }>(
    'select pg_current_wal_lsn() - redo_lsn > $1 as long from pg_control_checkpoint()',
    [LONG_JOURNAL],
  );
  if (!rows[0]?.long) return;
  // Each by itself: the first is not allowed together with others.
  await db.exec('vacuum (analyze)');
  await db.exec('checkpoint');
}
