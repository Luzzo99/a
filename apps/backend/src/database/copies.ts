import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Worker } from 'node:worker_threads';
import { createGunzip, createGzip } from 'node:zlib';
import { AppError, retry, withTimeout, type Clock } from '@jarvis/shared';
import { pack, unpack } from './archive';
import type { CheckReply, CheckTask } from './check-worker';
import { syncFolder, syncNames, type EmbeddedDatabase } from './embedded';

const WORKER_URL = new URL(
  import.meta.url.endsWith('.ts') ? './check-worker.ts' : './check-worker.js',
  import.meta.url,
);
const CHECK_MS = 15 * 60_000;

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** All the copies of the last days, then one for each week, and the last ones whatever their age. */
const KEPT_DAYS = 7;
const KEPT_WEEKS = 5;
const KEPT_ALWAYS = 3;
/** What must be left on the disk for everything else. */
const SPARE_BYTES = 200_000_000;

export interface DataCopy {
  path: string;
  at: Date;
  bytes: number;
}

const NAME = /^jarvis-(\d{4})-(\d{2})-(\d{2})-(\d{2})\.(\d{2})\.(\d{2})\.tar\.gz$/;

/** The time of this computer, for who looks for a copy in the folder. */
function stamp(at: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join('-');
  return `${day}-${[at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join('.')}`;
}

function timeOf(name: string): Date | null {
  const [, ...parts] = NAME.exec(name) ?? [];
  const [year = 0, month = 0, day = 0, hours = 0, minutes = 0, seconds = 0] = parts.map(Number);
  return year ? new Date(year, month - 1, day, hours, minutes, seconds) : null;
}

/** The copies that are not needed any more, from the list with the newest first. */
export function outdated(copies: readonly DataCopy[], now: Date): DataCopy[] {
  const weeks = new Set<number>();
  return copies.slice(KEPT_ALWAYS).filter(({ at }) => {
    const age = now.getTime() - at.getTime();
    if (age <= KEPT_DAYS * DAY_MS) return false;
    const week = Math.floor(at.getTime() / WEEK_MS);
    if (age > KEPT_WEEKS * WEEK_MS || weeks.has(week)) return true;
    weeks.add(week);
    return false;
  });
}

/** The bytes of all the files of a folder. */
export async function sizeOf(folder: string): Promise<number> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  let bytes = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    // Some files last for a moment.
    bytes += (await stat(join(entry.parentPath, entry.name)).catch(() => null))?.size ?? 0;
  }
  return bytes;
}

