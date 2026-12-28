import { createHmac } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, statfs } from 'node:fs/promises';
import type { Server } from 'node:net';
import { AppError, retry, systemClock, type Clock } from '@jarvis/shared';
import { doorOf, openDoor } from '@jarvis/shared/door';
import type { Config } from '../core/config';
import type { AppLogger } from '../core/logger';
import { Copies, type DataCopy } from './copies';
import { EmbeddedDatabase, syncFolder } from './embedded';
import { isBehind } from './migrator';

/** A computer that is turned on for a part of the day still has a copy each day. */
const COPY_AFTER_MS = 20 * 3_600_000;
/** After one that has not succeeded: it is a long work, and the reason hardly goes away by itself. */
const TRY_AGAIN_MS = 6 * 3_600_000;
/** With less than this the database cannot even open. */
const LEAST_ROOM_BYTES = 50_000_000;

/** File systems where a program cannot have a door: some shared folders, for example. */
const NO_DOORS = new Set(['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EINVAL', 'EPERM', 'EACCES']);

type Place = Pick<Config, 'dataDir' | 'jwtSecret'>;

/** Where to knock to talk with the server that uses this folder, and how to be recognised. */
export function serverDoor({ dataDir, jwtSecret }: Place): [door: string, key: string] {
  return [
    doorOf(dataDir, 'jarvis-server'),
    createHmac('sha256', jwtSecret).update('the door of the server').digest('hex'),
  ];
}

/** Keeps every other process away from the data. Null where the file system has no doors. */
export async function lockData(
  place: Place,
  answer: (request: string) => unknown,
): Promise<Server | null> {
  await mkdir(place.dataDir, { recursive: true, mode: 0o700 });
  let door: Server | null;
  try {
    door = await openDoor(...serverDoor(place), answer);
  } catch (error) {
    if (NO_DOORS.has((error as { code?: string }).code ?? '')) return null;
    throw error;
  }
  if (!door) throw new AppError('conflict', 'JARVIS è già in funzione, con gli stessi dati');
  return door;
}

export interface KeeperOptions {
  config: Place & { database: Extract<Config['database'], { kind: 'pglite' }> };
  logger: AppLogger;
  /** The database cannot go on: the process has to start again. */
  onBroken: (error: unknown) => void;
  clock?: Clock;
}

/**
 * Looks after the data of a server that has no other program for them. Nobody else can use them
 * meanwhile; there is a copy each day; and when they are damaged the last good copy takes their
 * place.
 */
export class Keeper {
  readonly copies: Copies;
  /** The copy that has taken the place of the data, at this start. */
  restored: DataCopy | null = null;
  /** What to say to who knocks at the door of the server. */
  answer: (request: string) => unknown = () => {
    throw new AppError('conflict', 'JARVIS si sta avviando: riprova tra poco');
  };
  private door: Server | null = null;
  private tryAgainAt = 0;
  private readonly clock: Clock;

  constructor(private readonly options: KeeperOptions) {
    const { dir, copies } = options.config.database;
    this.clock = options.clock ?? systemClock;
    this.copies = new Copies({ database: dir, folder: copies, clock: this.clock });
  }

  async open(): Promise<EmbeddedDatabase> {
    const { config, logger } = this.options;
    this.door = await lockData(config, (request) => this.answer(request));
    if (!this.door) logger.warn({ folder: config.dataDir }, 'no local commands in this folder');
    try {
      const db = await this.openData();
      if (await isBehind(db)) await this.copyBeforeChanges(db);
      return db;
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  private async openData(): Promise<EmbeddedDatabase> {
    const { config, logger, onBroken } = this.options;
    const { dir } = config.database;
    const open = () => EmbeddedDatabase.open(dir, onBroken);
    const made = await this.copies.list();
    let reason: unknown = new Error(`The database is missing: ${dir}`);
    // A folder that has disappeared is a loss, when there are copies of what it had.
    if (made.length === 0 || (existsSync(dir) && readdirSync(dir).length > 0)) {
      try {
        return await retry(open, { attempts: 3, baseDelayMs: 1_000, shouldRetry: () => true });
      } catch (error) {
        if (made.length === 0) throw error;
        await assertUsable(dir);
        reason = error;
      }
    }
    logger.error({ err: reason }, 'the database does not open: a copy takes its place');
    for (const copy of made) {
      try {
        const { aside } = await this.copies.restore(copy.path);
        const db = await open();
        this.restored = copy;
        logger.warn({ copy: copy.path, aside }, 'the data are the ones of a copy');
        return db;
      } catch (error) {
        logger.error({ err: error, copy: copy.path }, 'this copy cannot be used');
      }
    }
    throw reason;
  }

  /** The new version may change them in a way that the old one would not understand. */
  private async copyBeforeChanges(db: EmbeddedDatabase): Promise<void> {
    try {
      await this.copies.make(db);
    } catch (error) {
      this.options.logger.warn({ err: error }, 'no copy of the data before they change');
    }
  }

  /** Makes the copy of today, when it is time. The error of one that has not succeeded. */
  async copyOfToday(db: EmbeddedDatabase): Promise<unknown> {
    const now = this.clock().getTime();
    if (now < this.tryAgainAt) return null;
    const recent = (await this.copies.list()).some(({ at }) => {
      const age = now - at.getTime();
      return age >= 0 && age < COPY_AFTER_MS;
    });
    if (recent) return null;
    try {
      const { path, bytes } = await this.copies.make(db);
      this.options.logger.info({ path, bytes }, 'the data have a new copy');
      return null;
    } catch (error) {
      if (this.copies.stopped) return null;
      this.tryAgainAt = now + TRY_AGAIN_MS;
      this.options.logger.error({ err: error }, 'the copy of the data has not succeeded');
      return error;
    }
  }

  /** To call when the database is closed: from this moment another process can open it. */
  async close(): Promise<void> {
    const { door } = this;
    this.door = null;
    if (door) await new Promise((resolve) => door.close(resolve));
  }
}

/** Null for a server that has PostgreSQL. */
export function keeperOf(config: Config, logger: AppLogger): Keeper | null {
  const { database } = config;
  if (database.kind !== 'pglite') return null;
  return new Keeper({
    config: { ...config, database },
    logger,
    onBroken: (error) => {
      logger.fatal({ err: error }, 'the database cannot go on');
      process.exit(1);
    },
  });
}

/**
 * There are reasons that have nothing to do with the data: they go away with some help, and an old
 * copy would only take the place of what is still good.
 */
async function assertUsable(dir: string): Promise<void> {
  const { bavail, bsize } = await statfs(dir);
  if (bavail * bsize < LEAST_ROOM_BYTES) {
    throw new AppError('conflict', `Il disco è pieno: JARVIS non può aprire i suoi dati in ${dir}`);
  }
  try {
    await syncFolder(dir);
  } catch (error) {
    throw new AppError('conflict', `JARVIS non può usare i file dei suoi dati, in ${dir}`, {
      cause: error,
    });
  }
}
