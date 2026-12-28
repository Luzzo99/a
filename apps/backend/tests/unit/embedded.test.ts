import { spawn } from 'node:child_process';
import fs, {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EmbeddedDatabase } from '../../src/database/embedded';

/** Watches what is saved on the disk, or takes the place of who does it. */
function watchDisk(replacement?: (file: number) => void) {
  const spy = vi.spyOn(fs, 'fsyncSync');
  if (replacement) spy.mockImplementation(replacement);
  // Whoever has imported the function by its name sees the change too.
  syncBuiltinESMExports();
  return {
    calls: () => spy.mock.calls.splice(0).length,
    stop: () => {
      spy.mockRestore();
      syncBuiltinESMExports();
    },
  };
}

describe('the embedded database', () => {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-database-'));
  const at = (name: string) => join(root, name);
  /** A database with something inside, closed. */
  const model = at('modello');
  const copyOf = (name: string) => {
    cpSync(model, at(name), { recursive: true });
    return at(name);
  };
  const words = async (db: EmbeddedDatabase) =>
    (await db.query<{ word: string }>('select word from words order by id')).rows.map(
      ({ word }) => word,
    );

  beforeAll(async () => {
    const db = await EmbeddedDatabase.open(model);
    await db.query('create table words (id int generated always as identity, word text)');
    await db.query("insert into words (word) values ('uno'), ('due')");
    await db.close();
  });
  // An antivirus may still be reading them, on Windows.
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

  it('waits for the disk before it says that something is saved', async () => {
    const db = await EmbeddedDatabase.open(copyOf('durevole'));
    const disk = watchDisk();
    await db.query("insert into words (word) values ('tre')");
    expect(disk.calls()).toBeGreaterThan(0);
    await words(db);
    expect(disk.calls()).toBe(0);
    disk.stop();
    await db.close();
  });

  it('says that it cannot go on when the disk does not save', async () => {
    const broken = vi.fn();
    const dir = copyOf('disco-rotto');
    const db = await EmbeddedDatabase.open(dir, broken);
    const disk = watchDisk(() => {
      throw new Error('EIO: i/o error');
    });
    await expect(db.query("insert into words (word) values ('tre')")).rejects.toThrow();
    expect(broken).toHaveBeenCalled();
    disk.stop();
    // The server starts again, and finds what had been saved.
    const again = await EmbeddedDatabase.open(dir);
    expect((await words(again)).slice(0, 2)).toEqual(['uno', 'due']);
    await again.close();
  });

  it('keeps what it has saved when the process is killed', async () => {
    const dir = copyOf('ucciso');
    const program = fileURLToPath(new URL('../support/write-until-killed.ts', import.meta.url));
    const child = spawn(process.execPath, ['--import', 'tsx', program, dir], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let told = '';
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', () => reject(new Error('It stopped by itself')));
      child.stdout.on('data', (text: Buffer) => {
        told += text.toString();
        if (told.split('\n').length > 40) {
          child.removeAllListeners('exit');
          child.once('exit', () => resolve());
          child.kill('SIGKILL');
        }
      });
    });
    const saved = told.split('\n').slice(0, -1);
    const broken = vi.fn();
    const db = await EmbeddedDatabase.open(dir, broken);
    expect(await words(db)).toEqual(expect.arrayContaining(['uno', 'due', ...saved]));
    expect(broken).not.toHaveBeenCalled();
    await db.close();
  });

  it.runIf(process.platform === 'linux')(
    'starts again after a crash where only who writes in a file can save it, as on Windows',
    async () => {
      const working = await EmbeddedDatabase.open(copyOf('al-lavoro'));
      await working.query("insert into words (word) values ('tre')");
      // The files as they are now, while it works, are those that a crash would leave.
      const dir = at('interrotto');
      cpSync(at('al-lavoro'), dir, { recursive: true });
      await working.close();

      const save = fs.fsyncSync;
      const broken = vi.fn();
      const disk = watchDisk((file) => {
        const flags = /flags:\s+(\d+)/.exec(readFileSync(`/proc/self/fdinfo/${file}`, 'utf8'))?.[1];
        if ((parseInt(flags ?? '0', 8) & 3) === fs.constants.O_RDONLY) {
          throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
        }
        save(file);
      });
      const db = await EmbeddedDatabase.open(dir, broken);
      expect(disk.calls()).toBeGreaterThan(100);
      disk.stop();
      expect(broken).not.toHaveBeenCalled();
      expect(await words(db)).toEqual(['uno', 'due', 'tre']);
      await db.close();
    },
  );

  it('never makes a new database where there are other files', async () => {
    const dir = copyOf('senza-versione');
    rmSync(join(dir, 'PG_VERSION'));
    const before = readdirSync(dir).sort();
    await expect(EmbeddedDatabase.open(dir)).rejects.toThrow('not a database');
    expect(readdirSync(dir).sort()).toEqual(before);
  });

  it('makes a new one in an empty folder, or where there is none', async () => {
    mkdirSync(at('vuota'));
    // What an interrupted start had left.
    mkdirSync(at('vuota-new'));
    fs.writeFileSync(join(at('vuota-new'), 'mezzo'), 'x');
    const db = await EmbeddedDatabase.open(at('vuota'));
    const { rows } = await db.query<{ wal_segment_size: string }>('show wal_segment_size');
    expect(rows).toEqual([{ wal_segment_size: '1MB' }]);
    await db.close();
    expect(existsSync(at('vuota-new'))).toBe(false);
  });

  it('leaves the files alone when they are damaged, so that they can be put aside', async () => {
    const dir = copyOf('danneggiato');
    fs.writeFileSync(join(dir, 'global/pg_control'), Buffer.alloc(8192));
    await expect(EmbeddedDatabase.open(dir)).rejects.toThrow();
    fs.renameSync(dir, at('messo-da-parte'));
    expect(existsSync(at('messo-da-parte'))).toBe(true);
  });

  // It writes more than twenty megabytes, which on a slow disk take their time.
  const slow = { timeout: 90_000 };
  it('empties its journal when it is long, but not while a copy needs it', slow, async () => {
    const db = await EmbeddedDatabase.open(copyOf('diario'));
    const journal = async () => {
      const { rows } = await db.query<{ bytes: number }>(
        'select (pg_current_wal_lsn() - redo_lsn)::int8 as bytes from pg_control_checkpoint()',
      );
      return rows[0]?.bytes ?? 0;
    };
    await db.query(
      'insert into words (word) select repeat(md5(i::text), 60) from generate_series(1, 6000) i',
    );
    expect(await journal()).toBeGreaterThan(8 * 1024 * 1024);
    const copy = db.snapshot();
    await copy.next();
    // To begin a copy the database puts everything in its place.
    await db.query('update words set word = word || $1', ['!']);
    const long = await journal();
    expect(long).toBeGreaterThan(8 * 1024 * 1024);
    await db.tidyUp();
    expect(await journal()).toBeGreaterThanOrEqual(long);
    await copy.return(undefined);
    await db.tidyUp();
    expect(await journal()).toBeLessThan(100_000);
    await db.close();
  });

  it('gives one copy at a time, and another one after a copy that was abandoned', async () => {
    const db = await EmbeddedDatabase.open(copyOf('due-copie'));
    const first = db.snapshot();
    await first.next();
    await expect(db.snapshot().next()).rejects.toThrow('Another copy');
    await first.return(undefined);
    const names: string[] = [];
    for await (const { name } of db.snapshot()) names.push(name);
    expect(names).toEqual(expect.arrayContaining(['base', 'PG_VERSION', 'backup_label']));
    expect(names.some((name) => /^pg_wal\/[\dA-F]{24}$/.test(name))).toBe(true);
    expect(names).not.toContain('postmaster.pid');
    await db.close();
  });
});
