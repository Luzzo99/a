import {
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  openSync,
  readdirSync,
  type Dirent,
} from 'node:fs';
import { mkdir, open, readdir, rename, rm, rmdir, type FileHandle } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NodeFS } from '@electric-sql/pglite/nodefs';
import { vector } from '@electric-sql/pglite-pgvector';
import {
  PARSERS,
  pgliteDatabase,
  type Database,
  type QueryResult,
  type Transaction,
} from './client';
import { tidyUp } from './upkeep';

type InitOptions = Parameters<NodeFS['init']>[1];
type Module = Parameters<NonNullable<InitOptions['preRun']>[number]>[0];

/** What PostgreSQL calls "I/O error", in its own numbers. */
const EIO = 29;

interface FileStream {
  nfd: number;
  node: unknown;
}
interface NodeFiles {
  stream_ops: object;
  realPath: (node: unknown) => string;
}

/**
 * Waits until a file is on the disk. Windows does it only for who can write in the file, and after a
 * crash PostgreSQL asks it for each of its files with one opened only to read.
 */
function save(file: number, pathOf: () => string): void {
  try {
    fsyncSync(file);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    // The folders are saved by Windows itself.
    if (fstatSync(file).isDirectory()) return;
  }
  const writable = openSync(pathOf(), 'r+');
  try {
    fsyncSync(writable);
  } finally {
    closeSync(writable);
  }
}

/**
 * The library never waits for the disk: when the power goes away the last minutes would be lost, or
 * the whole database. With these files, what PostgreSQL asks to save is on the disk when it goes on.
 */
class DurableFiles extends NodeFS {
  constructor(
    dir: string,
    private readonly onBroken: (error: unknown) => void,
  ) {
    super(dir);
  }

  override async init(pg: PGlite, options: InitOptions): ReturnType<NodeFS['init']> {
    const { emscriptenOpts } = await super.init(pg, options);
    const connect = (module: Module) => {
      const files = module.NODEFS as unknown as NodeFiles;
      const fsync = ({ nfd, node }: FileStream): number => {
        try {
          save(nfd, () => files.realPath(node));
          return 0;
        } catch (error) {
          this.onBroken(error);
          return EIO;
        }
      };
      Object.assign(files.stream_ops, { fsync });
    };
    return {
      emscriptenOpts: { ...emscriptenOpts, preRun: [...(emscriptenOpts.preRun ?? []), connect] },
    };
  }
}

/** `-F` is "do not wait for the disk", and the way to wait must be one that these files know. */
const START_PARAMS = [
  ...PGlite.defaultStartParams.filter((param) => param !== '-F'),
  '-c',
  'wal_sync_method=fsync',
];
/** The journal is made of files of 1 MB instead of 16: it takes less room, here and in the copies. */
const INIT_PARAMS = ['--wal-segsize=1'];

async function openFiles(dir: string, onBroken: (error: unknown) => void): Promise<PGlite> {
  const files = new DurableFiles(dir, onBroken);
  try {
    return await PGlite.create({
      fs: files,
      extensions: { vector },
      parsers: PARSERS,
      startParams: START_PARAMS,
      initDbStartParams: INIT_PARAMS,
    });
  } catch (error) {
    // On Windows nobody could put this folder aside while its files are open.
    await files.closeFs().catch(() => undefined);
    throw error;
  }
}

async function sync(path: string, flags: string): Promise<void> {
  const file = await open(path, flags);
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}

/** Waits until the names in a folder are on the disk. On Windows there is nothing to wait for. */
export async function syncNames(dir: string): Promise<void> {
  await sync(dir, 'r').catch(() => undefined);
}

/** Waits until every file of a folder is on the disk, whoever has written it. */
export async function syncFolder(dir: string): Promise<void> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const paths = (wanted: (entry: Dirent) => boolean) =>
    entries.filter(wanted).map((entry) => join(entry.parentPath, entry.name));
  const files = paths((entry) => entry.isFile());
  while (files.length > 0) {
    await Promise.all(files.splice(0, 16).map((file) => sync(file, 'r+')));
  }
  for (const folder of [...paths((entry) => entry.isDirectory()), dir]) await syncNames(folder);
}

/** Made elsewhere and then moved: if the power goes away meanwhile, there is no half database. */
async function create(dir: string): Promise<void> {
  const place = `${dir}-new`;
  await rm(place, { recursive: true, force: true });
  await mkdir(place, { recursive: true });
  const db = await openFiles(place, () => undefined);
  await db.close();
  await syncFolder(place);
  if (existsSync(dir)) await rmdir(dir);
  await rename(place, dir);
  await syncNames(dirname(dir));
}

/** After these the engine is dead: every other request would fail, or never end. */
function isFatal(error: unknown): boolean {
  const { severity, name } = error as { severity?: string; name?: string };
  return (
    severity === 'PANIC' ||
    severity === 'FATAL' ||
    name === 'ExitStatus' ||
    error instanceof WebAssembly.RuntimeError
  );
}

export interface SnapshotEntry {
  /** With `/` between the folders, on every system. */
  name: string;
  /** Null for a folder. */
  content: { size: number; data: AsyncIterable<Buffer> | Iterable<Buffer> } | null;
}

