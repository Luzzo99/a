import { readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeReader, runClaude, type ClaudeRun } from '../src/claude';
import { placesOf } from '../src/places';
import { claudeVariables, Programs, useGitSettings, useWhatCameWithJarvis } from '../src/programs';
import { failure, PROGRAM, Workspace } from './support/workspace';

const SESSION = '11111111-2222-4333-8444-555555555555';

interface Followed {
  output: string;
  steps: string[];
  sessions: string[];
}
const follow = (): Followed & Pick<ClaudeRun, 'onSession' | 'onOutput' | 'onStep'> => {
  const followed: Followed = { output: '', steps: [], sessions: [] };
  return Object.assign(followed, {
    onSession: (session: string) => void followed.sessions.push(session),
    onOutput: (text: string) => void (followed.output += text),
    onStep: (step: string) => void followed.steps.push(step),
  });
};

async function work(
  computer: Workspace,
  script: object,
  more: Partial<ClaudeRun> = {},
): Promise<Followed & { text: string; refused: string[] }> {
  const followed = follow();
  const outcome = await runClaude({
    command: computer.rules.read().claude ?? [],
    variables: claudeVariables(computer.rules.read()),
    hook: { program: process.execPath, args: [PROGRAM, 'hook'] },
    home: computer.home,
    folder: computer.path('negozio'),
    scripts: path.join(computer.state, 'comandi'),
    instructions: JSON.stringify(script),
    session: null,
    readOnly: false,
    signal: new AbortController().signal,
    ...followed,
    onSession: followed.onSession,
    ...more,
  });
  return { ...outcome, ...followedOf(followed) };
}
const followedOf = ({ output, steps, sessions }: Followed) => ({ output, steps, sessions });

describe('following Claude Code', () => {
  it('reads what the real one writes', () => {
    const followed = follow();
    const reader = new ClaudeReader({
      folder: '/progetti/negozio',
      ...followed,
      ...pick(followed),
    });
    const text = readFileSync(new URL('fixtures/claude.jsonl', import.meta.url), 'utf8');
    // It arrives in pieces of any length.
    for (let index = 0; index < text.length; index += 333) {
      reader.push(text.slice(index, index + 333));
    }
    const { text: answer, refused } = reader.end('');
    expect(followed.steps).toEqual(['Scrive a.txt', 'Esegue echo prova']);
    expect(followed.output).toBe(
      `› Scrive a.txt\n› Esegue echo prova\n  PreToolUse:Bash hook error: Vietato da JARVIS\n${answer}\n`,
    );
    expect(answer).toContain('Ho creato `a.txt`');
    expect(refused).toEqual(['echo prova']);
    expect(new Set(followed.sessions)).toEqual(new Set([SESSION]));
  });

  it('tells each step in words', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    const { steps, output, text } = await work(computer, {
      steps: [
        { say: 'Guardo il carrello.' },
        { tool: 'Read', input: { file_path: computer.path('negozio/cart.ts') } },
        { tool: 'Grep', input: { pattern: 'totale' } },
        {
          tool: 'Write',
          input: { file_path: computer.path('negozio/src/a.ts'), content: 'nuovo' },
        },
        {
          tool: 'Bash',
          input: {
            command: 'pnpm  test\n',
            output: `${'riga\n'.repeat(30)}\u001b[32m12 passed\u001b[0m\n`,
          },
        },
        { tool: 'TaskCreate', input: { subject: 'x' } },
      ],
      result: 'Tutto a posto.',
    });
    expect(steps).toEqual([
      'Legge cart.ts',
      'Cerca totale',
      `Scrive ${path.join('src', 'a.ts')}`,
      'Esegue pnpm test',
    ]);
    expect(output).toMatch(/^Guardo il carrello\.\n› Legge cart\.ts\n/);
    // Of a long result only the end, which says how it went.
    expect(output.match(/ {2}riga/g)).toHaveLength(11);
    expect(output).toMatch(/ {2}12 passed\n$/);
    expect(text).toBe('Tutto a posto.');
    expect(await computer.read('negozio/src/a.ts')).toBe('nuovo');
  });

  it('is started without the settings of the project, but with its notes', async () => {
    const computer = await Workspace.create();
    await computer.repository('negozio', { 'CLAUDE.md': 'La parola è ananas.\n' });
    const report = path.join(computer.root, 'avvio.json');
    vi.stubEnv('ANTHROPIC_API_KEY', 'segreto');
    await work(computer, { steps: [{ report }] });
    vi.unstubAllEnvs();
    const { args, rules, env } = JSON.parse(await readFile(report, 'utf8')) as {
      args: string[];
      rules: string;
      env: Record<string, string>;
    };
    expect(args).toContain('--permission-mode=dontAsk');
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('');
    expect(args.join(' ')).not.toMatch(/dangerously|bypass/i);
    expect(rules).toContain('scritte nel progetto, in CLAUDE.md:\nLa parola è ananas.');
    expect(rules).not.toContain('devi solo studiare');
    // A key found by chance would be paid, instead of using the plan of the person.
    expect(JSON.stringify(env)).not.toContain('segreto');
    // What it was started with does not stay on the disk.
    expect(await readdir(path.join(computer.state, 'comandi'))).toEqual([]);
  });

  it('has an access and a memory of its own, and its long results can be read again', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    const own = path.join(computer.home, 'claude');
    computer.allow({ claudeFolder: own });
    const report = path.join(computer.root, 'avvio.json');
    const read = (file: string) => ({ tool: 'Read', input: { file_path: path.join(own, file) } });
    const { refused } = await work(computer, {
      steps: [{ report }, read('projects/negozio/risultato.txt'), read('.credentials.json')],
    });
    const { env } = JSON.parse(await readFile(report, 'utf8')) as { env: Record<string, string> };
    expect(env).toMatchObject({ CLAUDE_CONFIG_DIR: own, DISABLE_UPDATES: '1' });
    expect(refused).toEqual([expect.stringMatching(/^Legge .*\.credentials\.json/)]);
  });

  it('only looks when it is asked to study', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    const report = path.join(computer.root, 'avvio.json');
    const { refused } = await work(
      computer,
      {
        steps: [{ report }, { tool: 'Write', input: { file_path: 'a.txt', content: '' } }],
      },
      { readOnly: true },
    );
    const { args, rules } = JSON.parse(await readFile(report, 'utf8')) as {
      args: string[];
      rules: string;
    };
    expect(args).toContain('--tools=Read,Glob,Grep');
    expect(rules).toContain('devi solo studiare');
    expect(refused).toEqual(['Scrive a.txt']);
  });

  it('goes on with an earlier conversation', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    const { sessions } = await work(computer, {}, { session: 'abc' });
    expect(new Set(sessions)).toEqual(new Set(['abc']));
  });

  it('reports what was refused, with the reason', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    const { refused, output } = await work(computer, {
      steps: [
        { tool: 'Bash', input: { command: 'git push' } },
        { tool: 'PowerShell', input: { command: 'pnpm test' } },
      ],
    });
    expect(refused).toEqual(['git push (pubblica qualcosa)']);
    expect(output).toContain('chiede prima il sì della persona');
  });

  it('explains why it could not work', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    expect(await failure(work(computer, { failure: 'Not logged in · Please run /login' }))).toMatch(
      /non ha un accesso valido su questo computer.*Not logged in/,
    );
    expect(await failure(work(computer, { failure: "You've hit your usage limit" }))).toMatch(
      /limite del tuo piano/,
    );
    expect(await failure(work(computer, { failure: 'silent' }))).toMatch(/senza una risposta/);
  });

  it('stops when it is told', async () => {
    const computer = await Workspace.create();
    await computer.repository();
    const stopping = new AbortController();
    const running = work(
      computer,
      { steps: [{ wait: 20_000 }] },
      { signal: stopping.signal, onSession: () => stopping.abort(new Error('basta')) },
    );
    expect(await failure(running)).toBe('basta');
  });
});

