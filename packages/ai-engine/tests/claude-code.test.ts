import { mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { silentLogger, type Logger } from '@jarvis/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeCall } from '../src';
import {
  ClaudeCode,
  claudeEnvironment,
  lastingMarker,
  type ClaudeCodeOptions,
} from '../src/claude-code';
import {
  answering,
  failing,
  FakeClaudeCode,
  INIT,
  message,
  RESULT,
  type Reply,
} from './support/claude-code';

const MARKER = 'abc123def456';
const call = (changes: Partial<ClaudeCall> = {}): ClaudeCall => ({
  instructions: 'Sei JARVIS.',
  context: '',
  turns: [{ role: 'user', content: 'Ciao' }],
  photos: [],
  marker: MARKER,
  tier: 'chosen',
  effort: 'low',
  webSearch: false,
  ...changes,
});
/** A question whose answer can ask for a tool. */
const working = (changes: Partial<ClaudeCall> = {}) =>
  call({ goesOnWith: `<call-${MARKER}`, ...changes });
const CALLING = `Guardo.\n<call-${MARKER} name="todo_list">\n{}\n</call-${MARKER}>`;
const result = (content: string) => ({
  role: 'user' as const,
  content: `<result-${MARKER} name="todo_list">\n${content}\n</result-${MARKER}>`,
});

let claude: FakeClaudeCode;
let folder: string;
const open: ClaudeCode[] = [];

const create = (changes: Partial<ClaudeCodeOptions> = {}) => {
  const code = new ClaudeCode({
    command: [process.execPath, claude.program],
    folder,
    models: { chosen: null, default: 'sonnet', quick: 'haiku' },
    logger: silentLogger,
    ...changes,
  });
  open.push(code);
  return code;
};
const running = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

beforeEach(async () => {
  claude = await FakeClaudeCode.start();
  folder = await mkdtemp(path.join(tmpdir(), 'claude-code-'));
});
afterEach(async () => {
  for (const code of open.splice(0)) code.close();
  await vi.waitFor(() =>
    expect(claude.started.filter(({ pid }) => running(pid)).map(({ pid }) => pid)).toEqual([]),
  );
  await claude.close();
  await rm(folder, { recursive: true, force: true });
});

describe('a question', () => {
  it('is answered a piece at a time by a program without tools', async () => {
    claude.reply('Ciao Anna, che cosa facciamo?');
    const shown: string[] = [];
    const answer = await create().ask(call(), { onText: (text) => shown.push(text) });
    expect(answer).toEqual({
      text: 'Ciao Anna, che cosa facciamo?',
      truncated: false,
      sources: [],
      model: 'claude-test-5',
      usage: { inputTokens: 1_002, cachedInputTokens: 900, outputTokens: 20 },
    });
    expect(shown[0]).toBe('Ciao Anna, c');
    expect(shown.at(-1)).toBe(answer.text);
    expect(claude.last.texts).toEqual(['Ciao']);

    const { args, instructions, folder: where } = claude.last.started;
    expect(instructions).toBe('Sei JARVIS.');
    expect(where).toBe(folder);
    expect(args).toEqual(
      expect.arrayContaining(['-p', '--tools=', '--setting-sources=', '--strict-mcp-config']),
    );
    expect(args).toContain('--no-session-persistence');
    expect(args).toContain('--effort=low');
    expect(args.join(' ')).not.toMatch(/--model|allowedTools|JARVIS/);
  });

  it('leaves nothing behind, and shows its instructions to nobody', async () => {
    let mode = 0;
    claude.reply(async () => {
      const [file = ''] = (await readdir(folder)).filter((name) => name.endsWith('.md'));
      expect(await readFile(path.join(folder, file), 'utf8')).toBe('Sei JARVIS.');
      mode = (await stat(path.join(folder, file))).mode & 0o777;
      return 'Ecco.';
    });
    await create().ask(call());
    if (process.platform !== 'win32') expect(mode).toBe(0o600);
    await vi.waitFor(async () => expect(await readdir(folder)).toEqual([]));
  });

  it('forgets the instructions left by a server that was interrupted', async () => {
    const [old, recent] = [path.join(folder, 'old.md'), path.join(folder, 'recent.md')];
    await Promise.all([writeFile(old, 'x'), writeFile(recent, 'x')]);
    await utimes(old, new Date(0), new Date(0));
    await create().ask(call());
    await vi.waitFor(async () => expect(await readdir(folder)).toEqual(['recent.md']));
  });

  it('is asked also while another server takes away its own instructions', async () => {
    // As a file that is no longer there when its turn comes.
    await symlink(path.join(folder, 'gone'), path.join(folder, 'a.md'));
    claude.reply('Eccomi.');
    expect((await create().ask(call())).text).toBe('Eccomi.');
  });

  it('is asked again after the folder could not be made', async () => {
    const busy = path.join(folder, 'occupata');
    await writeFile(busy, '');
    const code = create({ folder: busy });
    await expect(code.ask(call())).rejects.toThrow('EEXIST');
    await rm(busy);
    claude.reply('Eccomi.');
    expect((await code.ask(call())).text).toBe('Eccomi.');
  });

  it('brings the whole conversation, and what is true now next to the last request', async () => {
    await create().ask(
      call({
        context: 'Sono le 9.',
        turns: [
          { role: 'user', content: 'Mi chiamo Anna.' },
          { role: 'assistant', content: 'Piacere!' },
          { role: 'user', content: 'Che ore sono?' },
          { role: 'assistant', content: CALLING },
          result('le nove'),
        ],
        photos: [{ type: 'image/png', data: new Uint8Array(Buffer.from('foto')) }],
      }),
    );
    const mark = (who: string, text: string) => `<${who}-${MARKER}>\n${text}\n</${who}-${MARKER}>`;
    expect(claude.last.texts).toEqual([
      mark('utente', 'Mi chiamo Anna.'),
      mark('jarvis', 'Piacere!'),
      mark('adesso', 'Sono le 9.'),
      mark('utente', 'Che ore sono?'),
      mark('jarvis', CALLING),
      result('le nove').content,
      '[image/png]',
    ]);
    expect(claude.last.content.at(-1)?.source).toEqual({
      type: 'base64',
      media_type: 'image/png',
      data: Buffer.from('foto').toString('base64'),
    });
    expect(claude.last.started.instructions).toMatch(/^Sei JARVIS\.\n\nCome leggere/);
    expect(claude.last.started.instructions).toContain(`utente-${MARKER}`);
  });

  it('asks each time for the right model', async () => {
    const code = create();
    await code.ask(call({ tier: 'quick' }));
    expect(claude.last.started.args).toContain('--model=haiku');
    await code.ask(call({ tier: 'default', effort: 'high' }));
    expect(claude.last.started.args).toEqual(
      expect.arrayContaining(['--model=sonnet', '--effort=high']),
    );
  });

  it('survives lines that it does not know and letters cut in two', async () => {
    const lines = [{ type: 'novità', x: 1 }, { type: 'stream_event', event: 7 }, INIT];
    claude.reply({ lines: [...lines, ...message('perché è così '.repeat(400)), RESULT] });
    const { text } = await create().ask(call());
    expect(text).toBe('perché è così '.repeat(400));
  });
});

describe('a search on the web', () => {
  const searching = (text: string): Reply => ({
    lines: [
      INIT,
      ...message('Let me look.', null),
      {
        type: 'stream_event',
        event: { type: 'content_block_start', content_block: { type: 'tool_use' } },
      },
      {
        type: 'user',
        tool_use_result: {
          query: 'x',
          results: [
            { content: [{ title: 'Uno', url: 'https://uno.example' }] },
            'What was found, in words',
            { content: [{ title: 'Due', url: 'https://due.example' }] },
          ],
        },
      },
      ...message(text),
      RESULT,
    ],
  });

  it('gives back the answer and the pages, first those it speaks of', async () => {
    claude.reply(searching('Lo dice https://due.example.'));
    const shown: string[] = [];
    const answer = await create().ask(call({ tier: 'default', webSearch: true }), {
      onText: (text) => shown.push(text),
    });
    expect(answer.text).toBe('Lo dice https://due.example.');
    expect(answer.sources).toEqual([
      { title: 'Due', url: 'https://due.example' },
      { title: 'Uno', url: 'https://uno.example' },
    ]);
    expect(claude.last.started.args).toEqual(
      expect.arrayContaining([
        '--tools=WebSearch',
        '--allowedTools=WebSearch',
        '--permission-mode=dontAsk',
      ]),
    );
  });
});

describe('a work of several steps', () => {
  const first = working({
    context: 'Sono le 9.',
    turns: [{ role: 'user', content: 'Che cosa devo fare?' }],
  });
  const second = (session: string, changes: Partial<ClaudeCall> = {}): ClaudeCall => ({
    ...first,
    turns: [...first.turns, { role: 'assistant', content: CALLING }, result('Pane')],
    after: { session, fresh: 1 },
    ...changes,
  });

  it('goes on in the same program, that gets only what is new', async () => {
    claude.reply(CALLING, 'Comprare il pane.');
    const code = create();
    const { session = '' } = await code.ask(first);
    expect(session).toBeTruthy();
    const answer = await code.ask(second(session));
    expect(answer.text).toBe('Comprare il pane.');
    expect(answer).not.toHaveProperty('session');
    expect(claude.turns.map(({ before }) => before)).toEqual([0, 1]);
    expect(claude.last.started).toBe(claude.turns[0]?.started);
    expect(claude.last.texts).toEqual([result('Pane').content]);
  });

  it('says again what is true now only when it has changed', async () => {
    claude.reply(CALLING, 'Fatto.');
    const code = create();
    const { session = '' } = await code.ask(first);
    await code.ask(second(session, { context: 'Sono le 10.' }));
    expect(claude.last.before).toBe(1);
    expect(claude.last.texts).toEqual([
      `<adesso-${MARKER}>\nSono le 10.\n</adesso-${MARKER}>`,
      result('Pane').content,
    ]);
  });

  it('starts again with everything when that program is gone or can do something else', async () => {
    claude.reply(CALLING, CALLING, 'Fatto.', 'Fatto.');
    const code = create();
    const one = await code.ask(first);
    await code.ask(second(one.session ?? '', { instructions: 'Sei JARVIS. Niente strumenti.' }));
    expect(claude.last.before).toBe(0);
    expect(claude.last.texts).toHaveLength(4);
    // What nobody will use any more does not stay there.
    const [old] = claude.turns;
    await vi.waitFor(() => expect(running(old?.started.pid ?? 0)).toBe(false));

    await code.ask(second('mai-vista'));
    expect(claude.last.texts).toHaveLength(4);
  });

  it('keeps open only the last three, and only for a while', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      claude.reply(...Array.from({ length: 4 }, () => CALLING));
      const code = create();
      for (let index = 0; index < 4; index += 1) await code.ask(first);
      const alive = () => claude.turns.filter(({ started }) => running(started.pid)).length;
      const reaches = async (count: number) => {
        for (let turn = 0; turn < 200 && alive() !== count; turn += 1) {
          await new Promise((resolve) => setImmediate(resolve));
          await fetch(`${claude.url}/auth`, { method: 'POST', body: '{}' });
        }
        expect(alive()).toBe(count);
      };
      await reaches(3);
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      await reaches(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the next question', () => {
  it('finds a program that has already started', async () => {
    const code = create();
    await code.ask(working());
    await vi.waitFor(() => expect(claude.started).toHaveLength(2));
    await code.ask(working({ turns: [{ role: 'user', content: 'E adesso?' }] }));
    expect(claude.last.started).toBe(claude.started[1]);
    expect(claude.last.before).toBe(0);
  });

  it('has its own when it needs something else, and only one waits', async () => {
    const code = create();
    await code.ask(working());
    await vi.waitFor(() => expect(claude.started).toHaveLength(2));
    await code.ask(working({ instructions: 'Sei un programmatore.' }));
    await vi.waitFor(() => expect(claude.started).toHaveLength(4));
    expect(claude.last.started.instructions).toBe('Sei un programmatore.');
    const waiting = claude.started.filter(({ pid }) => running(pid));
    await vi.waitFor(() =>
      expect(claude.started.filter(({ pid }) => running(pid))).toHaveLength(1),
    );
    expect(waiting.at(-1)?.instructions).toBe('Sei un programmatore.');
  });

  it('is not prepared for a title or a search, which are always different', async () => {
    await create().ask(call({ tier: 'quick' }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(claude.started).toHaveLength(1);
  });

  it('waits when too many are being answered', async () => {
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const slow: Reply = async () => {
      await held;
      return 'Ecco.';
    };
    claude.reply(slow, slow, slow, slow);
    const code = create();
    const answers = Array.from({ length: 5 }, () => code.ask(call()));
    await vi.waitFor(() => expect(claude.turns).toHaveLength(4));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(claude.started).toHaveLength(4);
    release();
    await Promise.all(answers);
    expect(claude.turns).toHaveLength(5);
  });
});

describe('an answer that does not come', () => {
  const failure = (reply: Reply, changes: Partial<ClaudeCodeOptions> = {}) => {
    claude.reply(reply);
    return create(changes)
      .ask(call())
      .then(
        () => null,
        (error: unknown) => error,
      );
  };

  it('says at once that somebody has to sign in', async () => {
    const retry = { type: 'system', subtype: 'api_retry', error: 'authentication_failed' };
    await expect(
      failure({ lines: [INIT, retry, { wait: 60_000, type: 'system', subtype: 'later' }] }),
    ).resolves.toMatchObject({
      code: 'ai_not_configured',
      retryable: false,
      message: expect.stringContaining('va rifatto da lì'),
    });
    await expect(
      failure(failing('authentication_failed', 'Not logged in · Please run /login')),
    ).resolves.toMatchObject({ code: 'ai_not_configured' });
  });

  it('says when the plan starts again', async () => {
    const at = new Date(Date.now() + 40 * 60_000);
    const { lines } = failing('rate_limit', "You've hit your 5-hour limit", 429);
    const limits = {
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', resetsAt: at.getTime() / 1_000 },
    };
    const time = new Intl.DateTimeFormat('it-IT', { hour: 'numeric', minute: '2-digit' });
    await expect(failure({ lines: [limits, ...lines] })).resolves.toMatchObject({
      code: 'ai_rate_limited',
      retryable: false,
      message: expect.stringMatching(new RegExp(`Riprende .*alle ${time.format(at)}\\.$`)),
    });
  });

  it.each([
    ['too many questions', failing('rate_limit', 'Slow down', 429), 'ai_rate_limited', true],
    ['a busy service', failing('server_error', 'Overloaded', 529), 'ai_unavailable', true],
    ['a broken request', failing('unknown', 'Bad request', 400), 'ai_unavailable', false],
    ['a long talk', failing('invalid_request', 'Prompt is too long'), 'ai_unavailable', false],
    ['no plan', failing('billing_error', 'Credit balance is too low'), 'ai_unavailable', false],
    ['an end without a word', { lines: [INIT], exit: 1 }, 'ai_unavailable', true],
  ])('tells %s apart from the others', async (_what, reply, code, retryable) => {
    await expect(failure(reply)).resolves.toMatchObject({ code, retryable });
  });

  it('is a refusal, after what had already been written', async () => {
    const lines = [
      INIT,
      ...message('Per prima cosa', null),
      { type: 'assistant', error: 'invalid_request', message: { content: [] } },
      { ...RESULT, is_error: true, stop_reason: 'refusal', result: 'Unable to respond' },
    ];
    await expect(failure({ lines })).resolves.toMatchObject({ code: 'ai_refused' });
  });

  it('says that Claude Code is missing', async () => {
    const code = create({ command: [path.join(folder, 'mai-installato')] });
    await expect(code.ask(call())).rejects.toMatchObject({
      code: 'ai_not_configured',
      message: expect.stringContaining('non è installato'),
    });
  });

  it('does not wait for ever', async () => {
    const reply = { lines: [INIT, { wait: 60_000 }] };
    const stuck = failure(reply, { silenceMs: 300 });
    await expect(stuck).resolves.toMatchObject({ code: 'ai_unavailable', retryable: true });
  });

  it('writes in the log what happened and not what was said', async () => {
    const written: unknown[] = [];
    const logger: Logger = { ...silentLogger, warn: (...line) => written.push(line) };
    await failure(failing('server_error', 'Segreto di Anna', 529), { logger });
    expect(written).toEqual([
      [{ reason: 'server_error', status: 529 }, 'Claude Code did not answer'],
    ]);
  });
});

describe('an answer with a trouble half-way', () => {
  it('begins again from the first word when the message does', async () => {
    const lines = [INIT, ...message('Per prima', null), ...message('Per favore, aspetta.'), RESULT];
    claude.reply({ lines });
    await expect(create().ask(call())).resolves.toMatchObject({ text: 'Per favore, aspetta.' });
  });

  it('goes on over several messages when it is long', async () => {
    const lines = [INIT, ...message('Uno, due, ', 'max_tokens'), ...message('tre.'), RESULT];
    claude.reply({ lines });
    await expect(create().ask(call())).resolves.toMatchObject({
      text: 'Uno, due, tre.',
      truncated: false,
    });
  });

  it('is given as it is when it never ends', async () => {
    const lines = [
      INIT,
      ...message('Uno, due, ', 'max_tokens'),
      { type: 'assistant', error: 'max_output_tokens', message: { content: [] } },
      { ...RESULT, is_error: true, stop_reason: 'max_tokens', result: 'Too long' },
    ];
    claude.reply({ lines });
    await expect(create().ask(call())).resolves.toMatchObject({
      text: 'Uno, due, ',
      truncated: true,
    });
  });
});

describe('who changes their mind', () => {
  it('stops the program, and the next one can start', async () => {
    const { lines } = answering('Mai detto');
    claude.reply({ lines: [INIT, ...message('Allora', null), { wait: 60_000 }, ...lines] });
    const code = create();
    const stop = new AbortController();
    const asked = code.ask(call(), { signal: stop.signal, onText: () => stop.abort() });
    await expect(asked).rejects.toMatchObject({ code: 'cancelled' });
    await vi.waitFor(() => expect(running(claude.last.started.pid)).toBe(false));
    await expect(code.ask(call())).resolves.toMatchObject({ text: 'Va bene.' });
  });

  it('does not even start one if it was already late', async () => {
    const asked = create().ask(call(), { signal: AbortSignal.abort() });
    await expect(asked).rejects.toMatchObject({ code: 'cancelled' });
    expect(claude.started).toEqual([]);
  });

  it('closes everything together with the server', async () => {
    claude.reply({ lines: [INIT, { wait: 60_000 }] });
    const code = create();
    const asked = code.ask(call()).catch((error: unknown) => error);
    await vi.waitFor(() => expect(claude.turns).toHaveLength(1));
    code.close();
    await expect(asked).resolves.toMatchObject({ code: 'cancelled' });
    await expect(code.ask(call())).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('what surrounds it', () => {
  it('knows how much of the plan has been used', async () => {
    const code = create();
    expect(code.planUse).toBeNull();
    const windows = {
      five_hour: { utilization: 0.16, resetsAt: 1_800_000_000 },
      seven_day: { utilization: 0.5, resetsAt: 1_800_400_000 },
    };
    const limits = { status: 'allowed', unifiedWindows: windows };
    claude.reply({
      lines: [{ type: 'rate_limit_event', rate_limit_info: limits }, ...answering('Sì.').lines],
    });
    await code.ask(call());
    expect(code.planUse).toEqual({
      fiveHours: { used: 0.16, resetsAt: new Date(1_800_000_000_000) },
      week: { used: 0.5, resetsAt: new Date(1_800_400_000_000) },
    });
  });

  it('does not see the secrets of the server', () => {
    const env = claudeEnvironment({
      Path: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\anna',
      HTTPS_PROXY: 'http://proxy',
      CLAUDE_CONFIG_DIR: 'C:\\claude',
      ANTHROPIC_API_KEY: 'k',
      OPENAI_API_KEY: 'k',
      JWT_SECRET: 'k',
      ENCRYPTION_KEYS: 'k',
      DATABASE_URL: 'k',
      NODE_OPTIONS: '--inspect',
    });
    expect(Object.keys(env).sort()).toEqual([
      'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
      'CLAUDE_CODE_MAX_RETRIES',
      'CLAUDE_CONFIG_DIR',
      'DISABLE_AUTOUPDATER',
      'HTTPS_PROXY',
      'Path',
      'USERPROFILE',
    ]);
  });

  it('changes the marks from time to time', () => {
    let now = 0;
    const marker = lastingMarker(1_000, () => now);
    const first = marker();
    now = 1_000;
    expect(marker()).toBe(first);
    now = 1_001;
    expect(marker()).not.toBe(first);
  });
});
