import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exists } from '../src/folders';
import { SecretFiles } from '../src/secret-files';
import { decodeText, encodeText } from '../src/text-files';
import { failure, Workspace } from './support/workspace';

const BOM = '\uFEFF';
/** Assembled here so that nobody takes it for a real one. */
const KEY = `sk-${'proj'}-${'aB3dE6gH9jK2mN5pQ8sT1vW4'}`;

const read = (computer: Workspace, file: string, from = 1, lines = 400) =>
  computer.files.read({ path: file, from, lines });
const write = (computer: Workspace, file: string, text: string, overwrite = false) =>
  computer.files.write({ path: file, text, overwrite });
const edit = (computer: Workspace, file: string, find: string, replace: string, all = false) =>
  computer.files.edit({ path: file, edits: [{ find, replace, all }] });
/** What was put aside, whatever the day and the time. */
async function kept(computer: Workspace, name: string): Promise<string[]> {
  const all = await readdir(computer.bin.root, { recursive: true }).catch(() => []);
  return Promise.all(
    all
      .filter((file) => path.basename(file) === name)
      .map((file) => readFile(path.join(computer.bin.root, file), 'utf8')),
  );
}

describe('looking at files', () => {
  it('lists folders level by level, without entering those that nobody wrote', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/src/carrello/cart.ts', '12345');
    await computer.write('negozio/package.json', '{}');
    await computer.write('negozio/node_modules/zod/index.js', '');
    const { path: root, entries, more } = await computer.files.list({ path: 'negozio', depth: 3 });
    expect(root).toBe(computer.path('negozio'));
    expect(more).toBe(false);
    expect(entries.map(({ path: file, folder, size }) => [file, folder, size])).toEqual([
      ['node_modules', true, 0],
      ['package.json', false, 2],
      ['src', true, 0],
      [path.join('src', 'carrello'), true, 0],
      [path.join('src', 'carrello', 'cart.ts'), false, 5],
    ]);
    expect((await computer.files.list({ path: 'negozio', depth: 1 })).entries).toHaveLength(3);
  });

  it('stops at a reasonable number of files', async () => {
    const computer = await Workspace.create();
    await mkdir(computer.path('molti'));
    await Promise.all(
      Array.from({ length: 520 }, (_, index) => computer.write(`molti/${index}.txt`, '')),
    );
    const { entries, more } = await computer.files.list({ path: 'molti', depth: 1 });
    expect(entries).toHaveLength(500);
    expect(more).toBe(true);
  });

  it('reads a file in parts', async () => {
    const computer = await Workspace.create();
    await computer.write('a.txt', 'uno\r\ndue\r\ntre\r\n');
    expect(await read(computer, 'a.txt', 2, 1)).toEqual({
      path: computer.path('a.txt'),
      text: 'due',
      from: 2,
      totalLines: 3,
      more: true,
    });
    expect(await read(computer, 'a.txt')).toMatchObject({ text: 'uno\ndue\ntre', more: false });
    expect(await failure(read(computer, 'a.txt', 9))).toMatch(/ha solo 3 righe/);
    await computer.write('vuoto.txt', '');
    expect(await read(computer, 'vuoto.txt')).toMatchObject({ text: '', totalLines: 1 });
  });

  it('cuts lines that would fill everything', async () => {
    const computer = await Workspace.create();
    await computer.write('bundle.js', `${'x'.repeat(10_000)}\nfine\n`);
    const { text } = await read(computer, 'bundle.js');
    expect(text).toMatch(/^x{2000}… \(riga di 10000 caratteri\)\nfine$/);
  });

  it('says what cannot be read as text', async () => {
    const computer = await Workspace.create();
    await computer.write('foto.png', Buffer.from([0x89, 0x50, 0, 0, 1]));
    await computer.write('negozio/a.txt', '');
    expect(await failure(read(computer, 'foto.png'))).toMatch(/non è un file di testo/);
    expect(await failure(read(computer, 'negozio'))).toMatch(/è una cartella/);
  });

  it('never lets keys and passwords out', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/.env', 'PASSWORD=nonDevoUscire');
    await computer.write('negozio/config.ts', `const key = '${KEY}'; // password: string\n`);
    expect(await failure(read(computer, 'negozio/.env'))).toMatch(
      /serve a custodire chiavi o password/,
    );
    const { text } = await read(computer, 'negozio/config.ts');
    expect(text).not.toContain(KEY);
    expect(text).toContain('// password: string');

    const found = await computer.files.search({
      path: 'negozio',
      text: 'password',
      regex: false,
      files: null,
    });
    expect(found.matches.map((match) => match.path)).toEqual(['config.ts']);
    expect(JSON.stringify(found)).not.toContain(KEY);
  });

  it('keeps out also what the owner of the computer adds', async () => {
    const computer = await Workspace.create({ secretFiles: ['clienti*.csv'] });
    await computer.write('Clienti-2026.csv', 'nomi');
    expect(await failure(read(computer, 'Clienti-2026.csv'))).toMatch(/custodire/);
  });
});

