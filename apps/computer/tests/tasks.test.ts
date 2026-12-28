import path from 'node:path';
import { AppError } from '@jarvis/shared';
import type { ComputerWork, TaskReport } from '@jarvis/types';
import { describe, expect, it, onTestFinished } from 'vitest';
import { exists } from '../src/folders';
import { Log } from '../src/log';
import { Excerpt, Tasks } from '../src/tasks';
import { command, failure, PROGRAM, until, Workspace } from './support/workspace';

/** Ids are made by the server: here it is enough that they differ. */
const ids = Array.from({ length: 10 }, (_, index) => `00000000-0000-4000-8000-00000000000${index}`);
const [FIRST = '', SECOND = '', THIRD = '', FOURTH = ''] = ids;

/** The server, as a task sees it. */
class Desk {
  readonly reports = new Map<string, TaskReport[]>();
  /** What goes wrong with the next deliveries. */
  readonly problems: (Error | { next: number; stop: boolean })[] = [];
  readonly toStop = new Set<string>();
  readonly tasks: Tasks;
  tidied = 0;

  constructor(
    readonly computer: Workspace,
    minuteMs = 60_000,
  ) {
    const policy = () => computer.rules.read();
    this.tasks = new Tasks({
      policy,
      folders: computer.folders,
      secrets: computer.secrets,
      snapshots: computer.snapshots,
      scripts: path.join(computer.state, 'comandi'),
      home: computer.home,
      hook: { program: process.execPath, args: [PROGRAM, 'hook'] },
      deliver: (id, report) => this.receive(id, report),
      tidy: async () => void (this.tidied += 1),
      log: new Log(path.join(computer.state, 'log.txt')),
      pace: 5,
      minuteMs,
    });
    onTestFinished(() => this.tasks.close());
  }

  private async receive(id: string, report: TaskReport) {
    const problem = this.problems.shift();
    if (problem instanceof Error) throw problem;
    if (problem) return problem;
    const known = this.reports.get(id) ?? [];
    expect(report.number).toBe(known.length);
    this.reports.set(id, [...known, report]);
    return { next: known.length + 1, stop: this.toStop.delete(id) };
  }

  output(id: string): string {
    return (this.reports.get(id) ?? []).map((report) => report.output).join('');
  }
  steps(id: string): string[] {
    return (this.reports.get(id) ?? []).flatMap((report) => report.step ?? []);
  }
  ending(id: string) {
    return until(() => this.reports.get(id)?.at(-1)?.end ?? null);
  }
}

const run = (text: string, more: object = {}): ComputerWork => ({
  kind: 'command',
  folder: 'negozio',
  command: text,
  minutes: 10,
  confirmed: false,
  ...more,
});
const code = (script: object, more: object = {}): ComputerWork => ({
  kind: 'code',
  folder: 'negozio',
  instructions: JSON.stringify(script),
  session: null,
  readOnly: false,
  minutes: 10,
  ...more,
});
const say = (text: string) => `${command('Write-Output', 'echo')} '${text}'`;
/** Waits until a file appears: the test decides when it ends. */
const waitFor = (name: string) =>
  command(
    `while (-not (Test-Path '${name}')) { Start-Sleep -Milliseconds 50 }`,
    `while [ ! -e '${name}' ]; do sleep 0.05; done`,
  );

async function desk(minuteMs?: number): Promise<Desk> {
  const computer = await Workspace.create();
  await computer.repository('negozio', { 'cart.ts': 'uno\n' });
  return new Desk(computer, minuteMs);
}

