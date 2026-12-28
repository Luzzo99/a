import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { GitAction } from '@jarvis/types';
import { describe, expect, it } from 'vitest';
import { exists } from '../src/folders';
import { findProjects } from '../src/projects';
import { failure, Workspace } from './support/workspace';

const act = async (computer: Workspace, git: GitAction, folder = 'negozio') =>
  (await computer.repositories.run(folder, git)).text;
const KEY = `ghp_${'aB3dE6gH9jK2mN5pQ8sT1vW4xY7zA0bC3dE6'}`;

describe('Git', () => {
  it('tells how a project is', async () => {
    const computer = await Workspace.create();
    await computer.repository('negozio', { 'cart.ts': 'uno\n', 'però.txt': 'a\n' });
    await computer.write('negozio/cart.ts', 'due\n');
    await computer.write('negozio/nuovo.ts', '');
    expect(await act(computer, { action: 'status' })).toBe('## main\n M cart.ts\n?? nuovo.ts');
    const diff = await act(computer, { action: 'diff', staged: false, file: null });
    expect(diff).toContain('1 file changed');
    expect(diff).toContain('-uno\n+due');
    expect(await act(computer, { action: 'diff', staged: true, file: null })).toBe('');
    expect(await act(computer, { action: 'diff', staged: false, file: 'però.txt' })).toBe('');
    expect(await act(computer, { action: 'log', count: 5 })).toMatch(
      /^[0-9a-f]{7,} \d{4}-\d\d-\d\d Prova: Primo$/,
    );
    expect(await act(computer, { action: 'show', commit: 'HEAD' })).toContain('+uno');
    expect(await act(computer, { action: 'branches' })).toMatch(/^\* main [0-9a-f]+ Primo$/);
  });

  it('saves the work with the message as it is written', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    await computer.write('negozio/cart.ts', 'due\n');
    const message = 'Correggi il "totale"\n\nEra $(sbagliato) & `basta`';
    expect(await act(computer, { action: 'commit', message })).toMatch(
      /^[0-9a-f]+ Correggi il "totale"\n+ cart\.ts \| 2 \+-/,
    );
    expect(await computer.git('negozio', 'log', '-1', '--format=%B')).toBe(`${message}\n\n`);
    expect(await failure(act(computer, { action: 'commit', message: 'Ancora' }))).toMatch(
      /Non c’è nulla di nuovo/,
    );
  });

  it('never saves keys', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    await computer.write('negozio/.env', 'A=1');
    expect(await failure(act(computer, { action: 'commit', message: 'x' }))).toMatch(
      /Non salvo in Git file che custodiscono chiavi o password: \.env/,
    );
    // Nothing is left half done.
    expect(await act(computer, { action: 'status' })).toBe('## main\n?? .env');
    await computer.write('negozio/.gitignore', '.env\n');
    await computer.write('negozio/config.ts', `const token = '${KEY}';\n`);
    expect(await failure(act(computer, { action: 'commit', message: 'x' }))).toMatch(
      /c’è una chiave o un token/,
    );
    await computer.write('negozio/config.ts', 'const token = process.env.TOKEN;\n');
    expect(await act(computer, { action: 'commit', message: 'x' })).toContain('config.ts');
  });

  it('changes branch, and creates one', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    expect(await act(computer, { action: 'switch', branch: 'carrello', create: true })).toBe(
      '## carrello',
    );
    expect(await act(computer, { action: 'switch', branch: 'main', create: false })).toBe(
      '## main',
    );
    expect(
      await failure(act(computer, { action: 'switch', branch: 'assente', create: false })),
    ).toMatch(/^Git non è riuscito: .*assente/);
  });

  it('does not read a name as an option', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    for (const name of ['--discard-changes', '-C', 'a b', 'x;rm', '$(id)']) {
      expect(await failure(act(computer, { action: 'show', commit: name }))).toMatch(
        /Nome non valido/,
      );
      expect(
        await failure(act(computer, { action: 'switch', branch: name, create: true })),
      ).toMatch(/Nome non valido/);
    }
  });

  it('downloads only what does not need a merge, and publishes only if allowed', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    const remote = path.join(computer.root, 'remoto.git');
    await mkdir(remote);
    await computer.git('../remoto.git', 'init', '--quiet', '--bare', '--initial-branch=main');
    await computer.git('negozio', 'remote', 'add', 'origin', remote);

    expect(await failure(act(computer, { action: 'push' }))).toMatch(/pubblicare con Git è spento/);
    computer.allow({ operations: { push: true } });
    expect(await act(computer, { action: 'push' })).toBe('Pubblicato il ramo main su origin');

    await computer.git('.', 'clone', '--quiet', remote, 'altro');
    await computer.write('altro/cart.ts', 'da un altro computer\n');
    await act(computer, { action: 'commit', message: 'Altrove' }, 'altro');
    await act(computer, { action: 'push' }, 'altro');
    expect(await act(computer, { action: 'pull' })).toContain('Fast-forward');
    expect(await computer.read('negozio/cart.ts')).toBe('da un altro computer\n');

    // Both have gone on: somebody has to look at it, and nothing is forced.
    await computer.write('altro/cart.ts', 'uno\n');
    await act(computer, { action: 'commit', message: 'Uno' }, 'altro');
    await act(computer, { action: 'push' }, 'altro');
    await computer.write('negozio/cart.ts', 'due\n');
    await act(computer, { action: 'commit', message: 'Due' });
    expect(await failure(act(computer, { action: 'pull' }))).toMatch(/^Git non è riuscito/);
    expect(await failure(act(computer, { action: 'push' }))).toMatch(/^Git non è riuscito/);
    expect(await computer.read('negozio/cart.ts')).toBe('due\n');
  });

  it('runs none of the programs written in the settings of a project', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    const trace = path.join(computer.root, 'eseguito').replaceAll('\\', '/');
    const program = `touch '${trace}'`;
    for (const [name, value] of Object.entries({
      'core.fsmonitor': program,
      'diff.external': program,
      'diff.prova.textconv': program,
    })) {
      await computer.git('negozio', 'config', name, value);
    }
    await writeFile(computer.path('negozio/.gitattributes'), '*.ts diff=prova\n');
    await computer.write('negozio/cart.ts', 'due\n');
    await act(computer, { action: 'status' });
    await act(computer, { action: 'diff', staged: false, file: null });
    await act(computer, { action: 'show', commit: 'HEAD' });
    expect(await exists(trace)).toBe(false);
  });

  it('stays out of what is not a repository, or begins outside', async () => {
    const computer = await Workspace.create();
    await computer.write('semplice/a.txt', '');
    expect(await failure(act(computer, { action: 'status' }, 'semplice'))).toMatch(
      /non è sotto Git/,
    );
    await computer.git('..', 'init', '--quiet', '.');
    expect(await failure(act(computer, { action: 'status' }, 'semplice'))).toMatch(
      /non è sotto Git|fuori dalle cartelle/,
    );
  });

  it('writes nothing in a folder that can only be read', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    computer.allow({ folders: [{ path: computer.projects, access: 'read' }] });
    await expect(act(computer, { action: 'status' })).resolves.toBe('## main');
    expect(await failure(act(computer, { action: 'commit', message: 'x' }))).toMatch(
      /si può solo leggere/,
    );
  });
});