describe('searching', () => {
  const search = (computer: Workspace, text: string, more: object = {}) =>
    computer.files.search({ path: '.', text, regex: false, files: null, ...more });

  it('finds a text in every file, and minds capitals only if they are written', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/src/cart.ts', 'const Totale = 1;\r\n  totale();\r\n');
    await computer.write('negozio/note.md', 'Il totale\n');
    const inCode = path.join('negozio', 'src', 'cart.ts');
    expect((await search(computer, 'totale')).matches).toEqual([
      { path: path.join('negozio', 'note.md'), line: 1, text: 'Il totale' },
      { path: inCode, line: 1, text: 'const Totale = 1;' },
      { path: inCode, line: 2, text: 'totale();' },
    ]);
    expect((await search(computer, 'Totale')).matches).toHaveLength(1);
    expect((await search(computer, 'totale', { files: '*.md, *.txt' })).matches).toHaveLength(1);
    expect((await search(computer, 'totale()', { files: 'cart.*' })).matches).toHaveLength(1);
  });

  it('accepts regular expressions, but not those that never end', async () => {
    const computer = await Workspace.create();
    await computer.write('a.txt', `v1.2.3\n${'a'.repeat(40)}!\n`);
    expect((await search(computer, 'v\\d+\\.\\d+', { regex: true })).matches).toHaveLength(1);
    expect(await failure(search(computer, '(', { regex: true }))).toMatch(/non valida/);
    expect(await failure(search(computer, '^(a+)+$', { regex: true }))).toMatch(/troppo pesante/);
  });

  it('skips what is not text and what others have built', async () => {
    const computer = await Workspace.create();
    await computer.write('dati.bin', Buffer.from('segno\0segno'));
    await computer.write('negozio/dist/app.js', 'segno');
    await computer.write('negozio/src/app.ts', 'segno');
    expect((await search(computer, 'segno')).matches.map((match) => match.path)).toEqual([
      path.join('negozio', 'src', 'app.ts'),
    ]);
  });

  it('stops when the answers are too many', async () => {
    const computer = await Workspace.create();
    await computer.write('a.txt', 'segno\n'.repeat(500));
    await computer.write('b.txt', 'segno\n');
    const { matches, more } = await search(computer, 'segno');
    expect(matches).toHaveLength(200);
    expect(more).toBe(true);
  });
});

