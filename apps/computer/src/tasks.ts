import path from 'node:path';
import { AppError, isAppError, truncate } from '@jarvis/shared';
import type { ComputerTaskResult, ComputerWork, FileChange } from '@jarvis/types';
import { runClaude, type ClaudeRun } from './claude';
import { isInside, type Folders } from './folders';
import { concernsIn } from './hook';
import type { Log } from './log';
import type { Policy } from './policy';
import { explain, invalid, refused } from './problems';
import { claudeCommand, claudeVariables } from './programs';
import { Reporter, type Deliver } from './reporter';
import type { SecretFiles } from './secret-files';
import { findShell, runCommand } from './shell';
import type { Snapshots } from './snapshots';
import { outgoing } from './text-files';

const HEAD = 6_000;
const TAIL = 24_000;
/** Tasks remembered, not to start one twice. */
const KNOWN = 500;

/** The beginning and the end of a long text: an error is nearly always in one of the two. */
export class Excerpt {
  private head = '';
  private tail = '';
  private skipped = 0;

  add(text: string): void {
    const room = HEAD - this.head.length;
    this.head += text.slice(0, room);
    this.tail += text.slice(room);
    if (this.tail.length > TAIL * 2) this.cut();
  }

  private cut(): void {
    const extra = this.tail.length - TAIL;
    if (extra <= 0) return;
    this.skipped += extra;
    this.tail = this.tail.slice(extra);
  }

  toString(): string {
    this.cut();
    const gap = this.skipped > 0 ? `\n[… ${this.skipped} caratteri omessi …]\n` : '';
    return `${this.head}${gap}${this.tail}`;
  }
}

interface Job {
  id: string;
  work: ComputerWork;
  /** Where it works, without links along the way. */
  folder: string;
  controller: AbortController;
  reporter: Reporter;
}
interface Outcome {
  result: ComputerTaskResult | null;
  /** Why it did not get to the end. */
  error: unknown;
}

export interface TasksOptions {
  policy: () => Policy;
  folders: Folders;
  secrets: SecretFiles;
  snapshots: Snapshots;
  /** Where commands are written for the time they take. */
  scripts: string;
  home: string;
  hook: ClaudeRun['hook'];
  deliver: Deliver;
  /** Ends what tasks have left running, when none is at work any more. */
  tidy: () => Promise<void>;
  log: Log;
  pace?: number;
  minuteMs?: number;
}

const NOTHING = { exitCode: null, changes: [], undoable: false, session: null, refused: [] };
const changesFiles = ({ work }: Job) => work.kind === 'code' && !work.readOnly;

/** The work that takes time: some at once, the rest in turn, each with its own time and its own stop. */
export class Tasks {
  private readonly jobs = new Map<string, Job>();
  private readonly known = new Set<string>();
  private readonly active = new Set<Job>();
  private queue: Job[] = [];
  /** Looked at one at a time: who arrives first works first. */
  private arrivals = Promise.resolve();
  private readonly gone = new AbortController();

  constructor(private readonly options: TasksOptions) {}

  /** Those whose end the server does not know yet. */
  get running(): string[] {
    return [...this.jobs.keys()];
  }

  start(id: string, work: ComputerWork): void {
    if (this.known.has(id)) return;
    this.known.add(id);
    if (this.known.size > KNOWN) this.known.delete([...this.known][0] as string);
    const controller = new AbortController();
    const reporter = new Reporter(
      id,
      this.options.deliver,
      () => this.stop(id),
      this.gone.signal,
      this.options.pace,
    );
    const job: Job = { id, work, folder: '', controller, reporter };
    this.jobs.set(id, job);
    void reporter.done.then(() => this.jobs.delete(id));
    this.arrivals = this.arrivals.then(() => this.accept(job));
  }

  stop(id: string): void {
    this.jobs.get(id)?.controller.abort(new AppError('cancelled', 'Fermato'));
  }

