import { IdbFs } from '@electric-sql/pglite';

/** The files of PostgreSQL, which works in memory, kept by the browser when the page is closed. */

/** What comes straight from the memory of PostgreSQL has the first of these two types. */
type Bytes = Int8Array | Uint8Array;

/** What is kept of a file, or of a folder, which has no contents. */
export interface KeptFile {
  timestamp: Date;
  mode: number;
  contents?: Bytes;
}

/** Where the files are kept. */
export interface Store {
  /** All of them, a folder before what it contains. From now on only this window can write them. */
  claim(): Promise<Map<string, KeptFile>>;
  /**
   * Writes everything or nothing. `null` stands for a file that is no longer there. Fails with
   * `TakenError` once another window has claimed the files.
   */
  write(changes: Map<string, KeptFile | null>, options: { fromNothing: boolean }): Promise<void>;
}

/** Another window has the files now. */
export class TakenError extends Error {
  constructor() {
    super('The files belong to another window');
  }
}

/** A file or a folder in memory, as Emscripten writes it. */
interface Node {
  mode: number;
  mtime: number;
  contents?: Bytes | Record<string, Node>;
  usedBytes?: number;
}

/** What is needed of the disk in memory. */
export interface Disk {
  FS: {
    lookupPath(path: string): { node: Node };
    mkdirTree(path: string, mode?: number): void;
    writeFile(path: string, data: string | Bytes, options?: { canOwn: boolean }): void;
    chmod(path: string, mode: number): void;
    utime(path: string, accessed: number, changed: number): void;
  };
}

/** The name of the disk and, after the folder where PGlite puts it, the beginning of every path. */
const NAME = 'jarvis';
const ROOT = `/pglite/${NAME}`;
/** Without this file there is no database. */
const FIRST_FILE = `${ROOT}/PG_VERSION`;

const bytesOf = ({ contents }: Node): Bytes | null =>
  ArrayBuffer.isView(contents) ? contents : null;

const timeOf = (node: Node): number => (bytesOf(node) ? node.mtime : 0);

function copyOf(node: Node): KeptFile {
  const bytes = bytesOf(node);
  return {
    timestamp: new Date(timeOf(node)),
    mode: node.mode,
    // The rest of the array is there for what will be written later.
    ...(bytes ? { contents: bytes.slice(0, node.usedBytes) } : {}),
  };
}

function* walk(path: string, node: Node): Generator<[string, Node]> {
  if (bytesOf(node)) return;
  for (const [name, child] of Object.entries((node.contents ?? {}) as Record<string, Node>)) {
    yield [`${path}/${name}`, child];
    yield* walk(`${path}/${name}`, child);
  }
}

/** One answer makes dozens of changes: they are copied together, or when somebody waits for them. */
const COPY_AFTER_MS = 100;
/** How many times a copy is tried before giving up until the next change. */
const ATTEMPTS = 3;

export class BrowserDisk extends IdbFs {
  /** When the kept files were changed. Null when it is not known what the browser has. */
  private kept: Map<string, number> | null = null;
  private copying: Promise<void> = Promise.resolve();
  private next: Promise<void> | undefined;

  constructor(
    private readonly store: Store,
    private readonly files: Map<string, KeptFile>,
    /** Fills an empty disk. */
    private readonly fill: (disk: Disk) => Promise<void>,
    /** Called when the browser does not keep the files any more. */
    private readonly onTrouble: (error: unknown) => void,
  ) {
    super(NAME);
  }

  static isEmpty = (files: Map<string, KeptFile>): boolean => !files.has(FIRST_FILE);

  override async initialSyncFs(): Promise<void> {
    const { files, disk } = this;
    if (BrowserDisk.isEmpty(files)) {
      await this.fill(disk);
      // Nobody waits for it: until it is done, the next time begins with a new database.
      void this.save();
      return;
    }
    for (const [path, { mode, timestamp, contents }] of files) {
      if (contents) disk.FS.writeFile(path, contents, { canOwn: true });
      else disk.FS.mkdirTree(path, mode);
      disk.FS.chmod(path, mode);
      disk.FS.utime(path, timestamp.getTime(), timestamp.getTime());
    }
    this.kept = new Map([...files].map(([path, { timestamp }]) => [path, timestamp.getTime()]));
    files.clear();
  }