describe('commands', () => {
  it('says that it has begun, what is written and how it ended', async () => {
    const server = await desk();
    server.tasks.start(FIRST, run(`${say('prima riga')}\n${say('ultima riga')}`));
    expect(await server.ending(FIRST)).toEqual({
      status: 'completed',
      error: null,
      result: {
        text: 'prima riga\nultima riga\n',
        exitCode: 0,
        changes: [],
        undoable: false,
        session: null,
        refused: [],
      },
    });
    expect(server.output(FIRST)).toBe('prima riga\nultima riga\n');
    expect(server.steps(FIRST)[0]).toMatch(/^Esegue .*prima riga/);
    await until(() => server.tasks.running.length === 0);
    await until(() => server.tidied > 0);
  });

  it('ends also when the command does not succeed', async () => {
    const server = await desk();
    server.tasks.start(FIRST, run(command('cmd /c exit 4', 'exit 4')));
    expect(await server.ending(FIRST)).toMatchObject({
      status: 'completed',
      result: { exitCode: 4 },
    });
  });

  it('does not run without a yes what cannot be taken back', async () => {
    const server = await desk();
    const remove = command('Remove-Item cart.ts', 'rm cart.ts');
    server.tasks.start(FIRST, run(remove));
    expect(await server.ending(FIRST)).toEqual({
      status: 'failed',
      result: null,
      error: 'Questo comando chiede prima il tuo sì: elimina file',
    });
    expect(await exists(server.computer.path('negozio/cart.ts'))).toBe(true);
    server.tasks.start(SECOND, run(remove, { confirmed: true }));
    expect(await server.ending(SECOND)).toMatchObject({ status: 'completed' });
    expect(await exists(server.computer.path('negozio/cart.ts'))).toBe(false);
  });

  it('obeys the owner of the computer, also when the server says yes', async () => {
    const server = await desk();
    server.tasks.start(FIRST, run('git push', { confirmed: true }));
    expect((await server.ending(FIRST)).error).toMatch(/pubblicare è spento/);
    server.tasks.start(SECOND, run(command('Get-Content .env', 'cat .env'), { confirmed: true }));
    expect((await server.ending(SECOND)).error).toMatch(/nessun comando può nominarlo/);
    server.computer.allow({ operations: { commands: false, claude: false } });
    server.tasks.start(THIRD, run(say('x')));
    expect((await server.ending(THIRD)).error).toMatch(/i comandi sono spenti/);
    server.tasks.start(FOURTH, code({}));
    expect((await server.ending(FOURTH)).error).toMatch(/Claude Code è spento/);
  });

  it('works only in folders that can be written', async () => {
    const server = await desk();
    server.tasks.start(FIRST, run(say('x'), { folder: '..' }));
    expect((await server.ending(FIRST)).error).toMatch(/fuori dalle cartelle autorizzate/);
    const { projects } = server.computer;
    server.computer.allow({ folders: [{ path: projects, access: 'read' }] });
    server.tasks.start(SECOND, run(say('x')));
    expect((await server.ending(SECOND)).error).toMatch(/si può solo leggere/);
  });

  it('stops when it is told, and when its time is over', async () => {
    const server = await desk(100);
    server.tasks.start(FIRST, run(waitFor('mai'), { minutes: 200 }));
    await until(() => server.steps(FIRST).length > 0);
    server.tasks.stop(FIRST);
    expect(await server.ending(FIRST)).toMatchObject({ status: 'stopped', error: null });
    server.tasks.start(SECOND, run(waitFor('mai'), { minutes: 3 }));
    expect(await server.ending(SECOND)).toMatchObject({
      status: 'failed',
      error: 'Tempo scaduto: 3 minuti',
    });
  });

  it('stops everything together', async () => {
    const server = await desk();
    server.tasks.start(FIRST, run(waitFor('mai')));
    server.tasks.start(SECOND, code({ steps: [{ wait: 60_000 }] }));
    server.tasks.start(THIRD, code({}));
    await until(() => server.steps(THIRD).length > 0);
    expect(server.tasks.stopAll()).toBe(3);
    for (const id of [FIRST, SECOND, THIRD]) {
      expect(await server.ending(id)).toMatchObject({ status: 'stopped' });
    }
    await until(() => server.tasks.running.length === 0);
  });
});

