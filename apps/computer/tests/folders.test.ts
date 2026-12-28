import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPath, isInside } from '../src/folders';
import { leadingTo } from '../src/windows';
import { failure, Workspace } from './support/workspace';

describe('where JARVIS can work', () => {
  it('finds a file by the name of its project', async () => {
    const computer = await Workspace.create();
    const file = await computer.write('negozio/src/cart.ts', '');
    for (const input of [
      'negozio/src/cart.ts',
      'Progetti/negozio/src/cart.ts',
      file,
      ` ${file} `,
    ]) {
      expect((await computer.folders.resolve(input, 'read')).path).toBe(file);
    }
  });

  it('asks which one when two places have the same name', async () => {
    const computer = await Workspace.create();
    const other = path.join(computer.root, 'Lavoro');
    await mkdir(path.join(other, 'negozio'), { recursive: true });
    await computer.write('negozio/a.txt', '');
    computer.allow({
      folders: [
        { path: computer.projects, access: 'write' },
        { path: other, access: 'write' },
      ],
    });
    expect(await failure(computer.folders.resolve('negozio', 'read'))).toMatch(
      /^Indica quale intendi tra .+Progetti.negozio e .+Lavoro.negozio$/,
    );
  });

  it('puts something new inside the project it names, or in the first folder where it can write', async () => {
    const computer = await Workspace.create();
    const other = path.join(computer.root, 'Lavoro');
    await mkdir(path.join(other, 'sito'), { recursive: true });
    computer.allow({
      folders: [
        { path: computer.projects, access: 'read' },
        { path: other, access: 'write' },
      ],
    });
    const where = async (input: string) => (await computer.folders.resolve(input, 'write')).path;
    expect(await where('sito/nuovo/a.txt')).toBe(path.join(other, 'sito', 'nuovo', 'a.txt'));
    expect(await where('Lavoro/b.txt')).toBe(path.join(other, 'b.txt'));
    expect(await where('c.txt')).toBe(path.join(other, 'c.txt'));
  });

  it('never leaves the authorised folders', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/a.txt', '');
    const outside = path.join(computer.root, 'segreto.txt');
    for (const input of [
      outside,
      '../segreto.txt',
      'negozio/../../segreto.txt',
      computer.root,
      path.parse(computer.root).root,
      `${computer.projects}2`,
    ]) {
      expect(await failure(computer.folders.resolve(input, 'read'))).toMatch(
        /è fuori dalle cartelle autorizzate/,
      );
    }
  });

  it('follows links before deciding, also those that lead nowhere', async () => {
    const computer = await Workspace.create();
    const outside = path.join(computer.root, 'fuori');
    await mkdir(outside);
    await computer.write('negozio/a.txt', '');
    await symlink(outside, computer.path('negozio/esterno'), 'junction');
    await symlink(computer.path('negozio'), computer.path('interno'), 'junction');
    await symlink(path.join(outside, 'assente'), computer.path('negozio/vuoto'), 'junction');

    expect(await failure(computer.folders.resolve('negozio/esterno/x.txt', 'write'))).toMatch(
      /fuori dalle cartelle/,
    );
    expect(await failure(computer.folders.resolve('negozio/vuoto', 'write'))).toMatch(
      /collegamento che non porta a nulla/,
    );
    expect((await computer.folders.resolve('interno/a.txt', 'write')).path).toBe(
      computer.path('negozio/a.txt'),
    );
  });

  it('writes only where the owner of the computer allows it', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/a.txt', '');
    await computer.write('archivio/b.txt', '');
    computer.allow({
      folders: [
        { path: computer.projects, access: 'write' },
        { path: computer.path('archivio'), access: 'read' },
      ],
    });
    await expect(computer.folders.resolve('negozio/a.txt', 'write')).resolves.toBeTruthy();
    await expect(
      computer.folders.resolve(computer.path('archivio/b.txt'), 'read'),
    ).resolves.toBeTruthy();
    expect(
      await failure(computer.folders.resolve(computer.path('archivio/b.txt'), 'write')),
    ).toMatch(/archivio si può solo leggere/);

    computer.allow({ operations: { write: false } });
    expect(await failure(computer.folders.resolve('negozio/a.txt', 'write'))).toMatch(
      /la modifica dei file è spenta/,
    );
    computer.allow({ folders: [] });
    expect(await failure(computer.folders.resolve('negozio/a.txt', 'read'))).toMatch(
      /non è ancora autorizzata nessuna cartella/,
    );
  });
});

it('knows which folders lead to one, on Windows', () => {
  const env = { SystemDrive: 'C:' };
  expect(leadingTo('C:\\Progetti', env)).toEqual([]);
  expect(leadingTo('D:\\Lavoro\\Siti\\negozio', env)).toEqual(['D:\\Lavoro\\Siti', 'D:\\Lavoro']);
  expect(leadingTo('C:\\Users\\Anna\\Documenti\\Progetti', env)).toEqual([
    'C:\\Users\\Anna\\Documenti',
    'C:\\Users\\Anna',
  ]);
});

describe('names that Windows reads in its own way', () => {
  it.each([
    'C:\\Progetti\\nul',
    'C:\\Progetti\\CON.txt',
    'C:\\Progetti\\com1.log',
    'C:\\Progetti\\a.txt:nascosto',
    'C:\\Progetti\\a.txt::$DATA',
    'C:progetti\\a.txt',
    '\\\\?\\C:\\Windows',
    '\\\\.\\C:',
    'C:\\Progetti\\segreto.txt.',
    'C:\\Progetti\\segreto.txt ',
    'C:\\Progetti \\a.txt',
    'C:\\Progetti\\a\u0000.txt',
  ])('refuses %j', (input) => {
    expect(() => checkPath(input, true)).toThrow(/Percorso non valido/);
  });

  it.each([
    'C:\\Progetti\\negozio\\src\\cart.ts',
    'D:/Progetti/negozio',
    '..\\altro\\a.txt',
    'C:\\Progetti\\.gitignore',
    'C:\\Progetti\\console.log',
    '\\\\server\\cartella\\a.txt',
    'C:\\',
  ])('accepts %j', (input) => {
    expect(() => checkPath(input, true)).not.toThrow();
  });

  it('tells a folder from one that only begins in the same way', () => {
    expect(isInside('C:\\Progetti', 'c:\\progetti\\Negozio', true)).toBe(true);
    expect(isInside('C:\\Progetti', 'C:\\Progetti2\\a.txt', true)).toBe(false);
    expect(isInside('C:\\Progetti', 'D:\\Progetti', true)).toBe(false);
    expect(isInside('C:\\Progetti', 'C:\\', true)).toBe(false);
    expect(isInside('/srv/progetti', '/srv/progetti/..altro', false)).toBe(true);
    expect(isInside('/srv/progetti', '/srv/progetti2', false)).toBe(false);
  });
});
