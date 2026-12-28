import { MemoryFS, PGlite, type Extension } from '@electric-sql/pglite';
import { z } from 'zod';
import { PARSERS, pgliteDatabase, type Database } from '../../../backend/src/database/client';
import { BrowserDisk, BrowserStore, type Disk } from './disk';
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

/** To put a library where it will be compiled before the start. */
interface Preload extends Disk {
  FS: Disk['FS'] & {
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
  const install = ({ FS }: Preload) => {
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
    setup: async (_db, options: { preRun?: ((disk: Preload) => void)[] }) => ({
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

/** Without a place to keep them, every time begins with a new database. */
class Memory extends MemoryFS {
  constructor(private readonly fill: (disk: Disk) => Promise<void>) {
    super();
  }

  override initialSyncFs(): Promise<void> {
    return this.fill(this.pg?.Module as unknown as Disk);
  }
}

/**
 * Elsewhere PostgreSQL does this by itself, in the background. Here its journal, and the room of what
 * has been deleted, would only grow while the page is open.
 */
const LONG_JOURNAL = 8 * 1024 * 1024;
const LOOK_EVERY_MS = 60_000;

export async function tidyUp(db: PGlite): Promise<void> {
  const { rows } = await db.query<{ long: boolean }>(
    'select pg_current_wal_lsn() - redo_lsn > $1 as long from pg_control_checkpoint()',
    [LONG_JOURNAL],
  );
  if (!rows[0]?.long) return;
  // Each by itself: the first is not allowed together with others.
  await db.exec('vacuum');
  await db.exec('checkpoint');
}

/** The program that makes a new database: never used, and without this it would be downloaded. */
const NO_PROGRAM = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);

/** An answer does not wait longer than this for the browser to write. */
const LONGEST_COPY_MS = 1_000;

function within(ms: number, work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export interface OpenDatabase {
  db: Database;
  /** Resolves when what has been done so far will still be there the next time. */
  saved: () => Promise<void>;
}

export async function openDatabase(
  files: Files,
  {
    keep,
    onStep,
    onTrouble,
  }: { keep: boolean; onStep: () => void; onTrouble: (error: unknown) => void },
): Promise<OpenDatabase> {
  const step = async <T>(work: Promise<T>): Promise<T> => {
    const result = await work;
    onStep();
    return result;
  };
  const store = new BrowserStore();
  const readKept = async () => {
    const kept = keep ? await store.read() : new Map<never, never>();
    const ready = BrowserDisk.isEmpty(kept)
      ? await files.json('database.json', ReadyDatabaseSchema)
      : null;
    const fill = async (disk: Disk) => {
      if (ready) put(disk, ready);
    };
    return keep ? new BrowserDisk(store, kept, fill, onTrouble) : new Memory(fill);
  };
  const [pgliteWasmModule, parts, vector, disk] = await Promise.all([
    step(files.module('postgres.wasm')),
    step(files.json('postgres-files.json', PostgresFilesSchema)),
    step(vectorExtension(files)),
    step(readKept()),
  ]);
  const db = await PGlite.create({
    fs: disk,
    pgliteWasmModule,
    initdbWasmModule: new WebAssembly.Module(NO_PROGRAM),
    fsBundle: new Blob(
      parts.map((part) => ('text' in part ? part.text : Buffer.from(part.base64, 'base64'))),
    ),
    extensions: { vector },
    parsers: PARSERS,
    startParams: [...PGlite.defaultStartParams, ...START_PARAMS],
    // A query does not wait for the browser to write: the answer of the server does.
    relaxedDurability: true,
  });
  onStep();
  // If it does not work this time, it will the next.
  setInterval(() => void tidyUp(db).catch(() => undefined), LOOK_EVERY_MS);
  return {
    db: pgliteDatabase(db),
    saved: async () => {
      if (disk instanceof BrowserDisk) await within(LONGEST_COPY_MS, disk.save());
    },
  };
}