describe('changing files', () => {
  it('creates a file, with the folders it needs', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/a.txt', '');
    expect(await write(computer, 'negozio/src/nuovo.ts', 'ciao\n')).toEqual({
      path: computer.path('negozio/src/nuovo.ts'),
      created: true,
    });
    expect(await computer.read('negozio/src/nuovo.ts')).toBe('ciao\n');
  });

  it('replaces one only if asked, and keeps the version it had', async () => {
    const computer = await Workspace.create();
    await computer.write('note.txt', `${BOM}prima\r\nriga\r\n`);
    expect(await failure(write(computer, 'note.txt', 'dopo\n'))).toMatch(/esiste già/);
    expect(await computer.read('note.txt')).toContain('prima');
    expect(await write(computer, 'note.txt', 'dopo\nriga\n', true)).toMatchObject({
      created: false,
    });
    // The way it was written stays.
    expect(await computer.read('note.txt')).toBe(`${BOM}dopo\r\nriga\r\n`);
    expect(await kept(computer, 'note.txt')).toEqual([`${BOM}prima\r\nriga\r\n`]);
  });

  it('writes scripts the way Windows reads them', async () => {
    const computer = await Workspace.create();
    await write(computer, 'avvia.ps1', "'è pronto'\n");
    await write(computer, 'avvia.bat', '@echo off\necho ciao\n');
    expect(await computer.read('avvia.ps1')).toBe(`${BOM}'è pronto'\n`);
    expect(await computer.read('avvia.bat')).toBe('@echo off\r\necho ciao\r\n');
  });

  it('changes exactly what it is told', async () => {
    const computer = await Workspace.create();
    await computer.write('cart.ts', 'const a = 1;\r\nconst b = 1;\r\nreturn a;\r\n');
    expect(await edit(computer, 'cart.ts', 'const b = 1;\nreturn a;', 'return b;\nfine')).toEqual({
      path: computer.path('cart.ts'),
      replaced: 1,
    });
    expect(await computer.read('cart.ts')).toBe('const a = 1;\r\nreturn b;\r\nfine\r\n');
    expect(await kept(computer, 'cart.ts')).toHaveLength(1);
  });

  it('does not guess when the text is missing or appears more than once', async () => {
    const computer = await Workspace.create();
    await computer.write('a.txt', 'x x $& x');
    expect(await failure(edit(computer, 'a.txt', 'y', 'z'))).toMatch(/non c'è in .+a\.txt/);
    expect(await failure(edit(computer, 'a.txt', 'x', 'z'))).toMatch(/compare 3 volte/);
    await edit(computer, 'a.txt', 'x', '$&', true);
    // Nothing in the new text has a meaning of its own.
    expect(await computer.read('a.txt')).toBe('$& $& $& $&');
  });

  it('makes several changes, or none', async () => {
    const computer = await Workspace.create();
    await computer.write('a.txt', 'uno due');
    const edits = [
      { find: 'uno', replace: '1', all: false },
      { find: 'tre', replace: '3', all: false },
    ];
    expect(await failure(computer.files.edit({ path: 'a.txt', edits }))).toMatch(/^Modifica 2:/);
    expect(await computer.read('a.txt')).toBe('uno due');
  });

  it('keeps the alphabet of old files', async () => {
    const computer = await Workspace.create();
    const file = await computer.write('vecchio.txt', Buffer.from('perch\xe9 no', 'latin1'));
    expect((await read(computer, 'vecchio.txt')).text).toBe('perché no');
    await edit(computer, 'vecchio.txt', 'no', 'sì');
    expect(await readFile(file)).toEqual(Buffer.from('perch\xe9 s\xec', 'latin1'));
  });

  it('leaves alone keys, and what decides what other programs run', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    await computer.write('negozio/.env', 'A=1');
    expect(await failure(edit(computer, 'negozio/.env', 'A=1', 'A=2'))).toMatch(/custodire/);
    expect(await failure(write(computer, 'negozio/.env', 'A=2', true))).toMatch(/custodire/);
    // The settings of Git and of Claude Code can start programs.
    for (const file of ['negozio/.git/hooks/pre-commit', 'negozio/.claude/settings.local.json']) {
      expect(await failure(write(computer, file, 'x'))).toMatch(/si cambia solo a mano/);
    }
    await expect(write(computer, 'negozio/.claude/commands/a.md', 'x')).resolves.toBeTruthy();
  });
});