/** On Windows an antivirus that is reading a file keeps everybody else away for a moment. */
function patiently<T>(task: () => Promise<T>): Promise<T> {
  return retry(task, {
    attempts: 8,
    baseDelayMs: 100,
    maxDelayMs: 2_000,
    shouldRetry: (error) =>
      ['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes((error as { code?: string }).code ?? ''),
  });
}

const move = (from: string, to: string) => patiently(() => rename(from, to));
const remove = (path: string) => patiently(() => rm(path, { recursive: true, force: true }));

/** Reads the whole database of a folder, in a thread of its own. */
async function readThrough(dir: string, signal?: AbortSignal): Promise<void> {
  const task: CheckTask = { dir };
  const thread = new Worker(WORKER_URL, { workerData: task, env: {}, execArgv: [] });
  const reply = new Promise<CheckReply>((resolve) => {
    const failed = (reason: unknown) => resolve({ ok: false, message: String(reason) });
    thread.once('message', resolve);
    thread.once('error', failed);
    thread.once('exit', (code) => failed(`exit ${code}`));
  });
  const stop = () => void thread.terminate();
  signal?.addEventListener('abort', stop);
  try {
    const result = await withTimeout(CHECK_MS, () => reply);
    signal?.throwIfAborted();
    if (!result.ok) throw new Error(`The copy cannot be read: ${result.message}`);
  } finally {
    signal?.removeEventListener('abort', stop);
    await thread.terminate();
  }
}

/** The copies of the embedded database: made while it works, and trusted only once read again. */
export class Copies {
  private making: Promise<DataCopy> | null = null;
  private readonly stopping = new AbortController();

  constructor(
    private readonly options: {
      /** The folder of the database. */
      database: string;
      /** Where the copies are. */
      folder: string;
      clock: Clock;
    },
  ) {}

  get folder(): string {
    return this.options.folder;
  }

  /** The server is closing: a copy that is not finished is left where it is. */
  stop(): void {
    this.stopping.abort(new AppError('cancelled', 'Il server si sta fermando'));
  }

  get stopped(): boolean {
    return this.stopping.signal.aborted;
  }

  /** From the newest. */
  async list(): Promise<DataCopy[]> {
    const { folder } = this.options;
    const copies: DataCopy[] = [];
    for (const name of await readdir(folder).catch(() => [])) {
      const at = timeOf(name);
      const path = join(folder, name);
      const file = at && (await stat(path).catch(() => null));
      if (file) copies.push({ path, at, bytes: file.size });
    }
    return copies.sort((one, other) => other.at.getTime() - one.at.getTime());
  }

  /** Whoever asks while a copy is being made waits for that one. */
  make(db: EmbeddedDatabase): Promise<DataCopy> {
    this.making ??= this.create(db).finally(() => (this.making = null));
    return this.making;
  }

  private async create(db: EmbeddedDatabase): Promise<DataCopy> {
    const { folder, clock } = this.options;
    const { signal } = this.stopping;
    const at = clock();
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const name of await readdir(folder)) {
      if (name.startsWith('jarvis-') && name.endsWith('.part')) await remove(join(folder, name));
    }
    await this.makeRoom();

    const path = join(folder, `jarvis-${stamp(at)}.tar.gz`);
    const part = `${path}.part`;
    const place = this.beside('check');
    try {
      await pipeline(
        pack(db.snapshot(), at),
        createGzip(),
        createWriteStream(part, { mode: 0o600, flush: true }),
        { signal },
      );
      await this.open(part, place, signal);
      await move(part, path);
      await syncNames(folder);
    } finally {
      await remove(part);
      await remove(place);
    }
    const copies = await this.list();
    for (const old of outdated(copies, at)) await remove(old.path);
    return { path, at, bytes: (await stat(path)).size };
  }

  /** A copy can be as large as the database, and to read it again takes as much. */
  private async makeRoom(): Promise<void> {
    const { database, folder } = this.options;
    const needed = 2 * (await sizeOf(database)) + SPARE_BYTES;
    for (const place of [database, folder]) {
      const { bavail, bsize } = await statfs(place);
      if (bavail * bsize < needed) {
        throw new AppError(
          'conflict',
          `Sul disco non c'è abbastanza spazio per la copia: servono ${Math.ceil(needed / 1e6)} MB in ${place}`,
        );
      }
    }
  }

  private beside(what: string): string {
    return `${this.options.database}-${what}`;
  }

  /** Puts a copy in a folder, and makes sure that it is a database that works. */
  private async open(copy: string, place: string, signal?: AbortSignal): Promise<void> {
    await remove(place);
    await pipeline(
      createReadStream(copy),
      createGunzip(),
      (content: AsyncIterable<Buffer>) => unpack(content, place),
      { signal },
    );
    await readThrough(place, signal);
  }

  /**
   * Puts a copy in the place of the database, which must be closed. The files that were there are
   * only put aside: the answer says where.
   */
  async restore(path: string): Promise<{ aside: string | null }> {
    const { database, clock } = this.options;
    const place = this.beside('restored');
    try {
      await this.open(path, place);
      await syncFolder(place);
      const aside = existsSync(database) ? this.beside(stamp(clock())) : null;
      if (aside) await move(database, aside);
      try {
        await move(place, database);
      } catch (error) {
        if (aside) await move(aside, database);
        throw error;
      }
      await syncNames(dirname(database));
      return { aside };
    } finally {
      await remove(place);
    }
  }
}