/**
 * What the manual of PostgreSQL leaves out of a copy: it belongs to who is running, or is made again
 * by itself. The journal has its own rules.
 */
const LEFT_OUT = new RegExp(
  [
    '^postmaster\\.(?:pid|opts)$',
    '^pg_(?:wal|replslot|dynshmem|notify|serial|snapshots|stat_tmp|subtrans)/',
    '(?:^|/)pgsql_tmp',
    '(?:^|/)pg_internal\\.init',
  ].join('|'),
);
const LAST = 'global/pg_control';
const CHUNK = 1024 * 1024;

/** As many bytes as promised, whatever happens to the file meanwhile. */
async function* contentOf(file: FileHandle, size: number): AsyncGenerator<Buffer> {
  for (let at = 0; at < size;) {
    const chunk = Buffer.alloc(Math.min(CHUNK, size - at));
    const { bytesRead } = await file.read(chunk, 0, chunk.length, at);
    // Shorter than it was: the journal knows about it, and zeros will do.
    yield bytesRead > 0 ? chunk.subarray(0, bytesRead) : chunk;
    at += bytesRead || chunk.length;
  }
}

/** The database that lives in a folder and in this process, for a server that has no other. */
export class EmbeddedDatabase implements Database {
  private readonly inner: Database;
  private busy = false;

  private constructor(
    readonly dir: string,
    private readonly pg: PGlite,
    private readonly onBroken: (error: unknown) => void,
  ) {
    this.inner = pgliteDatabase(pg);
  }

  /**
   * Opens the database of a folder, or makes a new one in an empty folder. `onBroken` is called when
   * the engine cannot go on: the process has to start again, and what was saved is still there.
   */
  static async open(
    dir: string,
    onBroken: (error: unknown) => void = () => undefined,
  ): Promise<EmbeddedDatabase> {
    if (!existsSync(dir) || readdirSync(dir).length === 0) await create(dir);
    // The library would take what is left of a database for the place of a new one.
    if (!existsSync(join(dir, 'PG_VERSION'))) {
      throw new Error(`These files are not a database, or not a whole one: ${dir}`);
    }
    return new EmbeddedDatabase(dir, await openFiles(dir, onBroken), onBroken);
  }

  private async watch<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (isFatal(error)) this.onBroken(error);
      throw error;
    }
  }

  query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
    return this.watch(this.inner.query<T>(sql, params));
  }

  transaction<T>(task: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.watch(this.inner.transaction(task));
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  async tidyUp(): Promise<void> {
    // It would throw away the part of the journal that the copy still needs.
    if (!this.busy) await this.watch(tidyUp(this.pg));
  }

  /**
   * The files of the database, one after the other, while it goes on working. Together they are the
   * database as it is when the last one is given: the journal of what has happened meanwhile, which
   * comes with them, puts the first ones right. It is how PostgreSQL makes its own copies.
   */
  async *snapshot(): AsyncGenerator<SnapshotEntry> {
    if (this.busy) throw new Error('Another copy of the database is being made');
    this.busy = true;
    let started = false;
    try {
      await this.query("select pg_backup_start('jarvis', true)");
      started = true;
      const names = await this.names();
      yield* this.entries(names.filter(({ name }) => !LEFT_OUT.test(name) && name !== LAST));
      yield* this.entries([{ name: LAST, folder: false }]);
      const { rows } = await this.query<{ label: string; last: string }>(
        'select labelfile as label, pg_walfile_name(lsn) as last from pg_backup_stop(false)',
      );
      started = false;
      const [{ label, last } = { label: '', last: '' }] = rows;
      // Tells whoever opens the copy where the journal begins to matter.
      const text = Buffer.from(label);
      yield { name: 'backup_label', content: { size: text.length, data: [text] } };
      const first = /\(file (\w+)\)/.exec(label)?.[1] ?? '';
      const journal = (await readdir(join(this.dir, 'pg_wal')))
        .filter((name) => /^[\dA-F]{24}$/.test(name) && name >= first && name <= last)
        .sort();
      yield* this.entries(journal.map((name) => ({ name: `pg_wal/${name}`, folder: false })));
    } finally {
      if (started) await this.query('select pg_backup_stop(false)').catch(() => undefined);
      this.busy = false;
    }
  }

  /** Each folder before what it contains. */
  private async names(): Promise<{ name: string; folder: boolean }[]> {
    const entries = await readdir(this.dir, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() || entry.isDirectory())
      .map((entry) => ({
        name: relative(this.dir, join(entry.parentPath, entry.name)).split(sep).join('/'),
        folder: entry.isDirectory(),
      }))
      .sort((one, other) => (one.name < other.name ? -1 : 1));
  }

  private async *entries(
    names: readonly { name: string; folder: boolean }[],
  ): AsyncGenerator<SnapshotEntry> {
    for (const { name, folder } of names) {
      if (folder) {
        yield { name, content: null };
        continue;
      }
      const file = await open(join(this.dir, name)).catch((error: NodeJS.ErrnoException) => {
        // Deleted since then: the journal knows about it.
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!file) continue;
      try {
        const { size } = await file.stat();
        yield { name, content: { size, data: contentOf(file, size) } };
      } finally {
        await file.close();
      }
    }
  }
}