describe('deleting', () => {
  it('moves what is deleted to the bin of JARVIS', async () => {
    const computer = await Workspace.create();
    await computer.write('negozio/vecchio/a.txt', 'contenuto');
    await computer.write('negozio/b.txt', 'b');
    const { deleted, bin } = await computer.files.delete({
      paths: ['negozio/vecchio', 'negozio/b.txt', 'negozio/b.txt'],
    });
    expect(deleted).toEqual([computer.path('negozio/vecchio'), computer.path('negozio/b.txt')]);
    expect(bin).toBe(computer.bin.root);
    expect(await exists(computer.path('negozio/vecchio'))).toBe(false);
    expect(await kept(computer, 'a.txt')).toEqual(['contenuto']);
    expect(await kept(computer, 'origine.txt')).toContain(`${computer.path('negozio/b.txt')}\n`);
  });

  it('deletes everything on the list, or nothing', async () => {
    const computer = await Workspace.create();
    await computer.write('a.txt', '');
    const attempts: [string[], RegExp][] = [
      [['a.txt', 'assente.txt'], /Non esiste: assente\.txt/],
      [['a.txt', computer.projects], /è una cartella autorizzata intera/],
      [['a.txt', '../fuori.txt'], /fuori dalle cartelle/],
    ];
    for (const [paths, reason] of attempts) {
      expect(await failure(computer.files.delete({ paths }))).toMatch(reason);
    }
    expect(await exists(computer.path('a.txt'))).toBe(true);
  });

  it('empties the bin after a month', async () => {
    const computer = await Workspace.create();
    await computer.write('a.txt', 'a');
    await computer.files.delete({ paths: ['a.txt'] });
    computer.now = new Date('2027-01-26T10:00:00Z');
    await computer.bin.cleanUp();
    expect(await kept(computer, 'a.txt')).toHaveLength(1);
    computer.now = new Date('2027-01-28T10:00:00Z');
    await computer.bin.cleanUp();
    expect(await kept(computer, 'a.txt')).toHaveLength(0);
  });
});

describe('files with a secret', () => {
  const secrets = new SecretFiles();

  it.each([
    '.env',
    'C:\\Progetti\\negozio\\.ENV.local',
    '/srv/negozio/server.pem',
    'chiave.KEY',
    'id_ed25519',
    'service-account-negozio.json',
    'C:\\Users\\io\\.ssh\\config',
    '.aws/config',
    '.npmrc',
  ])('knows %s', (file) => {
    expect(secrets.includes(file)).toBe(true);
  });

  it.each([
    '.env.example',
    'environment.ts',
    'monkey.ts',
    'keys.ts',
    'id_rsa.pub',
    'ssh/readme.md',
  ])('lets %s through', (file) => {
    expect(secrets.includes(file)).toBe(false);
  });

  it('finds them named in a command', () => {
    expect(secrets.named('Get-Content "C:\\Progetti\\negozio\\.env"')).toBe(
      'C:\\Progetti\\negozio\\.env',
    );
    expect(secrets.named('type .env|clip')).toBe('.env');
    expect(secrets.named('docker compose --env-file=.env up')).toBe('.env');
    expect(secrets.named('cp .env.example altro')).toBeNull();
    expect(secrets.named('pnpm test --environment jsdom')).toBeNull();
  });
});

describe('the letters of a file', () => {
  it.each([
    ['utf-8', Buffer.from('però\n')],
    ['utf-8 with a mark', Buffer.from(`${BOM}però\n`)],
    ['utf-16', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('però\n', 'utf16le')])],
    ['old Windows', Buffer.from('per\xf2\n', 'latin1')],
  ])('writes back a file in %s as it was', (_name, data) => {
    const file = decodeText(data);
    expect(file?.text).toBe('però\n');
    expect(encodeText(file as NonNullable<typeof file>)).toEqual(data);
  });

  it('moves to the new alphabet for what the old one does not have', () => {
    const file = decodeText(Buffer.from('per\xf2', 'latin1'));
    expect(encodeText({ ...(file as NonNullable<typeof file>), text: 'però €' })).toEqual(
      Buffer.from('però €'),
    );
  });
});
