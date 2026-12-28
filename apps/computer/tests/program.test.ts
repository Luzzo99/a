import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { API, type ComputerTask } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { Harness, type TestUser } from '../../backend/tests/support/harness';
import { exists, tooWide } from '../src/folders';
import { serverAddress } from '../src/link';
import { placesOf } from '../src/places';
import { command, PROGRAM, until, WINDOWS, Workspace } from './support/workspace';

/** The program as a person starts it, in a home of its own. */
class Program {
  private constructor(
    readonly computer: Workspace,
    private readonly env: NodeJS.ProcessEnv,
  ) {}

  static async create(): Promise<Program> {
    const computer = await Workspace.create();
    await computer.repository('negozio', { 'cart.ts': 'uno\n' });
    return new Program(computer, { ...process.env, JARVIS_COMPUTER_HOME: computer.home });
  }

  /** The server is in this same process: it has to be able to answer. */
  type(...args: string[]): Promise<{ status: number; said: string }> {
    return new Promise((resolve) => {
      const options = { env: this.env, cwd: this.computer.root, timeout: 10_000 };
      execFile(process.execPath, [PROGRAM, ...args], options, (error, stdout, stderr) =>
        resolve({ status: Number(error?.code ?? 0), said: (stdout + stderr).trim() }),
      );
    });
  }

  /** What the person has told to Git about the folders of others. */
  async trusted(): Promise<string[]> {
    const text = await readFile(this.env.GIT_CONFIG_GLOBAL ?? '', 'utf8');
    return [...text.matchAll(/^\tdirectory = (.*)$/gm)].map(([, folder]) => folder ?? '');
  }

