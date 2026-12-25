import { IdbFs, PGlite, type Extension } from '@electric-sql/pglite';
import { z } from 'zod';
import { PARSERS, pgliteDatabase, type Database } from '../../../backend/src/database/client';

/** The files of PostgreSQL, one after the other: the binary ones are in base64. */
export const PostgresFilesSchema = z.array(
  z.union([
    z.object({ name: z.string(), text: z.string() }),
    z.object({ name: z.string(), base64: z.string() }),
  ]),
);

/** The three files of pgvector, as the build leaves them. */
export const VectorFilesSchema = z.object({ control: z.string(), sql: z.string() });

interface Files {
  bytes: (name: string) => Promise<ArrayBuffer>;
  json: <T>(name: string, schema: z.ZodType<T>) => Promise<T>;
}

/** What is needed of the disk of PostgreSQL in memory. */
interface Disk {
  FS: {
    mkdirTree(path: string): void;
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

/** Where the browser keeps the database. */
const NAME = 'jarvis';

/** How many times a copy is tried again before leaving it to the next change. */
const COPIES = 3;

/** The files of the database, copied to the disk of the browser after every change. */
class BrowserDisk extends IdbFs {
  /** The database goes on during a copy, which fails if a file disappears in the meantime. */
  override async syncToFs(): Promise<void> {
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

export async function openDatabase(
  files: Files,
  { keep, onStep }: { keep: boolean; onStep: () => void },
): Promise<Database> {
  const step = async <T>(work: Promise<T>): Promise<T> => {
    const result = await work;
    onStep();
    return result;
  };
  const [pgliteWasmModule, initdbWasmModule, parts, vector] = await Promise.all([
    step(files.bytes('postgres.wasm').then((bytes) => WebAssembly.compile(bytes))),
    step(files.bytes('initdb.wasm').then((bytes) => WebAssembly.compile(bytes))),
    step(files.json('postgres-files.json', PostgresFilesSchema)),
    step(vectorExtension(files)),
  ]);
  const db = await PGlite.create({
    ...(keep ? { fs: new BrowserDisk(NAME) } : {}),
    pgliteWasmModule,
    initdbWasmModule,
    fsBundle: new Blob(
      parts.map((part) => ('text' in part ? part.text : Buffer.from(part.base64, 'base64'))),
    ),
    extensions: { vector },
    parsers: PARSERS,
    // Answers do not wait for the browser to write on its disk.
    relaxedDurability: true,
  });
  onStep();
  return pgliteDatabase(db);
}

/** Throws away everything, for whoever finds a database that no longer opens. */
export function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(`/pglite/${NAME}`);
    request.addEventListener('success', () => resolve());
    request.addEventListener('error', () => reject(request.error ?? new Error('Not deleted')));
  });
}
