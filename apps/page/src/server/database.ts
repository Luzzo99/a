import { IdbFs, MemoryFS, PGlite, type Extension } from '@electric-sql/pglite';
import { z } from 'zod';
import { PARSERS, pgliteDatabase, type Database } from '../../../backend/src/database/client';
import { START_PARAMS } from './settings';

/** The files of PostgreSQL, one after the other: the binary ones are in base64. */
export const PostgresFilesSchema = z.array(
  z.union([
    z.object({ name: z.string(), text: z.string() }),
    z.object({ name: z.string(), base64: z.string() }),
  ]),
);

/** The three files of pgvector, as the build leaves them. */
export const VectorFilesSchema = z.object({ control: z.string(), sql: z.string() });

/** A new database with all its tables. In its files a number stands for that many zeros. */
export const ReadyDatabaseSchema = z.object({
  folders: z.array(z.string()),
  files: z.array(z.object({ name: z.string(), parts: z.array(z.union([z.string(), z.number()])) })),
});
type ReadyDatabase = z.infer<typeof ReadyDatabaseSchema>;

interface Files {
  module: (name: string) => Promise<WebAssembly.Module>;
  bytes: (name: string) => Promise<ArrayBuffer>;
  json: <T>(name: string, schema: z.ZodType<T>) => Promise<T>;
}

/** What is needed of the disk of PostgreSQL in memory. */
interface Disk {
  FS: {
    analyzePath(path: string): { exists: boolean };
    mkdirTree(path: string, mode?: number): void;
    writeFile(path: string, data: string | Uint8Array): void;
    createPreloadedFile(
      parent: string,
      name: string,
      data: Uint8Array,
      canRead: boolean,
      canWrite: boolean,
    ): void;
  };
}

const HOME = '/pglite';

/** Puts pgvector where PostgreSQL looks for it, before it starts. */
async function vectorExtension(files: Files): Promise<Extension> {
  const [{ control, sql }, library] = await Promise.all([
    files.json('vector.json', VectorFilesSchema),
    files.bytes('vector.wasm'),
  ]);
  const install = ({ FS }: Disk) => {
    const folder = `${HOME}/share/postgresql/extension`;
    FS.mkdirTree(folder);
    FS.mkdirTree(`${HOME}/lib/postgresql`);
    FS.writeFile(`${folder}/vector.control`, control);
    FS.writeFile(`${folder}/vector--1.0.0.sql`, sql);
    // The start waits until the library has been compiled.
    FS.createPreloadedFile(
      `${HOME}/lib/postgresql`,
      'vector.so',
      new Uint8Array(library),
      true,
      true,
    );
  };
  return {
    name: 'vector',
    setup: async (_db, options: { preRun?: ((disk: Disk) => void)[] }) => ({
      emscriptenOpts: { ...options, preRun: [...(options.preRun ?? []), install] },
    }),
  };
}

/** Where PostgreSQL has its database. */
const DATA = `${HOME}/data`;

function put({ FS }: Disk, { folders, files }: ReadyDatabase): void {
  // Others must not be able to read them, or PostgreSQL does not start.
  const mkdir = (path: string) => FS.mkdirTree(path, 0o700);
  mkdir(DATA);
  for (const folder of folders) mkdir(`${DATA}/${folder}`);
  for (const { name, parts } of files) {
    const data = parts.map((part) =>
      typeof part === 'number' ? Buffer.alloc(part) : Buffer.from(part, 'base64'),
    );
    FS.writeFile(`${DATA}/${name}`, Buffer.concat(data));
  }
}

/** Without a disk, every time begins with a new database. */
class Memory extends MemoryFS {
  constructor(private readonly ready: () => Promise<ReadyDatabase>) {
    super();
  }

  override async initialSyncFs(): Promise<void> {
    put(this.pg?.Module as unknown as Disk, await this.ready());
  }
}

/** Where the browser keeps the database. */
const NAME = 'jarvis';
const STORE = `/pglite/${NAME}`;

/** Changes are copied together: one answer makes dozens of them. */
const COPY_EVERY_MS = 200;

/** How many times a copy is tried again before leaving it to the next change. */
const COPIES = 3;

/** The files of the database, copied to the disk of the browser after every change. */
class BrowserDisk extends IdbFs {
  constructor(private readonly ready: () => Promise<ReadyDatabase>) {
    super(NAME);
  }

  override async initialSyncFs(): Promise<void> {
    await super.initialSyncFs();
    const disk = this.pg?.Module as unknown as Disk;
    if (disk.FS.analyzePath(`${DATA}/PG_VERSION`).exists) return;
    put(disk, await this.ready());
    await this.copy();
  }

  override async syncToFs(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, COPY_EVERY_MS));
    await this.copy();
  }

  /** The database goes on during a copy, which fails if a file disappears in the meantime. */
  private async copy(): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await super.syncToFs();
        return;
      } catch (error) {
        if (attempt === COPIES) throw error;
      }
    }
  }
}

/** PostgreSQL empties its journal only when it starts: a page left open would make it grow. */
const LONG_JOURNAL = 8 * 1024 * 1024;
const LOOK_EVERY_MS = 60_000;

async function emptyJournal(db: PGlite): Promise<void> {
  const { rows } = await db.query<{ long: boolean }>(
    'select pg_current_wal_lsn() - redo_lsn > $1 as long from pg_control_checkpoint()',
    [LONG_JOURNAL],
  );
  if (rows[0]?.long) await db.exec('checkpoint');
}

/** The program that makes a new database: never used, and without this it would be downloaded. */
const NO_PROGRAM = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);

/** False also where the browser does not say: then the new database is downloaded for nothing. */
async function hasDatabase(): Promise<boolean> {
  try {
    return (await indexedDB.databases()).some(({ name }) => name === STORE);
  } catch {
    return false;
  }
}

export async function openDatabase(
  files: Files,
  { keep, onStep }: { keep: boolean; onStep: () => void },
): Promise<Database> {
  const step = async <T>(work: Promise<T>): Promise<T> => {
    const result = await work;
    onStep();
    return result;
  };
  const download = () => files.json('database.json', ReadyDatabaseSchema);
  const known = keep && (await hasDatabase());
  const ready = known ? null : download();
  const [pgliteWasmModule, parts, vector] = await Promise.all([
    step(files.module('postgres.wasm')),
    step(files.json('postgres-files.json', PostgresFilesSchema)),
    step(vectorExtension(files)),
    step(Promise.resolve(ready)),
  ]);
  const begin = () => ready ?? download();
  const db = await PGlite.create({
    fs: keep ? new BrowserDisk(begin) : new Memory(begin),
    pgliteWasmModule,
    initdbWasmModule: new WebAssembly.Module(NO_PROGRAM),
    fsBundle: new Blob(
      parts.map((part) => ('text' in part ? part.text : Buffer.from(part.base64, 'base64'))),
    ),
    extensions: { vector },
    parsers: PARSERS,
    startParams: [...PGlite.defaultStartParams, ...START_PARAMS],
    // Answers do not wait for the browser to write on its disk.
    relaxedDurability: true,
  });
  onStep();
  // If it does not work this time, it will the next.
  setInterval(() => void emptyJournal(db).catch(() => undefined), LOOK_EVERY_MS);
  return pgliteDatabase(db);
}

/** Throws away everything, for whoever finds a database that no longer opens. */
export function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(STORE);
    request.addEventListener('success', () => resolve());
    request.addEventListener('error', () => reject(request.error ?? new Error('Not deleted')));
  });
}