const pick = ({ onSession, onOutput, onStep }: ReturnType<typeof follow>) => ({
  onSession,
  onOutput,
  onStep,
});

describe('the programs of a computer', () => {
  it('asks each one its version, and Claude Code whether it can work', async () => {
    const computer = await Workspace.create();
    const list = () => new Programs(() => computer.rules.read()).list();
    const programs = await list();
    expect(programs).toMatchObject({ claude: '2.1.358', claudeReady: true });
    expect(programs.git).toMatch(/^2\.\d+/);
    expect(programs.node).toBe(process.versions.node);
    expect(programs.shell).toMatch(/^(?:PowerShell \d|bash|sh)/);

    vi.stubEnv('FAKE_CLAUDE_SIGNED_OUT', '1');
    expect(await list()).toMatchObject({ claude: '2.1.358', claudeReady: false });
    vi.unstubAllEnvs();
    computer.allow({ claude: [path.join(computer.root, 'assente.exe')] });
    expect(await list()).toMatchObject({ claude: null, claudeReady: false });
  });

  it('sees whether who installed it has signed in to the Claude Code of JARVIS', async () => {
    const computer = await Workspace.create();
    const own = path.join(computer.home, 'claude');
    computer.allow({ claudeFolder: own });
    const programs = () => new Programs(() => computer.rules.read()).list();
    expect(await programs()).toMatchObject({ claude: '2.1.358', claudeReady: false });
    await mkdir(own);
    await writeFile(path.join(own, '.credentials.json'), '{}');
    expect(await programs()).toMatchObject({ claudeReady: true });
  });

  it('uses those that came with JARVIS after those of the computer', async () => {
    const computer = await Workspace.create();
    computer.allow({ path: ['/jarvis/git', '/jarvis/node'] });
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    useWhatCameWithJarvis(computer.rules.read(), env);
    expect(env).toEqual({ PATH: ['/usr/bin', '/jarvis/git', '/jarvis/node'].join(path.delimiter) });
  });

  it('gives Git the settings made for JARVIS, unless there are others', async () => {
    const computer = await Workspace.create();
    const places = placesOf({ JARVIS_COMPUTER_HOME: computer.home });
    const env: NodeJS.ProcessEnv = {};
    useGitSettings(places, env);
    expect(env).toEqual({});
    await writeFile(places.git, '[user]\n  name = Anna\n');
    useGitSettings(places, env);
    expect(env).toEqual({ GIT_CONFIG_GLOBAL: places.git });
    const own = { GIT_CONFIG_GLOBAL: '/anna/.gitconfig' };
    useGitSettings(places, own);
    expect(own.GIT_CONFIG_GLOBAL).toBe('/anna/.gitconfig');
  });
});