describe('Claude Code', () => {
  const change = (text: string) => ({
    tool: 'Write',
    input: { file_path: 'cart.ts', content: text },
  });

  it('says what it has changed, and the person can put it back', async () => {
    const server = await desk();
    server.tasks.start(
      FIRST,
      code({
        steps: [
          { say: 'Correggo.' },
          change('due\n'),
          { tool: 'Bash', input: { command: 'git push' } },
        ],
        result: 'Corretto.',
      }),
    );
    expect(await server.ending(FIRST)).toEqual({
      status: 'completed',
      error: null,
      result: {
        text: 'Corretto.',
        exitCode: null,
        changes: [{ path: 'cart.ts', change: 'modified', added: 1, removed: 1 }],
        undoable: true,
        session: '11111111-2222-4333-8444-555555555555',
        refused: ['git push (pubblica qualcosa)'],
      },
    });
    expect(server.steps(FIRST)).toContain('Scrive cart.ts');
    expect(await server.tasks.undo(FIRST)).toEqual({ restored: ['cart.ts'] });
    expect(await server.computer.read('negozio/cart.ts')).toBe('uno\n');
  });

  it('keeps what is needed to undo also when it is stopped halfway', async () => {
    const server = await desk();
    server.tasks.start(FIRST, code({ steps: [change('a metà\n'), { wait: 60_000 }] }));
    await until(() => server.steps(FIRST).includes('Scrive cart.ts'));
    await until(async () => (await server.computer.read('negozio/cart.ts')) === 'a metà\n');
    server.tasks.stop(FIRST);
    const { status, result } = await server.ending(FIRST);
    expect(status).toBe('stopped');
    expect(result).toMatchObject({ undoable: true, session: expect.stringMatching(/^1111/) });
    await server.tasks.undo(FIRST);
    expect(await server.computer.read('negozio/cart.ts')).toBe('uno\n');
  });

  it('works on a project one task at a time, and on different ones together', async () => {
    const server = await desk();
    await server.computer.repository('sito', { 'a.ts': 'a\n' });
    server.tasks.start(FIRST, code({ steps: [{ wait: 1_500 }, change('primo\n')] }));
    server.tasks.start(SECOND, code({ steps: [change('secondo\n')] }));
    server.tasks.start(THIRD, code({}, { folder: 'sito' }));
    server.tasks.start(FOURTH, code({}, { readOnly: true }));
    await server.ending(THIRD);
    await server.ending(FOURTH);
    expect(server.steps(SECOND)).toEqual(['Aspetta che finisca un altro lavoro']);
    expect(await failure(server.tasks.undo(THIRD))).toMatch(/non ci sono più/);
    await server.ending(FIRST);
    await server.ending(SECOND);
    expect(await server.computer.read('negozio/cart.ts')).toBe('secondo\n');
    // Undoing the first would lose the second.
    expect(await failure(server.tasks.undo(FIRST))).toMatch(/sono cambiati ancora/);
  });

  it('does not undo while somebody is working there', async () => {
    const server = await desk();
    server.tasks.start(FIRST, code({ steps: [change('due\n')] }));
    await server.ending(FIRST);
    server.tasks.start(SECOND, code({ steps: [{ say: 'Eccomi.' }, { wait: 60_000 }] }));
    await until(() => server.output(SECOND).includes('Eccomi'));
    expect(await failure(server.tasks.undo(FIRST))).toMatch(/c’è un lavoro in corso/);
  });

  it('keeps to the number of tasks that the owner has chosen', async () => {
    const server = await desk();
    server.computer.allow({ limits: { tasks: 1 } });
    server.tasks.start(FIRST, run(waitFor('basta.txt')));
    await until(() => server.steps(FIRST).length > 0);
    server.tasks.start(SECOND, run(say('secondo')));
    server.tasks.start(THIRD, run(say('terzo')));
    await until(() => server.steps(THIRD).length > 0);
    // One can be stopped while it waits.
    server.tasks.stop(SECOND);
    expect(await server.ending(SECOND)).toMatchObject({ status: 'stopped', result: null });
    expect(server.steps(THIRD)).toEqual(['Aspetta che finisca un altro lavoro']);
    await server.computer.write('negozio/basta.txt', '');
    expect(await server.ending(THIRD)).toMatchObject({ status: 'completed' });
  });

  it('says when it is not on the computer', async () => {
    const server = await desk();
    server.computer.allow({ claude: [path.join(server.computer.root, 'assente')] });
    server.tasks.start(FIRST, code({}));
    expect((await server.ending(FIRST)).error).toMatch(/Claude Code/);
  });
});