  stopAll(): number {
    const stopped = [...this.jobs.values()].filter((job) => !job.controller.signal.aborted);
    for (const { id } of stopped) this.stop(id);
    if (this.active.size === 0) void this.options.tidy();
    return stopped.length;
  }

  /** Nobody is left to tell: everything ends. */
  close(): void {
    this.stopAll();
    this.gone.abort();
  }

  /** Puts back what a task had changed, if nobody is working on the same files. */
  async undo(id: string): Promise<{ restored: string[] }> {
    const { snapshots } = this.options;
    const folder = await snapshots.folderOf(id);
    if ([...this.active].some((job) => changesFiles(job) && overlap(job.folder, folder))) {
      throw invalid('Su quella cartella c’è un lavoro in corso: aspetta che finisca, o fermalo');
    }
    return { restored: await snapshots.undo(id) };
  }

  // One task ----------------------------------------------------------------------------------------

  private async accept(job: Job): Promise<void> {
    try {
      job.folder = await this.check(job.work);
    } catch (error) {
      this.end(job, { result: null, error });
      return;
    }
    this.queue.push(job);
    this.advance();
    if (this.queue.includes(job)) {
      job.reporter.tell('Aspetta che finisca un altro lavoro');
      job.controller.signal.addEventListener('abort', () => this.advance(), { once: true });
    }
  }

  /** What this computer allows, whatever the server says. */
  private async check(work: ComputerWork): Promise<string> {
    const { policy, folders, secrets } = this.options;
    const { operations } = policy();
    if (work.kind === 'code') {
      if (!operations.claude) throw refused('Su questo computer Claude Code è spento');
      return (await folders.resolve(work.folder, work.readOnly ? 'read' : 'write')).path;
    }
    if (!operations.commands) throw refused('Su questo computer i comandi sono spenti');
    const { path: folder } = await folders.resolve(work.folder, 'write');
    const concerns = concernsIn(work.command);
    if (concerns.includes('pubblica qualcosa') && !operations.push) {
      throw refused(
        'Su questo computer pubblicare è spento. Si accende da un terminale di amministratore con "jarvis-computer allow push"',
      );
    }
    if (concerns.length > 0 && !work.confirmed) {
      throw refused(`Questo comando chiede prima il tuo sì: ${concerns.join(', ')}`);
    }
    const secret = secrets.named(work.command);
    if (secret) {
      throw refused(
        `${secret} serve a custodire chiavi o password: su questo computer nessun comando può nominarlo`,
      );
    }
    return folder;
  }

  /** Starts those whose turn has come: never two that change the same files. */
  private advance(): void {
    let most = 1;
    try {
      most = this.options.policy().limits.tasks;
    } catch {
      // Each task will say what is wrong with the rules.
    }
    for (const job of [...this.queue]) {
      const stopped = job.controller.signal.aborted;
      const busy =
        this.active.size >= most ||
        (changesFiles(job) &&
          [...this.active].some(
            (other) => changesFiles(other) && overlap(other.folder, job.folder),
          ));
      if (busy && !stopped) continue;
      this.queue = this.queue.filter((waiting) => waiting !== job);
      if (stopped) {
        this.end(job, { result: null, error: job.controller.signal.reason });
        continue;
      }
      this.active.add(job);
      void this.carryOut(job);
    }
  }

  private async carryOut(job: Job): Promise<void> {
    const { work, controller, id } = job;
    const { log, policy, tidy } = this.options;
    let outcome: Outcome;
    let timer: NodeJS.Timeout | undefined;
    try {
      const minutes = Math.min(work.minutes, policy().limits.minutes);
      timer = setTimeout(
        () => controller.abort(new AppError('timeout', `Tempo scaduto: ${minutes} minuti`)),
        minutes * (this.options.minuteMs ?? 60_000),
      );
      log.write(`lavoro ${id} iniziato (${work.kind})`);
      outcome = await (work.kind === 'code' ? this.code(job, work) : this.command(job, work));
    } catch (error) {
      outcome = { result: null, error };
    }
    clearTimeout(timer);
    this.active.delete(job);
    this.end(job, outcome);
    this.advance();
    if (this.active.size === 0) await tidy();
  }

