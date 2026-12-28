import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  openSync,
  closeSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { silentLogger } from '@jarvis/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pack } from '../../src/database/archive';
import { Copies, outdated, type DataCopy } from '../../src/database/copies';
import { EmbeddedDatabase, type SnapshotEntry } from '../../src/database/embedded';
import { migrate } from '../../src/database/migrator';

// A thousand small files at a time: some disks, and Windows, are not made for that.
vi.setConfig({ testTimeout: 60_000 });

const DAY = 86_400_000;

describe('the copies of the embedded database', () => {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-copie-'));
  const model = join(root, 'modello');
  let count = 0;
  let database = '';
  let folder = '';
  let now = new Date(2026, 11, 28, 3, 12, 44);
  let copies: Copies;

  beforeAll(async () => {
    const db = await EmbeddedDatabase.open(model);
    await migrate(db, silentLogger);
    await db.query('create table words (id int generated always as identity, word text)');
    await db.query("insert into words (word) select 'parola ' || i from generate_series(1, 500) i");
    await db.close();
  });
  beforeEach(() => {
    count += 1;
    // Spaces and accents are common in the names of the folders of a person.
    database = join(root, `caso ${count}`, 'pglite');
    folder = join(root, `caso ${count}`, 'le mie copie è');
    cpSync(model, database, { recursive: true });
    now = new Date(2026, 11, 28, 3, 12, 44);
    copies = new Copies({ database, folder, clock: () => now });
  });
  // An antivirus may still be reading them, on Windows.
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

  const countWords = async (db: EmbeddedDatabase) => {
    const { rows } = await db.query<{ count: number }>('select count(*) as count from words');
    return rows[0]?.count;
  };
  const inFolder = () => readdirSync(folder).sort();

  it('makes a copy while the database works, and puts it back', async () => {
    const db = await EmbeddedDatabase.open(database);
    let working = true;
    let written = 0;
    const work = (async () => {
      while (working) {
        await db.query("insert into words (word) values ('durante')");
        written += 1;
        await sleep(5);
      }
    })();
    const copy = await copies.make(db);
    working = false;
    await work;
    expect(written).toBeGreaterThan(1);
    expect(inFolder()).toEqual(['jarvis-2026-12-28-03.12.44.tar.gz']);
    expect(copy).toMatchObject({ at: now, bytes: statSync(copy.path).size });
    expect(await copies.list()).toEqual([copy]);
    await db.query('delete from words');
    await db.close();

    const { aside } = await copies.restore(copy.path);
    const again = await EmbeddedDatabase.open(database);
    expect(await countWords(again)).toBeGreaterThanOrEqual(500);
    await again.close();
    // What was there has only been put aside.
    const before = await EmbeddedDatabase.open(aside ?? '');
    expect(await countWords(before)).toBe(0);
    await before.close();
    expect(readdirSync(join(root, `caso ${count}`))).toHaveLength(3);
  });

  it('is a file that any program for archives can open', async () => {
    const db = await EmbeddedDatabase.open(database);
    const { path } = await copies.make(db);
    await db.close();
    // By its name in the folder: for some versions of tar, `C:` is another computer.
    const names = execFileSync('tar', ['-tzf', 'copia.tar.gz'], {
      cwd: (cpSync(path, join(root, 'copia.tar.gz')), root),
      encoding: 'utf8',
    });
    expect(names).toContain('global/pg_control');
    expect(names).toContain('backup_label');
  });

  it('asks twice, and makes one', async () => {
    const db = await EmbeddedDatabase.open(database);
    const [one, other] = await Promise.all([copies.make(db), copies.make(db)]);
    expect(one).toBe(other);
    expect(inFolder()).toHaveLength(1);
    await db.close();
  });

  it('does not keep a copy that cannot be read again', async () => {
    const db = await EmbeddedDatabase.open(database);
    const good = await copies.make(db);
    const { rows } = await db.query<{ path: string }>(
      "select pg_relation_filepath('words') as path",
    );
    // A disk that fails: the page in memory is still the right one.
    const file = openSync(join(database, rows[0]?.path ?? ''), 'r+');
    writeSync(file, Buffer.alloc(64, 0xff), 0, 64, 4_000);
    closeSync(file);
    now = new Date(now.getTime() + DAY);
    await expect(copies.make(db)).rejects.toThrow('cannot be read');
    expect(await copies.list()).toEqual([good]);
    expect(inFolder()).toHaveLength(1);
    await db.close();
    expect(readdirSync(join(root, `caso ${count}`)).sort()).toEqual(['le mie copie è', 'pglite']);
  });

  it('refuses a file that is cut or is something else, and leaves the database where it is', async () => {
    const db = await EmbeddedDatabase.open(database);
    const { path } = await copies.make(db);
    await db.close();
    const half = join(folder, 'mezza.tar.gz');
    cpSync(path, half);
    truncateSync(half, Math.floor(statSync(half).size / 2));
    const other = join(folder, 'altro.tar.gz');
    writeFileSync(other, gzipSync('Caro diario'.repeat(100)));
    const text = join(folder, 'testo.txt');
    writeFileSync(text, 'Caro diario');
    for (const wrong of [half, other, text, join(folder, 'non-esiste')]) {
      await expect(copies.restore(wrong)).rejects.toThrow();
    }
    const again = await EmbeddedDatabase.open(database);
    expect(await countWords(again)).toBe(500);
    await again.close();
    expect(readdirSync(join(root, `caso ${count}`)).sort()).toEqual(['le mie copie è', 'pglite']);
  });

  it('refuses the database of another program', async () => {
    const other = await EmbeddedDatabase.open(join(root, 'altro programma'));
    const theirs = new Copies({ database: other.dir, folder, clock: () => now });
    await expect(theirs.make(other)).rejects.toThrow('schema_migrations');
    await other.close();
  });

  it('writes nothing outside the folder', async () => {
    for (const name of ['../fuori', 'base/../../fuori', '/tmp/fuori', 'C:\\fuori', '..']) {
      const entries: SnapshotEntry[] = [
        { name, content: { size: 5, data: [Buffer.from('fuori')] } },
      ];
      const parts: Buffer[] = [];
      const source = (async function* () {
        yield* entries;
      })();
      for await (const part of pack(source, now)) parts.push(part);
      const file = join(root, 'cattivo.tar.gz');
      writeFileSync(file, gzipSync(Buffer.concat(parts)));
      await expect(copies.restore(file)).rejects.toThrow('damaged');
    }
    expect(readFileSync(join(database, 'PG_VERSION'), 'utf8')).toContain('19');
  });

  it('keeps those of a week, then one for each week, and always the last three', () => {
    const made = (days: number): DataCopy => ({
      path: String(days),
      at: new Date(now.getTime() - days * DAY),
      bytes: 1,
    });
    // One a day, for four months: every day the old ones go away.
    let kept: DataCopy[] = [];
    for (let day = 0; day < 120; day += 1) {
      const today = new Date(now.getTime() + day * DAY);
      kept = [{ path: String(day), at: today, bytes: 1 }, ...kept];
      const gone = outdated(kept, today);
      kept = kept.filter((copy) => !gone.includes(copy));
    }
    const ages = kept.map(({ path }) => 119 - Number(path));
    expect(ages.slice(0, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(ages.length).toBeLessThanOrEqual(13);
    expect(Math.max(...ages)).toBeGreaterThan(27);
    expect(Math.max(...ages)).toBeLessThanOrEqual(35);
    // A computer that has been off for a long time.
    expect(outdated([made(100), made(101), made(102), made(103)], now)).toEqual([made(103)]);
  });
});
