import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Semaphore, type Logger } from '@jarvis/shared';
import { newMarker, type AskClaude, type ClaudeCall } from '../claude/model';
import { cancelled } from './failures';
import { Session, type Block, type Limits } from './session';

/** How many answers are written together: each one is a program that runs. */
const AT_ONCE = 4;
/** How long a conversation waits for what a tool has found, and how many of them. */
const KEPT_MS = 3 * 60_000;
const MOST_KEPT = 3;
/** How long a program that has already started waits for a question. */
const READY_MS = 10 * 60_000;
/** What an interrupted server has left behind. */
const OLD_MS = 24 * 60 * 60_000;
/** Claude keeps the instructions in its cache for an hour, as long as they do not change. */
const MARKER_MS = 60 * 60_000;

/** The same mark for a while. Those who write the texts of others never see it. */
export function lastingMarker(lifeMs = MARKER_MS, now = Date.now): () => string {
  let marker = newMarker();
  let made = now();
  return () => {
    if (now() - made > lifeMs) {
      marker = newMarker();
      made = now();
    }
    return marker;
  };
}

/** What Claude Code needs to work and to reach its servers. The secrets of this server stay here. */
const PASSED = new RegExp(
  `^(?:${[
    'path|pathext|comspec|systemroot|systemdrive|windir|os|processor_\\w+|number_of_processors',
    'temp|tmp|tmpdir|home|homedrive|homepath|userprofile|username|user|appdata|localappdata',
    'programdata|programfiles.*|commonprogramfiles.*|lang|lc_\\w+|tz',
    'https?_proxy|all_proxy|no_proxy|node_extra_ca_certs|ssl_cert_\\w+',
    'claude_config_dir|claude_code_oauth_token|claude_code_git_bash_path',
  ].join('|')})$`,
  'i',
);

export function claudeEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.entries(source).filter(([name]) => PASSED.test(name))),
    // It is installed and updated by whoever takes care of this computer.
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_MAX_RETRIES: '1',
  };
}

const wrap = (who: 'utente' | 'jarvis' | 'adesso', marker: string, text: string) =>
  `<${who}-${marker}>\n${text}\n</${who}-${marker}>`;

const describeParts = (marker: string) =>
  `Come leggere ciò che ricevi: quando ha più parti, ognuna sta fra due segni scritti dal sistema. utente-${marker} è ciò che ha scritto l'utente, jarvis-${marker} ciò che gli hai già risposto tu, adesso-${marker} ciò che vale in questo momento. Rispondi all'ultima richiesta con il solo testo della risposta: non scrivere mai questi segni e non nominarli.`;

/** The whole conversation in one message: Claude Code takes only those of the person. */
function contentOf(call: ClaudeCall): Block[] {
  const { turns, context, marker, photos } = call;
  const isResult = ({ content }: (typeof turns)[number]) => content.startsWith(`<result-${marker}`);
  const parts =
    turns.length === 1 && !context
      ? turns.map(({ content }) => content)
      : turns.map((turn) => {
          if (isResult(turn)) return turn.content;
          return wrap(turn.role === 'user' ? 'utente' : 'jarvis', marker, turn.content);
        });
  if (context) {
    const request = turns.findLastIndex((turn) => turn.role === 'user' && !isResult(turn));
    parts.splice(Math.max(0, request), 0, wrap('adesso', marker, context));
  }
  return [
    ...parts.map((text): Block => ({ type: 'text', text })),
    ...photos.map(({ type, data }): Block => ({
      type: 'image',
      source: {
        type: 'base64',
        media_type: type,
        data: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64'),
      },
    })),
  ];
}

/** Only what an open conversation does not know yet. */
function freshContent({ turns, context, marker }: ClaudeCall, fresh: number, known: string) {
  const parts = turns.slice(-fresh).map(({ content }) => content);
  if (context !== known) parts.unshift(wrap('adesso', marker, context));
  return parts.map((text): Block => ({ type: 'text', text }));
}

export interface ClaudeCodeOptions {
  /** How it is started: the program, and what comes before its options. */
  command: readonly string[];
  /** A folder only for this, that nobody else can read. */
  folder: string;
  /** The names Claude Code gives to the models. Null is the one it chooses for the plan. */
  models: Record<ClaudeCall['tier'], string | null>;
  logger: Logger;
  env?: NodeJS.ProcessEnv;
  silenceMs?: number;
}

/** How much of the plan of the person has been used, as told together with the last answer. */
export interface PlanUse {
  fiveHours: { used: number; resetsAt: Date } | null;
  week: { used: number; resetsAt: Date } | null;
}

interface Waiting {
  session: Session;
  /** What it was started with: another question can use it only if it needs the same. */
  kind: string;
  timer: NodeJS.Timeout;
}

/**
 * Claude with the plan of the person this server belongs to, through the Claude Code of this computer:
 * the program of Anthropic as it is, where the person has signed in by themselves. It has no tools, so
 * what Claude writes is only text: the actions are up to the server.
 */
export class ClaudeCode {
  /** How much of the plan was used at the last answer. */
  planUse: PlanUse | null = null;
  private readonly slots = new Semaphore(AT_ONCE);
  private readonly sessions = new Set<Session>();
  /** Conversations waiting for the result of a tool, from the one that has waited longest. */
  private readonly open = new Map<string, Waiting>();
  /** The next question will probably be like the last: this program has already started for it. */
  private ready: Waiting | null = null;
  private folderReady: Promise<void> | undefined;
  private stopped = false;

