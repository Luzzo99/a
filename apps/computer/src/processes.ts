import { execFile, spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { AppError } from '@jarvis/shared';
import { WINDOWS } from './places';

/** After this a program that was asked to end is ended. */
const PATIENCE_MS = 3_000;
/** What a program started may keep its output open after it has ended. */
const LEFT_OPEN_MS = 2_000;

export interface Launch {
  program: string;
  args: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  input?: string;
  signal?: AbortSignal;
  onOutput: (text: string) => void;
  /** Without it errors go together with the rest. */
  onError?: (text: string) => void;
}

/** Runs a program to its end and returns its exit code. When told to stop, what it started stops too. */
export async function launch(options: Launch): Promise<number | null> {
  const { program, args, cwd, env, input, signal, onOutput, onError = onOutput } = options;
  signal?.throwIfAborted();
  const child = spawn(program, args, {
    cwd,
    env,
    windowsHide: true,
    // A group of its own, to be stopped all at once.
    detached: !WINDOWS,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  const read = (stream: NodeJS.ReadableStream | null, write: (text: string) => void) => {
    const decoder = new TextDecoder();
    stream?.on('data', (chunk: Buffer) => write(decoder.decode(chunk, { stream: true })));
  };
  read(child.stdout, onOutput);
  read(child.stderr, onError);
  // It may end without reading all that it was given.
  child.stdin?.on('error', () => undefined);
  child.stdin?.end(input);
  const stop = () => void killTree(child);
  signal?.addEventListener('abort', stop, { once: true });
  let ended: number | null;
  try {
    ended = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code) => {
        const waiting = setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          resolve(code);
        }, LEFT_OPEN_MS);
        child.once('close', () => {
          clearTimeout(waiting);
          resolve(code);
        });
      });
    });
  } finally {
    signal?.removeEventListener('abort', stop);
  }
  signal?.throwIfAborted();
  return ended;
}

const system32 = (name: string) =>
  path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);

const windowsCommand = (name: string, args: string[]) =>
  new Promise<void>((resolve) => {
    execFile(system32(name), args, { windowsHide: true }, () => resolve());
  });

async function killTree(child: ChildProcess): Promise<void> {
  const { pid } = child;
  if (pid === undefined) return;
  if (WINDOWS) {
    await windowsCommand('taskkill.exe', ['/PID', String(pid), '/T', '/F']);
    return;
  }
  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      process.kill(-pid, signal);
    } catch {
      // Nobody is left.
    }
  };
  signalGroup('SIGTERM');
  setTimeout(() => signalGroup('SIGKILL'), PATIENCE_MS).unref();
}

/**
 * Ends whatever still runs with the account of JARVIS, except this program: a server left on, or the
 * work of an earlier run. Only for an account made for JARVIS, where nothing else can be running.
 */
export async function sweep(account: string): Promise<void> {
  if (!WINDOWS) return;
  await windowsCommand('taskkill.exe', [
    '/F',
    '/FI',
    `USERNAME eq ${account}`,
    '/FI',
    `PID ne ${process.pid}`,
    // The window that hosts this very program.
    '/FI',
    'IMAGENAME ne conhost.exe',
  ]);
}

export interface Captured {
  code: number | null;
  output: string;
  errors: string;
}

/** Runs something short and keeps what it writes. */
export async function capture(
  options: Omit<Launch, 'onOutput' | 'onError'> & { timeoutMs: number; most?: number },
): Promise<Captured> {
  const { timeoutMs, most = 2_000_000, signal, ...rest } = options;
  const time = AbortSignal.timeout(timeoutMs);
  const captured: Captured = { code: null, output: '', errors: '' };
  try {
    captured.code = await launch({
      ...rest,
      signal: signal ? AbortSignal.any([signal, time]) : time,
      onOutput: (text) => {
        if (captured.output.length < most) captured.output += text;
      },
      onError: (text) => {
        if (captured.errors.length < 100_000) captured.errors += text;
      },
    });
  } catch (error) {
    if (!time.aborted || signal?.aborted) throw error;
    throw new AppError('timeout', `${path.basename(rest.program)} non ha finito in tempo`);
  }
  return captured;
}

/** Makes readable what was written for a terminal: colours, and lines rewritten to show progress. */
export function readable(text: string): string {
  return stripVTControlCharacters(text)
    .replace(/\r+\n/g, '\n')
    .replace(/[^\n]*\r/g, '')
    .replace(/[^\P{Cc}\n\t]/gu, '');
}

/** Lets only whole lines through, because colours and progress can be cut anywhere. */
export class LineReader {
  private rest = '';

  constructor(private readonly write: (text: string) => void) {}

  push(text: string): void {
    this.rest += text;
    const end = this.rest.lastIndexOf('\n') + 1;
    // A line that never ends, such as the dots of a long test.
    const cut = end === 0 && this.rest.length > 20_000 ? this.rest.length : end;
    if (cut === 0) return;
    const lines = readable(this.rest.slice(0, cut));
    this.rest = this.rest.slice(cut);
    if (lines) this.write(lines);
  }

  end(): void {
    const last = readable(this.rest);
    this.rest = '';
    if (last) this.write(last);
  }
}

const PRIVATE =
  /^(?:anthropic_|claude|jarvis_|openai_|gemini_)|token|secret|passw|api_?key|credential|private_?key/i;

/** The environment of what JARVIS runs: nobody answers questions, nothing is coloured, no keys. */
export function childEnvironment(more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => !PRIVATE.test(name));
  const git = {
    // The folders belong to the person, not to the account of JARVIS.
    'safe.directory': '*',
    'core.quotepath': 'false',
    // Without it Git on Windows stops at 260 letters.
    'core.longpaths': 'true',
  };
  return {
    ...Object.fromEntries(kept),
    NO_COLOR: '1',
    TERM: 'dumb',
    PAGER: 'cat',
    GIT_PAGER: 'cat',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_CONFIG_COUNT: String(Object.keys(git).length),
    ...Object.fromEntries(
      Object.entries(git).flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${index}`, key],
        [`GIT_CONFIG_VALUE_${index}`, value],
      ]),
    ),
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
    DOTNET_NOLOGO: '1',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    POWERSHELL_TELEMETRY_OPTOUT: '1',
    POWERSHELL_UPDATECHECK: 'Off',
    ...more,
  };
}
