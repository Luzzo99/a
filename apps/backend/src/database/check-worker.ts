/**
 * Runs in a worker thread. Opens a copy of the database and reads all of it, which is the only way to
 * know that it can be used: every page has its checksum, and one that is damaged stops the reading.
 *
 * Node loads this file directly, also as TypeScript: it can import packages but not other files.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';

export interface CheckTask {
  dir: string;
}

export type CheckReply = { ok: true; tables: number } | { ok: false; message: string };

async function check({ dir }: CheckTask): Promise<number> {
  const db = await PGlite.create({ dataDir: dir, extensions: { vector } });
  try {
    // The tables themselves, and not their indexes.
    await db.exec(
      'set enable_indexscan = off; set enable_indexonlyscan = off; set enable_bitmapscan = off',
    );
    const { rows } = await db.query<{ name: string }>(
      `select format('%I.%I', n.nspname, c.relname) as name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where c.relkind in ('r', 'm', 't')`,
    );
    for (const { name } of rows) await db.query(`select count(*) from ${name}`);
    // It fails on the database of another program.
    await db.query('select name from schema_migrations limit 1');
    return rows.length;
  } finally {
    await db.close();
  }
}

const reply = (message: CheckReply) => parentPort?.postMessage(message);
check(workerData as CheckTask).then(
  (tables) => reply({ ok: true, tables }),
  (error: unknown) => reply({ ok: false, message: String((error as Error).message ?? error) }),
);