describe('new projects', () => {
  const create = (computer: Workspace, name: string, more: object = {}) =>
    computer.repositories.create({ name, folder: null, repository: null, ...more });

  it('begins one under Git, where JARVIS can write', async () => {
    const computer = await Workspace.create();
    expect(await create(computer, 'lista-spesa')).toEqual({ path: computer.path('lista-spesa') });
    expect(await act(computer, { action: 'status' }, 'lista-spesa')).toBe(
      '## No commits yet on main',
    );
    expect(await failure(create(computer, 'lista-spesa'))).toMatch(/esiste già/);
    await computer.write('clienti/a.txt', '');
    expect(await create(computer, 'sito', { folder: 'clienti' })).toEqual({
      path: computer.path('clienti/sito'),
    });
  });

  it('refuses names that are paths, and addresses that are not https', async () => {
    const computer = await Workspace.create();
    for (const name of ['../fuori', 'a/b', 'a\\b', '..', '.']) {
      expect(await failure(create(computer, name))).toMatch(/non valido/);
    }
    for (const repository of [
      'git@github.com:a/b.git',
      'ext::sh -c id',
      'file:///etc',
      'http://example.com/a.git',
      'https://nome:chiave@example.com/a.git',
      '--upload-pack=id',
    ]) {
      expect(await failure(create(computer, 'x', { repository }))).toMatch(/indirizzo https/);
    }
    expect(await exists(computer.path('x'))).toBe(false);
  });
});

describe('the projects of a computer', () => {
  it('finds them, also when they are grouped, and says what they are made of', async () => {
    const computer = await Workspace.create();
    await computer.repository('negozio', { 'package.json': '{}', 'tsconfig.json': '{}' });
    await computer.git('negozio', 'switch', '--quiet', '--create', 'carrello');
    await computer.write('clienti/rossi/Sito.sln', '');
    await computer.write('clienti/rossi/node_modules/a/package.json', '');
    await computer.write('appunti/a.txt', '');
    await computer.write('node_modules/b/package.json', '');
    const { projects } = await findProjects(computer.folders);
    expect(
      projects
        .map(({ name, path: place, branch, kinds }) => ({ name, place, branch, kinds }))
        .sort((one, other) => one.name.localeCompare(other.name)),
    ).toEqual([
      {
        name: 'negozio',
        place: computer.path('negozio'),
        branch: 'carrello',
        kinds: ['Node.js', 'TypeScript'],
      },
      { name: 'rossi', place: computer.path('clienti/rossi'), branch: null, kinds: ['.NET'] },
    ]);
  });

  it('knows a folder that is itself a project', async () => {
    const computer = await Workspace.create();
    const place = await computer.repository();
    computer.allow({ folders: [{ path: place, access: 'write' }] });
    const { projects } = await findProjects(computer.folders);
    expect(projects.map((project) => project.path)).toEqual([place]);
  });
});