  /** Called by PGlite after every query. */
  override async syncToFs(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, COPY_AFTER_MS));
    await this.save();
  }

  /** Resolves when the browser keeps everything that has been done so far, or cannot keep it. */
  save(): Promise<void> {
    // The copy in progress may have begun before the last change.
    this.next ??= this.copying.then(() => {
      this.next = undefined;
      this.copying = this.copy();
      return this.copying;
    });
    return this.next;
  }

  private get disk(): Disk {
    return this.pg?.Module as unknown as Disk;
  }

  private async copy(): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.copyChanges();
        return;
      } catch (error) {
        if (attempt < ATTEMPTS && !(error instanceof TakenError)) continue;
        this.onTrouble(error);
        return;
      }
    }
  }

  /** The database does nothing between the first and the last file: the copy is of one moment. */
  private async copyChanges(): Promise<void> {
    const before = this.kept;
    const now = Date.now();
    const after = new Map<string, number>();
    const changes = new Map<string, KeptFile | null>();
    for (const [path, node] of walk(ROOT, this.disk.FS.lookupPath(ROOT).node)) {
      const changed = timeOf(node);
      // Another change in this same millisecond could not be told from this one.
      after.set(path, changed < now ? changed : NaN);
      if (before?.get(path) !== changed) changes.set(path, copyOf(node));
    }
    for (const path of before?.keys() ?? []) if (!after.has(path)) changes.set(path, null);
    if (changes.size === 0) return;
    // After a failure nothing is taken for granted: the next copy is of everything.
    this.kept = null;
    await this.store.write(changes, { fromNothing: before === null });
    this.kept = after;
  }
}

/** Those of Emscripten, which wrote the files of the first versions of this page. */
const VERSION = 21;
const TABLE = 'FILE_DATA';
/** Which window has the files. It is kept among them, in a place that none of them can have. */
const OWNER = `${ROOT}.owner`;

const failureOf = (request: { error: DOMException | null }) =>
  request.error ?? new Error('The browser gave no reason');

/** The files in the database that every browser gives to a page. */
export class BrowserStore implements Store {
  private connection: Promise<IDBDatabase> | undefined;
  /** The versions of the page that did not have an owner see it as one more folder, and remove it. */
  private readonly owner = { timestamp: new Date(0), mode: 0, window: crypto.randomUUID() };

  /** Throws away everything, for whoever finds a database that no longer opens. */
  static async forget(): Promise<void> {
    const store = new BrowserStore();
    await store.claim();
    await store.write(new Map(), { fromNothing: true });
  }

  claim(): Promise<Map<string, KeptFile>> {
    return this.transaction((table, finish) => {
      table.put(this.owner, OWNER);
      const paths = table.getAllKeys();
      const files = table.getAll() as IDBRequest<KeptFile[]>;
      // Not before: Chrome says that all is over while the largest files are still coming from the disk.
      files.addEventListener('success', () => finish());
      return () => {
        const found = new Map(
          paths.result.map((path, index) => [path as string, files.result[index]!]),
        );
        found.delete(OWNER);
        return found;
      };
    });
  }

  write(
    changes: Map<string, KeptFile | null>,
    { fromNothing }: { fromNothing: boolean },
  ): Promise<void> {
    return this.transaction((table, finish) => {
      const request = table.get(OWNER) as IDBRequest<typeof this.owner | undefined>;
      request.addEventListener('success', () => {
        // Nobody has them after the person has deleted what the sites keep.
        if (request.result && request.result.window !== this.owner.window) {
          return finish(new TakenError());
        }
        if (fromNothing) table.clear();
        table.put(this.owner, OWNER);
        for (const [path, file] of changes) {
          if (file) table.put(file, path);
          else table.delete(path);
        }
        finish();
      });
      return () => undefined;
    });
  }

  /** `finish` is for when nothing else will be asked: with an error, nothing changes. */
  private async transaction<T>(
    work: (table: IDBObjectStore, finish: (error?: Error) => void) => () => T,
  ): Promise<T> {
    this.connection ??= this.connect();
    try {
      const db = await this.connection;
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(TABLE, 'readwrite', { durability: 'relaxed' });
        let failure: Error | undefined;
        const result = work(transaction.objectStore(TABLE), (error) => {
          failure = error;
          if (error) transaction.abort();
          // The browser can end it even if this page is put to sleep, and the others do not wait for it.
          else transaction.commit();
        });
        transaction.addEventListener('complete', () => resolve(result()));
        transaction.addEventListener('abort', () => reject(failure ?? failureOf(transaction)));
      });
    } catch (error) {
      // An iPhone can take the connection away from a page left behind for long: a new one is needed.
      this.disconnect();
      throw error;
    }
  }

  private connect(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(ROOT, VERSION);
      request.addEventListener('upgradeneeded', () => request.result.createObjectStore(TABLE));
      request.addEventListener('success', () => resolve(request.result));
      request.addEventListener('error', () => reject(failureOf(request)));
    });
  }

  private disconnect(): void {
    const { connection } = this;
    this.connection = undefined;
    connection?.then((db) => db.close()).catch(() => undefined);
  }
}
