import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { silentLogger } from '@jarvis/shared';
import { PARSERS, pgliteDatabase } from '../../backend/src/database/client';
import { migrate, readMigrations } from '../../backend/src/database/migrator';
import { START_PARAMS } from '../src/server/settings';

/** Left behind by whoever had the database open. */
const LEFT_OUT = /^postmaster\.(?:pid|opts)$/;

/**
 * The files of a new database with all its tables. To make one takes a phone many seconds and twice
 * the memory: the page starts from this one.
 */
export async function readyDatabase(migrationsDir: string) {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-page-'));
  try {
    const dataDir = join(root, 'data');
    const db = await PGlite.create({
      dataDir,
      extensions: { vector },
      parsers: PARSERS,
      startParams: [...PGlite.defaultStartParams, ...START_PARAMS],
      // Every change writes this file again on the disk of the browser: 1 MB instead of 16.
      initDbStartParams: ['--wal-segsize=1'],
    });
    await migrate(pgliteDatabase(db), silentLogger, readMigrations(migrationsDir));
    // Two more databases, there only to be copied when another one is made.
    for (const name of ['template0', 'template1']) {
      await db.exec(`update pg_database set datistemplate = false where datname = '${name}'`);
      await db.exec(`drop database ${name}`);
    }
    // Everything goes in the tables: of the journal, only the last file is still needed.
    await db.exec('select pg_switch_wal()');
    await db.exec('checkpoint');
    const { rows } = await db.query<{ name: string }>(
      'select pg_walfile_name(pg_current_wal_lsn()) as name',
    );
    const journal = `pg_wal/${rows[0]?.name}`;
    await db.close();

    const entries = readdirSync(dataDir, { recursive: true, withFileTypes: true }).map((entry) => ({
      entry,
      name: relative(dataDir, join(entry.parentPath, entry.name)).split(sep).join('/'),
    }));
    return {
      folders: entries.filter(({ entry }) => entry.isDirectory()).map(({ name }) => name),
      files: entries
        .filter(({ entry, name }) => entry.isFile() && !LEFT_OUT.test(name))
        .filter(({ name }) => !/^pg_wal\/[\dA-F]{24}$/.test(name) || name === journal)
        .map(({ name }) => ({ name, data: readFileSync(join(dataDir, name)) })),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
