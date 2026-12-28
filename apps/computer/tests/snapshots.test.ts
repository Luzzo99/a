import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exists } from '../src/folders';
import { failure, Workspace } from './support/workspace';

const TASK = '8f8bd3a5-7b67-4c4a-9f0c-0d8c9a4f0b11';

/** What a task does to a folder, between two photographs. */
async function during(computer: Workspace, folder: string, change: () => Promise<unknown>) {
  const place = computer.path(folder);
  const before = await computer.snapshots.take(place);
  await change();
  const after = await computer.snapshots.take(place);
  const changes = await computer.snapshots.changes(place, before, after);
  await computer.snapshots.remember(TASK, place, before, after);
  return changes;
}

describe('undoing a task', () => {
  it('says what has changed, and puts everything back', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/cart.ts', 'uno\r\ndue\r\n');
    await computer.write('negozio/vecchio.ts', 'vecchio\n');
    await computer.write('negozio/foto.png', Buffer.from([0, 1, 2]));
    await computer.write('negozio/fermo.ts', 'fermo\n');
    const changes = await during(computer, 'negozio', async () => {
      await computer.write('negozio/cart.ts', 'uno\r\ntre\r\nquattro\r\n');
      await computer.write('negozio/foto.png', Buffer.from([0, 9]));
      await computer.write('negozio/src/però nuovo.ts', 'a\nb\n');
      await rm(computer.path('negozio/vecchio.ts'));
    });
    expect(changes).toEqual([
      { path: 'cart.ts', change: 'modified', added: 2, removed: 1 },
      { path: 'foto.png', change: 'modified', added: 0, removed: 0 },
      { path: 'src/però nuovo.ts', change: 'added', added: 2, removed: 0 },
      { path: 'vecchio.ts', change: 'deleted', added: 0, removed: 1 },
    ]);

    expect(await computer.snapshots.folderOf(TASK)).toBe(computer.path('negozio'));
    expect((await computer.snapshots.undo(TASK)).sort()).toEqual(
      changes.map((change) => change.path),
    );
    expect(await computer.read('negozio/cart.ts')).toBe('uno\r\ndue\r\n');
    expect(await computer.read('negozio/vecchio.ts')).toBe('vecchio\n');
    expect(await readFile(computer.path('negozio/foto.png'))).toEqual(Buffer.from([0, 1, 2]));
    // Neither the file nor the folder made for it.
    expect(await exists(computer.path('negozio/src'))).toBe(false);
    expect(await failure(computer.snapshots.undo(TASK))).toMatch(/non ci sono più/);
  });

  it('does not throw away what was done afterwards', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/a.ts', 'a\n');
    await computer.write('negozio/b.ts', 'b\n');
    await during(computer, 'negozio', () => computer.write('negozio/a.ts', 'da JARVIS\n'));
    // Another file does not matter.
    await computer.write('negozio/b.ts', 'della persona\n');
    await computer.write('negozio/a.ts', 'da JARVIS\ne della persona\n');
    expect(await failure(computer.snapshots.undo(TASK))).toMatch(/sono cambiati ancora.*: a\.ts$/);
    await computer.write('negozio/a.ts', 'da JARVIS\n');
    await computer.snapshots.undo(TASK);
    expect(await computer.read('negozio/a.ts')).toBe('a\n');
    expect(await computer.read('negozio/b.ts')).toBe('della persona\n');
  });

  it('leaves the repository of the project exactly as it was', async () => {
    const computer = await Workspace.create();
    await computer.repository('negozio', { 'cart.ts': 'uno\n', '.gitignore': '.env\ndist/\n' });
    await computer.write('negozio/.env', 'A=1');
    const files = async () =>
      (await readdir(computer.path('negozio/.git'), { recursive: true })).sort();
    const before = await files();
    const changes = await during(computer, 'negozio', async () => {
      await computer.write('negozio/cart.ts', 'due\n');
      await computer.write('negozio/dist/app.js', 'costruito');
      await computer.write('negozio/.env', 'A=2');
    });
    expect(changes.map((change) => change.path)).toEqual(['cart.ts']);
    await computer.snapshots.undo(TASK);
    expect(await files()).toEqual(before);
    expect(await computer.git('negozio', 'status', '--short')).toBe('');
    // A file with keys is not copied anywhere, so it is not put back either.
    expect(await computer.read('negozio/.env')).toBe('A=2');
  });

  it('finds nothing where nothing has changed', async () => {
    const computer = await Workspace.create();
    await mkdir(computer.path('vuota'));
    const empty = await computer.snapshots.take(computer.path('vuota'));
    expect(await computer.snapshots.take(computer.path('vuota'))).toBe(empty);
    expect(await computer.snapshots.changes(computer.path('vuota'), empty, empty)).toEqual([]);
  });

  it('forgets after two weeks', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/a.ts', 'a\n');
    await during(computer, 'negozio', () => computer.write('negozio/a.ts', 'b\n'));
    computer.now = new Date('2027-01-10T10:00:00Z');
    await computer.snapshots.cleanUp();
    await expect(computer.snapshots.folderOf(TASK)).resolves.toBeTruthy();
    computer.now = new Date('2027-01-12T10:00:00Z');
    await computer.snapshots.cleanUp();
    expect(await failure(computer.snapshots.undo(TASK))).toMatch(/due settimane/);
    const stores = await readdir(path.join(computer.state, 'copie'));
    expect(stores).toHaveLength(1);
    // What is new still works.
    await during(computer, 'negozio', () => computer.write('negozio/a.ts', 'c\n'));
    await computer.snapshots.undo(TASK);
    expect(await computer.read('negozio/a.ts')).toBe('b\n');
  });
});