  constructor(private readonly options: ClaudeCodeOptions) {}

  readonly ask: AskClaude = (call, options = {}) =>
    this.slots.run(async () => {
      if (options.signal?.aborted || this.stopped) throw cancelled();
      const kind = this.kindOf(call);
      const left = call.after && this.open.get(call.after.session);
      const open = this.take(left, kind);
      // Nobody else will go on with it.
      if (left && !open) left.session.close();
      const session = open ?? this.take(this.ready, kind) ?? (await this.start(call));
      const content =
        open && call.after ? freshContent(call, call.after.fresh, open.context) : contentOf(call);
      try {
        const answer = await session.ask(content, options);
        session.context = call.context;
        const { text, sources } = answer;
        const goesOn = call.goesOnWith !== undefined && text.includes(call.goesOnWith);
        if (goesOn) this.keep(session, kind);
        else {
          session.close();
          if (call.goesOnWith !== undefined) void this.prepare(call, kind);
        }
        // First the pages the answer speaks of.
        const cited = ({ url }: (typeof sources)[number]) => text.includes(url);
        return {
          ...answer,
          sources: [...sources.filter(cited), ...sources.filter((source) => !cited(source))],
          ...(goesOn ? { session: session.id } : {}),
        };
      } catch (error) {
        session.close();
        throw error;
      }
    });

  close(): void {
    this.stopped = true;
    for (const session of this.sessions) session.close();
  }

  private kindOf(call: ClaudeCall): string {
    return JSON.stringify([call.tier, call.effort, call.webSearch, this.instructionsOf(call)]);
  }

  private instructionsOf({ instructions, context, turns, marker }: ClaudeCall): string {
    return context || turns.length > 1
      ? `${instructions}\n\n${describeParts(marker)}`
      : instructions;
  }

  private take(waiting: Waiting | null | undefined, kind: string): Session | undefined {
    if (waiting?.kind !== kind) return undefined;
    clearTimeout(waiting.timer);
    if (this.ready === waiting) this.ready = null;
    this.open.delete(waiting.session.id);
    return waiting.session;
  }

  private wait(session: Session, kind: string, ms: number): Waiting {
    const timer = setTimeout(() => session.close(), ms);
    timer.unref();
    return { session, kind, timer };
  }

  private keep(session: Session, kind: string): void {
    if (session.closed) return;
    this.open.set(session.id, this.wait(session, kind, KEPT_MS));
    const [oldest] = this.open.values();
    if (oldest && this.open.size > MOST_KEPT) oldest.session.close();
  }

  private async prepare(call: ClaudeCall, kind: string): Promise<void> {
    if (this.stopped || (this.ready?.kind === kind && !this.ready.session.closed)) return;
    try {
      const session = await this.start(call);
      this.ready?.session.close();
      this.ready = this.wait(session, kind, READY_MS);
    } catch (error) {
      this.options.logger.warn({ err: error }, 'Claude Code could not be prepared');
    }
  }

  private async start(call: ClaudeCall): Promise<Session> {
    const { command, folder, models, logger, env = claudeEnvironment(process.env) } = this.options;
    await (this.folderReady ??= this.prepareFolder().catch((error: unknown) => {
      // The next question tries again.
      this.folderReady = undefined;
      throw error;
    }));
    // Too long for a command line, that everybody on this computer could read besides.
    const file = path.join(folder, `${randomUUID()}.md`);
    await writeFile(file, this.instructionsOf(call), { mode: 0o600 });
    const [program = '', ...before] = command;
    const model = models[call.tier];
    if (this.stopped) throw cancelled();
    const session = new Session({
      program,
      args: [
        ...before,
        '-p',
        '--input-format=stream-json',
        '--output-format=stream-json',
        '--verbose',
        '--include-partial-messages',
        '--permission-mode=dontAsk',
        '--permission-prompts=none',
        `--tools=${call.webSearch ? 'WebSearch' : ''}`,
        ...(call.webSearch ? ['--allowedTools=WebSearch'] : []),
        // Nothing of what the person has set for their own use of Claude Code.
        '--setting-sources=',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--no-session-persistence',
        `--system-prompt-file=${file}`,
        `--effort=${call.effort}`,
        ...(model ? [`--model=${model}`] : []),
      ],
      folder,
      env,
      logger,
      silenceMs: this.options.silenceMs,
      onLimits: (limits) => this.noteLimits(limits),
      onEnd: () => {
        this.sessions.delete(session);
        this.open.delete(session.id);
        if (this.ready?.session === session) this.ready = null;
        void rm(file, { force: true }).catch(() => undefined);
      },
    });
    this.sessions.add(session);
    return session;
  }

  private noteLimits({ unifiedWindows: windows }: Limits): void {
    if (!windows) return;
    const read = (window: typeof windows.five_hour) =>
      window ? { used: window.utilization, resetsAt: new Date(window.resetsAt * 1_000) } : null;
    this.planUse = { fiveHours: read(windows.five_hour), week: read(windows.seven_day) };
  }

  private async prepareFolder(): Promise<void> {
    const { folder } = this.options;
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const old = Date.now() - OLD_MS;
    for (const name of await readdir(folder)) {
      if (!name.endsWith('.md')) continue;
      const file = path.join(folder, name);
      // A server that is closing may be taking its own away right now.
      const kept = await stat(file).catch(() => null);
      if (kept && kept.mtimeMs < old) await rm(file, { force: true });
    }
  }
}