  private end({ id, reporter }: Job, { result, error }: Outcome): void {
    const stopped = isAppError(error) && error.code === 'cancelled';
    const status = error === null ? 'completed' : stopped ? 'stopped' : 'failed';
    this.options.log.write(`lavoro ${id} ${status}`);
    reporter.finish({
      status,
      result,
      error: error === null || stopped ? null : truncate(outgoing(explain(error)), 2_000),
    });
  }

  private async command(
    { folder, controller, reporter }: Job,
    { command }: Extract<ComputerWork, { kind: 'command' }>,
  ): Promise<Outcome> {
    const written = new Excerpt();
    reporter.tell(`Esegue ${truncate(command.replace(/\s+/g, ' '), 200)}`);
    const { exitCode, error } = await runCommand({
      shell: findShell(),
      command,
      folder,
      scripts: this.options.scripts,
      signal: controller.signal,
      onOutput: (text) => {
        written.add(text);
        reporter.write(text);
      },
    }).then(
      (code) => ({ exitCode: code, error: null }),
      (caught: unknown) => ({ exitCode: null, error: caught }),
    );
    return { result: { ...NOTHING, text: outgoing(written.toString()), exitCode }, error };
  }

  private async code(
    { id, folder, controller, reporter }: Job,
    work: Extract<ComputerWork, { kind: 'code' }>,
  ): Promise<Outcome> {
    const { policy, snapshots, scripts, home, hook } = this.options;
    const { signal } = controller;
    const command = claudeCommand(policy());
    if (!command) {
      throw invalid('Su questo computer Claude Code non c’è: si installa insieme a JARVIS');
    }
    const before = work.readOnly ? null : await this.photograph(folder, signal);
    let session = work.session;
    let text = '';
    let refusals: string[] = [];
    let error: unknown = null;
    try {
      const outcome = await runClaude({
        command,
        variables: claudeVariables(policy()),
        hook,
        home,
        folder,
        scripts,
        instructions: work.instructions,
        session,
        readOnly: work.readOnly,
        signal,
        onSession: (started) => (session = started),
        onOutput: (written) => reporter.write(written),
        onStep: (step) => reporter.tell(step),
      });
      ({ text, refused: refusals } = outcome);
    } catch (caught) {
      error = caught;
    }
    // Also what was stopped halfway can be put back.
    const after = before && (await this.photograph(folder));
    let changes: FileChange[] = [];
    let undoable = false;
    if (before && after) {
      try {
        changes = await snapshots.changes(folder, before, after);
        if (changes.length > 0) {
          await snapshots.remember(id, folder, before, after);
          undoable = true;
        }
      } catch {
        this.options.log.write(`lavoro ${id}: modifiche non registrate`);
      }
    }
    return {
      result: {
        text: truncate(outgoing(text), 60_000),
        exitCode: null,
        changes,
        undoable,
        session,
        refused: refusals.slice(0, 50).map((item) => truncate(outgoing(item), 2_000)),
      },
      error,
    };
  }

  /** Without it the work goes on all the same, but it cannot be undone. */
  private async photograph(folder: string, signal?: AbortSignal): Promise<string | null> {
    try {
      return await this.options.snapshots.take(folder, signal);
    } catch (error) {
      signal?.throwIfAborted();
      this.options.log.write(
        `copia di sicurezza non riuscita: ${isAppError(error) ? error.code : 'errore'}`,
      );
      return null;
    }
  }
}

const overlap = (one: string, other: string) => isInside(one, other) || isInside(other, one);

export const scriptsOf = (state: string) => path.join(state, 'comandi');
