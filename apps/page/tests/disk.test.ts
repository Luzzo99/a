import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BrowserDisk, TakenError, type KeptFile, type Store } from '../src/server/disk';

/** What the browser keeps, without a browser. */
class FakeStore implements Store {
  readonly writes: { files: number; bytes: number; fromNothing: boolean }[] = [];
  /** How many of the next writes do not succeed. */
  failures = 0;
  /** What happens in the middle of the next write. */
  during: (() => Promise<unknown>) | undefined;
  /** Whether another window has claimed the files. */
  taken = false;

  constructor(readonly files = new Map<string, KeptFile>()) {}

  async claim() {
    return structuredClone(this.files);
  }

  async write(changes: Map<string, KeptFile | null>, { fromNothing }: { fromNothing: boolean }) {
    const copy = structuredClone(changes);
    const { during } = this;
    this.during = undefined;
    await during?.();
    if (this.taken) throw new TakenError();
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error('No space left');
    }
    if (fromNothing) this.files.clear();
    for (const [path, file] of copy) {
      if (file) this.files.set(path, file);
      else this.files.delete(path);
    }
    const bytes = [...copy.values()].reduce((sum, file) => sum + (file?.contents?.length ?? 0), 0);
    this.writes.push({ files: copy.size, bytes, fromNothing });
  }
}

const opened: PGlite[] = [];
async function open(store: FakeStore) {
  const troubles: unknown[] = [];
  const disk = new BrowserDisk(
    store,
    await store.claim(),
    // PostgreSQL makes a new database by itself.
    async () => {},
    (error) => troubles.push(error),
  );
  const db = await PGlite.create({ fs: disk, relaxedDurability: true });
  opened.push(db);
  const titles = async () =>
    (await db.query<{ title: string }>('select title from todos order by 1')).rows.map(
      ({ title }) => title,
    );
  const add = (title: string) => db.query('insert into todos values ($1)', [title]);
  return { db, disk, troubles, titles, add };
}

let first: Map<string, KeptFile>;
/** A place where a database has already been kept. */
const used = () => new FakeStore(structuredClone(first));

beforeAll(async () => {
  const store = new FakeStore();
  const { db, disk } = await open(store);
  await db.exec('create table todos (title text)');
  await disk.save();
  first = store.files;
});
afterEach(async () => {
  for (const db of opened.splice(0)) await db.close();
});

describe('the files kept by the browser', () => {
  it('are found again the next time', async () => {
    const store = used();
    const { add, disk, troubles } = await open(store);
    await add('Latte');
    await disk.save();
    const again = await open(store);
    expect(await again.titles()).toEqual(['Latte']);
    expect(troubles).toEqual([]);
  });

  it('are written only when they change', async () => {
    const store = used();
    const { add, disk } = await open(store);
    await disk.save();
    store.writes.length = 0;
    await add('Latte');
    await disk.save();
    expect(store.writes).toHaveLength(1);
    expect(store.writes[0]?.fromNothing).toBe(false);
    expect(store.writes[0]?.files).toBeLessThan(12);
    // Nothing has been done since then, but the last change could be of the same instant.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await disk.save();
    const before = store.writes.length;
    await disk.save();
    expect(store.writes).toHaveLength(before);
  });

  it('follow by themselves what nobody waits for', async () => {
    const store = used();
    const { add } = await open(store);
    await add('Latte');
    await expect.poll(async () => (await open(store)).titles()).toEqual(['Latte']);
  });

  it('have also what is done while they are being written', async () => {
    const store = used();
    const { add, disk } = await open(store);
    await disk.save();
    await add('Latte');
    let saved: Promise<void> | undefined;
    store.during = async () => {
      await add('Pane');
      saved = disk.save();
    };
    await disk.save();
    await saved;
    expect(await (await open(store)).titles()).toEqual(['Latte', 'Pane']);
  });

  it('are written again from the first when something goes wrong', async () => {
    const store = used();
    const { add, disk, troubles, titles } = await open(store);
    await disk.save();
    store.writes.length = 0;
    // The browser has lost everything, as when a person deletes the data of the sites.
    store.files.clear();
    store.failures = 1;
    await add('Latte');
    await disk.save();
    expect(store.writes).toMatchObject([{ fromNothing: true }]);
    expect(store.writes[0]?.files).toBeGreaterThan(500);
    expect(troubles).toEqual([]);

    store.failures = 3;
    await add('Pane');
    await disk.save();
    expect(troubles).toEqual([new Error('No space left')]);
    // What was kept is whole, and the person can go on.
    expect(await (await open(store)).titles()).toEqual(['Latte']);
    expect(await titles()).toEqual(['Latte', 'Pane']);
    await add('Uova');
    await disk.save();
    expect(await (await open(store)).titles()).toEqual(['Latte', 'Pane', 'Uova']);
  });

  it('are left alone once they belong to another window', async () => {
    const store = used();
    const { add, disk, troubles } = await open(store);
    await add('Latte');
    await disk.save();
    const writes = store.writes.length;
    store.taken = true;
    await add('Pane');
    await disk.save();
    // Told at once, and not as a disk that is full.
    expect(troubles).toEqual([new TakenError()]);
    expect(store.writes).toHaveLength(writes);
    store.taken = false;
    expect(await (await open(store)).titles()).toEqual(['Latte']);
  });
});