describe('telling the server', () => {
  const offline = () => new Error('Server non raggiungibile');

  it('loses nothing and repeats nothing when the connection comes and goes', async () => {
    const server = await desk();
    server.problems.push(offline(), offline());
    server.tasks.start(FIRST, run(`${say('uno')}\n${say('due')}`));
    expect(await server.ending(FIRST)).toMatchObject({ status: 'completed' });
    expect(server.output(FIRST)).toBe('uno\ndue\n');
  });

  it('goes on from the number that the server expects', async () => {
    const server = await desk();
    // The answer to the first report has got lost: the server has it already.
    server.reports.set(FIRST, [{ number: 0, output: '', step: null, end: null }]);
    server.problems.push(offline(), { next: 1, stop: false });
    server.tasks.start(FIRST, run(say('ciao')));
    expect(await server.ending(FIRST)).toMatchObject({ status: 'completed' });
    expect(server.output(FIRST)).toBe('ciao\n');
  });

  it('stops what the server does not want any more', async () => {
    const server = await desk();
    server.toStop.add(FIRST);
    server.tasks.start(FIRST, run(waitFor('mai')));
    expect(await server.ending(FIRST)).toMatchObject({ status: 'stopped' });
  });

  it('does not insist when the server knows nothing about it', async () => {
    const server = await desk();
    server.problems.push({ next: 0, stop: true }, { next: 0, stop: true });
    server.tasks.start(FIRST, run(waitFor('mai')));
    await until(() => server.tasks.running.length === 0);
  });

  it('gives up what the server cannot accept, but not how it ended', async () => {
    const server = await desk();
    const refuse = () => new AppError('validation_error', 'Troppo lungo');
    server.tasks.start(FIRST, run(say('x')));
    server.problems.push(refuse(), refuse());
    await until(() => server.tasks.running.length === 0);
  });

  it('does not start twice the same task', async () => {
    const server = await desk();
    const twice = run(command("Add-Content conto.txt 'x'", 'echo x >> conto.txt'));
    server.tasks.start(FIRST, twice);
    server.tasks.start(FIRST, twice);
    await server.ending(FIRST);
    server.tasks.start(FIRST, twice);
    await until(() => server.tasks.running.length === 0);
    expect((await server.computer.read('negozio/conto.txt')).trim()).toBe('x');
  });

  it('never tells a key', async () => {
    const server = await desk();
    const key = `ghp_${'aB3dE6gH9jK2mN5pQ8sT1vW4xY7zA0bC3dE6'}`;
    server.tasks.start(FIRST, run(say(key)));
    await server.ending(FIRST);
    expect(JSON.stringify([...server.reports])).not.toContain(key);
  });
});

it('keeps the beginning and the end of a long text', () => {
  const text = new Excerpt();
  text.add('inizio ');
  for (let index = 0; index < 100; index += 1) text.add('x'.repeat(1_000));
  text.add(' fine');
  expect(text.toString()).toMatch(/^inizio x+\n\[… 70012 caratteri omessi …\]\nx+ fine$/);
  const short = new Excerpt();
  short.add('a');
  short.add('b');
  expect(short.toString()).toBe('ab');
});
