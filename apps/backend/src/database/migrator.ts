import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Logger } from '@jarvis/shared';
import type { Database } from './client';

/** Any constant works, as long as every instance uses the same one. */
const LOCK_ID = 7_212_025;

const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

export interface Migration {
  name: string;
  sql: string;
  checksum: string;
}

export function readMigrations(dir = MIGRATIONS_DIR): Migration[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => {
      const sql = readFileSync(`${dir}/${name}`, 'utf8');
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
    });
}

/** True for a database that already has something inside, and is about to change. */
export async function isBehind(db: Database, migrations = readMigrations()): Promise<boolean> {
  const { rows } = await db.query<{ known: boolean }>(
    "select to_regclass('schema_migrations') is not null as known",
  );
  if (!rows[0]?.known) return false;
  const applied = await db.query<{ name: string }>('select name from schema_migrations');
  const names = new Set(applied.rows.map(({ name }) => name));
  return migrations.some(({ name }) => !names.has(name));
}

/**
 * Applies the missing migrations, each in its own transaction. The lock makes it safe to start
 * several instances at once, and checksums reveal files changed after being applied.
 */
export async function migrate(
  db: Database,
  logger: Logger,
  migrations = readMigrations(),
): Promise<string[]> {
  await db.transaction(async (tx) => {
    // Without the lock, two servers starting together on an empty database can both try to create it.
    await tx.query('select pg_advisory_xact_lock($1)', [LOCK_ID]);
    await tx.query(`create table if not exists schema_migrations (
      name text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    )`);
  });

  const applied: string[] = [];
  for (const migration of migrations) {
    const ran = await db.transaction(async (tx) => {
      await tx.query('select pg_advisory_xact_lock($1)', [LOCK_ID]);
      const { rows } = await tx.query<{ checksum: string }>(
        'select checksum from schema_migrations where name = $1',
        [migration.name],
      );
      const known = rows[0];
      if (known) {
        if (known.checksum !== migration.checksum) {
          throw new Error(
            `La migrazione ${migration.name} è stata modificata dopo essere stata applicata`,
          );
        }
        return false;
      }
      await tx.script(migration.sql);
      await tx.query('insert into schema_migrations (name, checksum) values ($1, $2)', [
        migration.name,
        migration.checksum,
      ]);
      return true;
    });
    if (ran) {
      applied.push(migration.name);
      logger.info({ migration: migration.name }, 'migration applied');
    }
  }
  return applied;
}