  /** Stays on, as Windows keeps it. */
  run(): { stop: () => Promise<void>; said: () => string } {
    const child = spawn(process.execPath, [PROGRAM, 'run'], {
      env: this.env,
      cwd: this.computer.root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let said = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => (said += text));
    child.stderr.setEncoding('utf8').on('data', (text: string) => (said += text));
    const ended = new Promise<void>((resolve) => child.once('close', () => resolve()));
    const stop = () => {
      child.kill();
      return ended;
    };
    onTestFinished(stop);
    return { stop, said: () => said };
  }
}

describe('typed on the computer', () => {
  it('chooses the folders and what may be done', async () => {
    const program = await Program.create();
    const other = path.join(program.computer.root, 'Altro');
    expect(await program.type('folders', 'add', other)).toMatchObject({
      status: 1,
      said: expect.stringContaining('Aggiungi --create'),
    });
    expect((await program.type('folders', 'add', other, '--create', '--read')).said).toContain(
      `Cartella: ${other} (sola lettura)`,
    );
    expect((await program.type('folders', 'add', other)).said).toContain(
      `Cartella: ${other} (lettura e scrittura)`,
    );
    expect((await program.type('folders')).said.match(/^Cartella: /gm)).toHaveLength(2);
    expect((await program.type('folders', 'remove', `${other}${path.sep}`)).said).not.toContain(
      other,
    );
    expect(await exists(other)).toBe(true);
    expect((await program.type('folders', 'remove', other)).status).toBe(1);

    expect((await program.type('allow', 'push')).said).toBe('push: acceso');
    expect(program.computer.rules.read().operations.push).toBe(true);
    expect((await program.type('deny', 'commands')).said).toBe('commands: spento');
    expect(await program.type('allow', 'tutto')).toMatchObject({
      status: 1,
      said: 'Le operazioni sono: write, commands, claude, push',
    });
  });

  it('says how things are, also when it is not on', async () => {
    const program = await Program.create();
    const { status, said } = await program.type('status');
    expect(status).toBe(0);
    expect(said).toContain('Collegato a: nessun server');
    expect(said).toContain('Non è in funzione');
    expect(said).toContain('Operazioni accese: write, commands, claude');
    expect(said).toContain('Claude Code 2.1.358');
    expect(JSON.parse((await program.type('status', '--json')).said)).toMatchObject({
      server: null,
      running: false,
      connected: false,
    });
    expect((await program.type('stop')).said).toBe('JARVIS Computer non è in funzione');
    expect((await program.type('link')).status).toBe(1);
    expect((await program.type('unlink')).said).toBe('Questo computer non è collegato');
    expect((await program.type('--help')).said).toContain('folders add <cartella>');
  });

  // On Windows the name of an account that does not exist would be refused.
  it.skipIf(WINDOWS)('lets the person use Git in the projects that JARVIS creates', async () => {
    const program = await Program.create();
    const { computer } = program;
    const other = path.join(computer.root, 'Altro');
    await program.type('folders', 'add', other, '--create');
    // Without an account of its own what it creates belongs to the person.
    expect(await program.trusted()).toEqual([]);

    computer.allow({ account: 'jarvis' });
    await program.type('folders', 'add', other);
    await program.type('folders', 'add', other);
    expect(await program.trusted()).toEqual([`${other}/*`]);
    await program.type('folders', 'add', other, '--read');
    expect(await program.trusted()).toEqual([]);
    await program.type('folders', 'add', other);
    await program.type('folders', 'remove', other);
    expect(await program.trusted()).toEqual([]);
    await program.type('folders', 'add', other);
    await program.type('retire');
    expect(await program.trusted()).toEqual([]);
  });

  it('is told by its installer what to use, and gives everything back when it goes away', async () => {
    const program = await Program.create();
    const { computer } = program;
    const own = path.join(computer.home, 'claude');
    const before = computer.rules.read();
    // On Windows the name of an account that does not exist would be refused.
    const account = WINDOWS ? [] : ['--account', 'jarvis'];
    const { status, said } = await program.type(
      ...['configure', ...account, '--claude', '/jarvis/claude.exe', '--claude-folder', own],
      ...['--path', '/jarvis/git/cmd', '--path', '/jarvis/node'],
    );
    expect([status, said]).toEqual([0, 'Fatto.']);
    expect(computer.rules.read()).toEqual({
      ...before,
      account: WINDOWS ? null : 'jarvis',
      claude: ['/jarvis/claude.exe'],
      claudeFolder: own,
      path: ['/jarvis/git/cmd', '/jarvis/node'],
    });
    // At the next update only what changes is said.
    await program.type('configure', '--claude', '/jarvis/2/claude.exe');
    expect(computer.rules.read()).toMatchObject({
      claude: ['/jarvis/2/claude.exe'],
      claudeFolder: own,
      folders: before.folders,
    });
    await program.type('configure', '--claude', '/jarvis/claude.mjs');
    expect(computer.rules.read().claude).toEqual([process.execPath, '/jarvis/claude.mjs']);

    const lost = path.join(computer.root, 'Perso');
    computer.allow({ folders: [{ path: lost, access: 'read' }, ...before.folders] });
    expect(await program.type('retire')).toEqual({
      status: 1,
      said: `${lost}: adesso non c’è\nFatto.`,
    });
    // Who installs it again finds the choices of before.
    expect(computer.rules.read().folders).toHaveLength(2);
  });

  it('refuses folders that hold too much', async () => {
    const program = await Program.create();
    const places = placesOf({ JARVIS_COMPUTER_HOME: program.computer.home });
    const wide = WINDOWS
      ? ['C:\\', 'C:\\Windows', 'C:\\Windows\\Temp', 'C:\\Program Files', 'C:\\Users', os.homedir()]
      : ['/', '/etc', '/etc/ssh', '/usr/local', path.dirname(os.homedir()), os.homedir()];
    for (const folder of [...wide, program.computer.home, program.computer.root]) {
      expect([folder, tooWide(folder, places)]).toEqual([folder, true]);
    }
    expect(tooWide(program.computer.projects, places)).toBe(false);
    expect(tooWide(path.join(os.homedir(), 'Documenti', 'Progetti'), places)).toBe(false);
    expect((await program.type('folders', 'add', os.homedir())).said).toContain('troppe cose tue');
  });

  it('sends what it knows only where nobody can read it', () => {
    expect(serverAddress('jarvis.example.ts.net/')).toBe('https://jarvis.example.ts.net');
    expect(serverAddress('http://localhost:3000')).toBe('http://localhost:3000');
    expect(() => serverAddress('http://192.168.1.10:3000')).toThrow(/https/);
    expect(() => serverAddress('ftp://example.com')).toThrow(/non valido/);
    expect(() => serverAddress('https://a:b@example.com')).toThrow(/nome e password/);
  });
});

describe('with a JARVIS server', () => {
  let server: Harness;
  let user: TestUser;
  beforeAll(async () => {
    server = await Harness.start();
    user = await server.signUp();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
  });
  afterAll(() => server.close());

  const only = async () => (await user.api.call(API.listComputers)).items[0];
  const online = (wanted = true) =>
    until(async () => {
      const computer = await only();
      return computer?.online === wanted ? computer : null;
    });
  async function linked() {
    const program = await Program.create();
    const { code } = await user.api.call(API.createComputerCode);
    const answer = await program.type(
      'link',
      '--server',
      server.url,
      '--code',
      code,
      '--name',
      'MSI',
    );
    expect(answer).toEqual({ status: 0, said: 'Collegato al JARVIS di Mario.' });
    const service = program.run();
    const computer = await online();
    onTestFinished(async () => {
      for (const { id } of (await user.api.call(API.listComputers)).items) {
        await user.api.call(API.removeComputer, { params: { id } });
      }
    });
    return { program, service, computer };
  }
  const task = async (): Promise<ComputerTask | undefined> =>
    (await user.api.call(API.listComputerTasks, { query: {} })).items[0];
  /** The latest one, when it is running and is not one already seen. */
  const running = (seen?: string) =>
    until(async () => {
      const latest = await task();
      return latest?.status === 'running' && latest.id !== seen ? latest : null;
    });
  const ended = () =>
    until(async () => {
      const latest = await task();
      return latest && ['completed', 'failed', 'stopped'].includes(latest.status) ? latest : null;
    });

  it('shows the computer and reads it, without going out of its folders', async () => {
    const { program, computer } = await linked();
    expect(computer).toMatchObject({
      name: 'MSI',
      profile: {
        platform: WINDOWS ? 'windows' : 'linux',
        isolated: false,
        folders: [{ path: program.computer.projects, access: 'write' }],
        operations: { write: true, commands: true, claude: true, push: false },
        programs: { claude: '2.1.358', claudeReady: true },
      },
    });
    expect((await program.type('status')).said).toContain('In funzione: in contatto con il server');
    expect(JSON.parse((await program.type('status', '--json')).said)).toMatchObject({
      server: server.url,
      owner: 'Mario',
      running: true,
      connected: true,
      tasks: 0,
      isolated: false,
      folders: [{ path: program.computer.projects, access: 'write' }],
      programs: { claude: '2.1.358', claudeReady: true },
    });

    const read = await server.use(user, 'computer_read_file', { path: 'negozio/cart.ts' });
    expect(read.output).toContain('uno');
    const projects = await server.use(user, 'computer_status', {});
    expect(projects.output).toContain('negozio');
    const outside = await server.use(user, 'computer_read_file', {
      path: path.join(program.computer.home, 'policy.json'),
    });
    expect(outside.output).toContain('fuori dalle cartelle autorizzate');
    const git = await server.use(user, 'computer_git', { project: 'negozio', action: 'log' });
    expect(git.output).toContain('Primo');
  });

  it('runs a command, and has Claude Code change a project; then all goes back', async () => {
    const { program } = await linked();
    const run = await server.use(user, 'computer_run', {
      folder: 'negozio',
      command: command("Write-Output 'ciao dal PC'", "echo 'ciao dal PC'"),
    });
    expect(run.output).toContain('ciao dal PC');

    const script = {
      steps: [{ tool: 'Write', input: { file_path: 'cart.ts', content: 'due\n' } }],
      result: 'Corretto il totale.',
    };
    await server.use(user, 'computer_code', {
      project: 'negozio',
      instructions: JSON.stringify(script),
    });
    const done = await ended();
    expect(done).toMatchObject({
      kind: 'code',
      status: 'completed',
      result: {
        undoable: true,
        text: 'Corretto il totale.',
        changes: [{ path: 'cart.ts', change: 'modified', added: 1, removed: 1 }],
      },
    });
    expect(await program.computer.read('negozio/cart.ts')).toBe('due\n');
    await user.api.call(API.undoComputerTask, { params: { id: done.id } });
    expect(await program.computer.read('negozio/cart.ts')).toBe('uno\n');
  });

  it('stops from the app and from the computer', async () => {
    const { program } = await linked();
    const args = { folder: 'negozio', command: command('Start-Sleep 60', 'sleep 60') };
    const first = server.use(user, 'computer_run', args);
    const { id } = await running();
    await user.api.call(API.stopComputerTask, { params: { id } });
    expect((await ended()).status).toBe('stopped');
    await first;
    const second = server.use(user, 'computer_run', args);
    await running(id);
    expect((await program.type('status')).said).toContain('lavori in corso 1');
    expect((await program.type('stop')).said).toBe('Fermati: 1');
    expect((await ended()).status).toBe('stopped');
    await second;
  });

  it('comes back after being closed, and leaves when it is removed from the app', async () => {
    const { program, service, computer } = await linked();
    await service.stop();
    await online(false);
    const again = program.run();
    await online();
    // Two copies would do everything twice.
    expect(await program.type('run')).toMatchObject({ status: 1, said: /già in funzione/ });
    await user.api.call(API.removeComputer, { params: { id: computer.id } });
    await until(() => again.said().includes('scollegato dall’app'));
    expect(existsSync(path.join(program.computer.state, 'link.json'))).toBe(false);
    expect((await program.type('status')).said).toContain('Collegato a: nessun server');
  });

  it('can leave by itself, and be linked again', async () => {
    const { program } = await linked();
    expect((await program.type('unlink')).said).toBe('Scollegato.');
    expect((await user.api.call(API.listComputers)).items).toEqual([]);
    const { code } = await user.api.call(API.createComputerCode);
    expect((await program.type('link', '--server', server.url, '--code', code)).status).toBe(0);
    await online();
    expect(await program.type('link', '--server', server.url, '--code', code)).toMatchObject({
      status: 1,
    });
  });
});
