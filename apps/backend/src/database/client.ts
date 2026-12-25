import { mkdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { retry, type Logger } from '@jarvis/shared';
import pg from 'pg';
import type { Config } from '../core/config';
import { storableJson, storableText } from '../core/storable';

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Transaction extends Queryable {
  /** Runs statements separated by semicolons, without parameters. */
  script(sql: string): Promise<void>;
  /** The callback runs only if the transaction commits. */
  afterCommit(callback: () => void): void;
}

export interface Database extends Queryable {
  /** The task may run more than once: everything it does must go through `tx`. */
  transaction<T>(task: (tx: Transaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const INT8 = 20;
const DATE = 1082;

/** 64-bit integers become numbers and dates stay `YYYY-MM-DD`, with both drivers. */
export const PARSERS: Record<number, (value: string) => unknown> = {
  [INT8]: Number,
  [DATE]: (value) => value,
};

const DEADLOCK = '40P01';

/** What the statement receives in place of its parameters: see `storableText`. */
function storable(params: unknown[]): unknown[] {
  return params.map((param) => {
    if (typeof param === 'string') return storableText(param);
    return Array.isArray(param) ? storable(param) : param;
  });
}

/** The text of a JSON parameter. */
export function toJson(value: unknown): string {
  return storableJson(JSON.stringify(value));
}

class PostgresDatabase implements Database {
  constructor(
    private readonly pool: pg.Pool,
    private readonly logger: Logger,
  ) {}

  async query<T>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const values = storable(params);
    const result = await this.repeated(() => this.pool.query(sql, values));
    return { rows: result.rows as T[], rowCount: result.rowCount ?? 0 };
  }

  transaction<T>(task: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.repeated(() => this.attempt(task));
  }

  /**
   * When two operations wait for each other the database undoes one of them, which only has to be
   * repeated. It is rare, because they take their locks in the same order, but deletions reach many
   * tables in an order that nobody chooses.
   */
  private repeated<T>(task: () => Promise<T>): Promise<T> {
    return retry(task, {
      attempts: 4,
      baseDelayMs: 20,
      shouldRetry: (error) => (error as { code?: string }).code === DEADLOCK,
      onRetry: (error) => this.logger.warn({ err: error }, 'repeated after a deadlock'),
    });
  }

  private async attempt<T>(task: (tx: Transaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    const callbacks: (() => void)[] = [];
    let failure: Error | undefined;
    try {
      await client.query('begin');
      const value = await task({
        query: async <R>(sql: string, params: unknown[] = []) => {
          const result = await client.query(sql, storable(params));
          return { rows: result.rows as R[], rowCount: result.rowCount ?? 0 };
        },
        script: async (sql) => {
          await client.query(sql);
        },
        afterCommit: (callback) => callbacks.push(callback),
      });
      const { command } = await client.query('commit');
      // An error caught inside the task has already undone everything: it must not look like success.
      if (command !== 'COMMIT') throw new Error('Transaction was rolled back instead of committed');
      for (const callback of callbacks) callback();
      return value;
    } catch (error) {
      await client.query('rollback').catch((rollbackError: Error) => {
        failure = rollbackError;
      });
      throw error;
    } finally {
      // A connection that cannot roll back is broken: destroy it instead of reusing it.
      client.release(failure);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * PostgreSQL compiled to WebAssembly, for development and tests without a database server. It runs
 * the same SQL, but on a single connection: production needs a real server.
 */
async function openPglite(dir: string | null): Promise<Database> {
  const [{ PGlite }, { vector }] = await Promise.all([
    import('@electric-sql/pglite'),
    import('@electric-sql/pglite-pgvector'),
  ]);
  if (dir) mkdirSync(dir, { recursive: true });
  const db = await PGlite.create({
    ...(dir ? { dataDir: dir } : {}),
    extensions: { vector },
    parsers: PARSERS,
  });
  return pgliteDatabase(db);
}

/** Wants a database opened with `PARSERS`. */
export function pgliteDatabase(db: PGlite): Database {
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const result = await db.query<T>(sql, storable(params));
      return { rows: result.rows, rowCount: result.rows.length || (result.affectedRows ?? 0) };
    },
    async transaction<T>(task: (tx: Transaction) => Promise<T>): Promise<T> {
      const callbacks: (() => void)[] = [];
      const value = await db.transaction((tx) =>
        task({
          query: async <R>(sql: string, params: unknown[] = []) => {
            const result = await tx.query<R>(sql, storable(params));
            return {
              rows: result.rows,
              rowCount: result.rows.length || (result.affectedRows ?? 0),
            };
          },
          script: async (sql) => {
            await tx.exec(sql);
          },
          afterCommit: (callback) => callbacks.push(callback),
        }),
      );
      for (const callback of callbacks) callback();
      return value;
    },
    async close() {
      await db.close();
    },
  };
}

export async function openDatabase(
  config: Config['database'] | { kind: 'memory' },
  logger: Logger,
): Promise<Database> {
  if (config.kind === 'memory') return openPglite(null);
  if (config.kind === 'pglite') return openPglite(config.dir);
  const pool = new pg.Pool({
    connectionString: config.url,
    max: config.pool,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 60_000,
    application_name: 'jarvis-backend',
    types: {
      getTypeParser: (oid: number, format?: 'text' | 'binary') =>
        (format !== 'binary' ? PARSERS[oid] : undefined) ??
        (pg.types.getTypeParser(oid, format) as (value: string) => unknown),
    },
  });
  // Without a listener an idle connection dropped by the server would crash the process.
  pool.on('error', (error) => logger.warn({ err: error }, 'idle database connection lost'));
  return new PostgresDatabase(pool, logger);
}

/** pgvector text format. */
export function toVector(embedding: readonly number[]): string {
  return `[${embedding.join(',')}]`;
}

/** Builds the `SET` list of a partial update from a map of column names to values. */
export function buildUpdate(
  columns: Record<string, unknown>,
  firstIndex: number,
): { sql: string; params: unknown[] } | null {
  const entries = Object.entries(columns).filter(([, value]) => value !== undefined);
  if (entries.length === 0) return null;
  return {
    sql: entries.map(([name], index) => `${name} = $${firstIndex + index}`).join(', '),
    params: entries.map(([, value]) => value),
  };
}

export function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '23505';
}
