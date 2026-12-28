import type { RunChannel } from '@jarvis/agent-sdk';
import { AppError, sleep, truncate, type Clock } from '@jarvis/shared';
import {
  ComputerWorkSchema,
  type ComputerCommand,
  type ComputerTask,
  type ComputerTaskEvent,
  type ComputerTaskResult,
  type ComputerTaskStatus,
  type ComputerWork,
  type Page,
  type PageQuery,
  type TaskReport,
} from '@jarvis/types';
import type { EventBus } from '../../core/bus';
import type { UserEvents } from '../../core/events';
import type { JobQueue } from '../../core/jobs';
import { toJson, type Database, type Transaction } from '../../database/client';
import { decodeCursor, toPage } from '../../database/pagination';
import type { AuditLog } from '../../security/audit';
import type { ComputerRow, ComputerService } from './computer-service';

/** What is kept of what a task writes. */
const KEPT_OUTPUT = 60_000;
/** Enough of a result for a list: the rest is read by opening the task. */
const SHORT_TEXT = 600;
const MAX_ACTIVE = 6;
/** An open channel delivers a task at once. */
const RECEIVED_MS = 20_000;
/** A computer that has not come back after this long is not coming back for what it was doing. */
const LOST_MINUTES = 15;
const STOP_MS = 8_000;
const UNDO_MS = 120_000;
/** The longest that a task can last. */
export const LONGEST_TASK_MS = 4 * 3_600_000;
/** How long who asked is kept waiting. A step of a goal has nobody to keep waiting. */
const PATIENCE_MS: Record<RunChannel, number> = {
  chat: 25_000,
  voice: 8_000,
  background: LONGEST_TASK_MS,
  // Who is asked by another agent only looks: it starts nothing.
  consultation: 25_000,
};

export interface TaskRow {
  id: string;
  user_id: string;
  computer_id: string;
  computer_name: string;
  conversation_id: string | null;
  agent_id: string;
  title: string;
  work: ComputerWork;
  status: ComputerTaskStatus;
  step: string | null;
  output: string;
  reports: number;
  result: ComputerTaskResult | null;
  error: string | null;
  stop_requested: boolean;
  undone: boolean;
  follow_up: boolean;
  created_at: Date;
  finished_at: Date | null;
}

/** What those who follow a task hear, on every server. */
interface TaskNews {
  number: number;
  output: string;
  step: string | null;
  ended: boolean;
}

const SELECT = `select t.*, c.name as computer_name from computer_tasks t
  join computers c on c.id = t.computer_id`;
const newsOf = (id: string) => `computer-task:${id}`;
export const isActive = (task: Pick<TaskRow, 'status'>) =>
  task.status === 'queued' || task.status === 'running';

export function toTask(row: TaskRow, { full = false } = {}): ComputerTask {
  const { result } = row;
  return {
    id: row.id,
    computerId: row.computer_id,
    computerName: row.computer_name,
    kind: row.work.kind,
    title: row.title,
    folder: row.work.folder,
    status: row.status,
    step: row.step,
    result: result && !full ? { ...result, text: truncate(result.text, SHORT_TEXT) } : result,
    error: row.error,
    conversationId: row.conversation_id,
    undone: row.undone,
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}

export interface ComputerTasksOptions {
  db: Database;
  bus: EventBus;
  events: UserEvents;
  jobs: JobQueue;
  audit: AuditLog;
  computers: ComputerService;
  clock: Clock;
  receivedMs?: number;
  patienceMs?: Partial<Record<RunChannel, number>>;
}

/**
 * Work that takes time on a computer. It goes on by itself: the computer reports what it writes and
 * how it ended, and keeps the reports when it cannot reach the server.
 */
export class ComputerTasks {
  constructor(private readonly options: ComputerTasksOptions) {}

  // Starting and following ------------------------------------------------------------------------------

  /** Asked again for the same call, it finds the task that was already started. */
  async start(input: {
    computer: ComputerRow;
    work: ComputerWork;
    title: string;
    agentId: string;
    runId: string;
    callId: string;
    conversationId: string | null;
  }): Promise<TaskRow> {
    const { db, computers, events } = this.options;
    const { computer } = input;
    // The computer would ignore what it cannot read, and nobody would know why.
    const { success, data: work } = ComputerWorkSchema.safeParse(input.work);
    if (!success) {
      throw new AppError('validation_error', 'Indica una cartella e che cosa fare al suo interno');
    }
    const known = await db.query<TaskRow>(
      `update computer_tasks set follow_up = false where run_id = $1 and call_id = $2 returning *`,
      [input.runId, input.callId],
    );
    if (known.rows[0]) return { ...known.rows[0], computer_name: computer.name };
    await computers.assertOnline(computer);
    const { rows: active } = await db.query<{ count: number }>(
      `select count(*) as count from computer_tasks
       where computer_id = $1 and status in ('queued', 'running')`,
      [computer.id],
    );
    if ((active[0]?.count ?? 0) >= MAX_ACTIVE) {
      throw new AppError(
        'conflict',
        `Su «${computer.name}» ci sono già ${MAX_ACTIVE} lavori in corso: aspetta che ne finisca uno o fermane uno.`,
      );
    }
    const { rows } = await db.query<TaskRow>(
      `insert into computer_tasks (user_id, computer_id, conversation_id, agent_id, run_id, call_id,
         title, work)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
      [
        computer.user_id,
        computer.id,
        input.conversationId,
        input.agentId,
        input.runId,
        input.callId,
        input.title,
        toJson(work),
      ],
    );
    const task = { ...(rows[0] as TaskRow), computer_name: computer.name };
    await computers.tell(computer.id, { type: 'task', id: task.id, work });
    events.publish(task.user_id, { type: 'computer.task', task: toTask(task) });
    return task;
  }

  async find(userId: string, id: string): Promise<TaskRow | null> {
    const { rows } = await this.options.db.query<TaskRow>(
      `${SELECT} where t.user_id = $1 and t.id = $2`,
      [userId, id],
    );
    return rows[0] ?? null;
  }

  async get(userId: string, id: string): Promise<TaskRow> {
    const task = await this.find(userId, id);
    if (!task) throw new AppError('not_found', 'Lavoro non trovato');
    return task;
  }

  async list(userId: string, query: PageQuery & { active?: boolean }): Promise<Page<ComputerTask>> {
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.options.db.query<TaskRow>(
      `${SELECT} where t.user_id = $1
         and ($2::timestamptz is null or (t.created_at, t.id) < ($2, $3::uuid))
         and (not $4::boolean or t.status in ('queued', 'running'))
       order by t.created_at desc, t.id desc limit $5`,
      [userId, cursor?.at ?? null, cursor?.id ?? null, query.active ?? false, query.limit + 1],
    );
    return toPage(
      rows,
      query.limit,
      (row) => toTask(row),
      (row) => ({ at: row.created_at, id: row.id }),
    );
  }

  patience(channel: RunChannel): number {
    return this.options.patienceMs?.[channel] ?? PATIENCE_MS[channel];
  }

  /**
   * Waits for the end of a task, but no longer than `ms`. Returns it as it is then. A task that the
   * computer has never taken fails here, so that nobody waits for what will not happen.
   */
  async wait(task: TaskRow, ms: number, signal: AbortSignal): Promise<TaskRow> {
    const { bus } = this.options;
    const started = Date.now();
    let ended = false;
    let wake: () => void = () => undefined;
    const unsubscribe = await bus.subscribe(newsOf(task.id), (text) => {
      if (!(JSON.parse(text) as TaskNews).ended) return;
      ended = true;
      wake();
    });
    try {
      for (;;) {
        signal.throwIfAborted();
        ended = false;
        const current = await this.get(task.user_id, task.id);
        const spent = Date.now() - started;
        if (!isActive(current) || spent >= ms) return current;
        const receivedMs = this.options.receivedMs ?? RECEIVED_MS;
        if (current.status === 'queued' && spent >= receivedMs) {
          await this.close(current, 'failed', 'Il computer non ha iniziato il lavoro: riprova.');
          continue;
        }
        const pause = new AbortController();
        wake = () => pause.abort();
        if (ended) continue;
        signal.addEventListener('abort', wake, { once: true });
        // The news may get lost: from time to time it looks by itself.
        const next = current.status === 'queued' ? 1_000 : 10_000;
        await sleep(Math.min(ms - spent, next), pause.signal).catch(() => undefined);
        signal.removeEventListener('abort', wake);
      }
    } finally {
      unsubscribe();
    }
  }

  /** From now on the conversation is told when it ends. Null if it has just ended. */
  async askFollowUp(task: TaskRow): Promise<TaskRow | null> {
    const { rowCount } = await this.options.db.query(
      `update computer_tasks set follow_up = true
       where id = $1 and status in ('queued', 'running')`,
      [task.id],
    );
    return rowCount > 0 ? task : null;
  }

  /** True once: whoever gets it tells the conversation. */
  async takeFollowUp(tx: Transaction, taskId: string): Promise<boolean> {
    const { rowCount } = await tx.query(
      'update computer_tasks set follow_up = false where id = $1 and follow_up',
      [taskId],
    );
    return rowCount > 0;
  }

  /**
   * Whoever was waiting has gone. If the person has stopped the answer, the work stops with it.
   * Otherwise it goes on: an answer or a step that starts again finds it, and a call is told later.
   */
  async release(task: TaskRow, runId: string, channel: RunChannel): Promise<void> {
    const { rows } = await this.options.db.query<{ cancelled: boolean }>(
      `select cancel_requested or status = 'cancelled' as cancelled from agent_runs where id = $1`,
      [runId],
    );
    if (rows[0]?.cancelled ?? true) await this.stop(task.user_id, task.id);
    else if (channel === 'voice') await this.askFollowUp(task);
  }

  /** Sends how a task is, what it has written so far and then, if wanted, what it goes on writing. */
  async watch(
    userId: string,
    id: string,
    send: (event: ComputerTaskEvent) => void,
    { live, signal }: { live: boolean; signal: AbortSignal },
  ): Promise<void> {
    const queue: TaskNews[] = [];
    let wake: () => void = () => undefined;
    const unsubscribe = await this.options.bus.subscribe(newsOf(id), (text) => {
      queue.push(JSON.parse(text) as TaskNews);
      wake();
    });
    const onAbort = () => wake();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const task = await this.get(userId, id);
      send({ type: 'task', task: toTask(task, { full: true }), output: task.output });
      if (!live || !isActive(task)) return;
      let next = task.reports;
      while (!signal.aborted) {
        const news = queue.shift();
        if (!news) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            if (queue.length > 0 || signal.aborted) resolve();
          });
          continue;
        }
        if (news.ended) {
          const ended = await this.get(userId, id);
          send({ type: 'task', task: toTask(ended, { full: true }), output: ended.output });
          return;
        }
        // Published between the subscription and the reading: already in what has been sent.
        if (news.number < next) continue;
        next = news.number + 1;
        if (news.output) send({ type: 'output', text: news.output });
        if (news.step) send({ type: 'step', step: news.step });
      }
    } finally {
      unsubscribe();
      signal.removeEventListener('abort', onAbort);
    }
  }

  // Stopping -------------------------------------------------------------------------------------------

  /** Asks the computer to stop. If it cannot hear, it will find the task closed when it returns. */
  async stop(userId: string, id: string): Promise<TaskRow> {
    const { db, computers } = this.options;
    const task = await this.get(userId, id);
    if (!isActive(task)) return task;
    await db.query('update computer_tasks set stop_requested = true where id = $1', [id]);
    if (await computers.isOnline(task.computer_id)) {
      await computers.tell(task.computer_id, { type: 'stop', id });
      const ended = await this.wait(task, STOP_MS, new AbortController().signal);
      if (!isActive(ended)) return ended;
    }
    await this.close(task, 'stopped', 'Fermato senza una risposta dal computer.');
    return this.get(userId, id);
  }

  async stopAll(userId: string, by: 'user' | 'agent' = 'user'): Promise<number> {
    const { db, computers, audit } = this.options;
    // Whoever stops everything does not want to hear about each thing that has stopped.
    const { rows } = await db.query<{ id: string }>(
      `update computer_tasks set follow_up = false
       where user_id = $1 and status in ('queued', 'running') returning id`,
      [userId],
    );
    // Also to what the server might not know about.
    const online = (await computers.list(userId)).filter((computer) => computer.online);
    for (const { id } of online) await computers.tell(id, { type: 'stop_all' });
    if (rows.length === 0 && online.length === 0) return 0;
    await Promise.all(rows.map(({ id }) => this.stop(userId, id)));
    await audit.record({
      userId,
      actor: by,
      action: 'computer.stopped',
      metadata: { tasks: rows.length },
    });
    return rows.length;
  }

  // What the computer says ------------------------------------------------------------------------------

  /** Compares what the server believes with what the computer is really doing, when it connects. */
  async reconcile(
    computer: ComputerRow,
    running: readonly string[],
    send: (command: ComputerCommand) => void,
  ): Promise<void> {
    const { rows } = await this.options.db.query<TaskRow>(
      `${SELECT} where t.computer_id = $1 and (t.status in ('queued', 'running') or t.id = any($2::uuid[]))`,
      [computer.id, [...running]],
    );
    const there = new Set(running);
    for (const task of rows) {
      if (there.has(task.id)) {
        if (!isActive(task) || task.stop_requested) send({ type: 'stop', id: task.id });
      } else if (task.status === 'queued' && !task.stop_requested) {
        // It was sent while the channel was falling.
        send({ type: 'task', id: task.id, work: task.work });
      } else {
        await this.close(
          task,
          task.stop_requested ? 'stopped' : 'failed',
          'Il lavoro si è interrotto: il computer o il programma JARVIS si è riavviato.',
        );
      }
    }
    for (const id of running) {
      if (!rows.some((task) => task.id === id)) send({ type: 'stop', id });
    }
  }

  async report(
    computer: ComputerRow,
    id: string,
    report: TaskReport,
  ): Promise<{ next: number; stop: boolean }> {
    const { db, bus, events, clock } = this.options;
    const { number, output, step, end } = report;
    const { rows } = await db.query<TaskRow>(
      'select * from computer_tasks where id = $1 and computer_id = $2',
      [id, computer.id],
    );
    const known = rows[0];
    if (!known) return { next: number + 1, stop: true };
    if (known.reports !== number || !isActive(known)) {
      return { next: known.reports, stop: !isActive(known) || known.stop_requested };
    }
    const task = { ...known, computer_name: computer.name };
    if (end) {
      await this.close(task, end.status, end.error, end.result, report);
      return { next: number + 1, stop: false };
    }
    const { rows: saved } = await db.query<TaskRow>(
      `update computer_tasks set status = 'running', step = coalesce($3, step),
         output = right(output || $4, ${KEPT_OUTPUT}), reports = reports + 1, reported_at = $5
       where id = $1 and reports = $2 and status in ('queued', 'running') returning *`,
      [id, number, step, output, clock()],
    );
    // Somebody else has changed it at the same moment: the computer asks again.
    if (!saved[0]) return { next: number, stop: false };
    const current = { ...saved[0], computer_name: computer.name };
    await bus.publish(newsOf(id), JSON.stringify({ number, output, step, ended: false }));
    if (number === 0 || step) {
      events.publish(current.user_id, { type: 'computer.task', task: toTask(current) });
    }
    return { next: number + 1, stop: current.stop_requested };
  }

  /** The state in which a task remains. Only the first one that arrives counts. */
  private async close(
    task: TaskRow,
    status: 'completed' | 'failed' | 'stopped',
    error: string | null,
    result: ComputerTaskResult | null = null,
    last: TaskReport | null = null,
  ): Promise<void> {
    const { db, bus, events, jobs, audit, clock } = this.options;
    const closed = await db.transaction(async (tx) => {
      const { rows } = await tx.query<TaskRow>(
        `update computer_tasks set status = $2, error = $3, result = $4, finished_at = $5,
           output = right(output || $6, ${KEPT_OUTPUT}), reports = reports + $7
         where id = $1 and status in ('queued', 'running') returning *`,
        [
          task.id,
          status,
          error,
          result && toJson(result),
          clock(),
          last?.output ?? '',
          last ? 1 : 0,
        ],
      );
      const row = rows[0];
      if (!row) return null;
      if (row.follow_up) {
        await jobs.enqueue(tx, 'computer.follow_up', { taskId: row.id, attempt: 0 });
      }
      await audit.record(
        {
          userId: row.user_id,
          actor: 'agent',
          action: `computer.${row.work.kind}`,
          target: row.title,
          outcome: status === 'completed' ? 'success' : 'failure',
          metadata: {
            computer: task.computer_name,
            agent: row.agent_id,
            status,
            exitCode: result?.exitCode ?? null,
            changedFiles: result?.changes.length ?? 0,
          },
        },
        tx,
      );
      return { ...row, computer_name: task.computer_name };
    });
    if (!closed) return;
    const news: TaskNews = { number: closed.reports, output: '', step: null, ended: true };
    await bus.publish(newsOf(task.id), JSON.stringify(news));
    events.publish(closed.user_id, { type: 'computer.task', task: toTask(closed) });
  }

  /** Closes what a computer that has gone away will never finish. */
  async expire(): Promise<void> {
    const { db, computers, clock } = this.options;
    const { rows } = await db.query<TaskRow>(
      `${SELECT} where t.status in ('queued', 'running') and t.reported_at < $1`,
      [new Date(clock().getTime() - LOST_MINUTES * 60_000)],
    );
    for (const task of rows) {
      if (await computers.isOnline(task.computer_id)) continue;
      await this.close(task, 'failed', 'Il computer si è scollegato e non è tornato.');
    }
  }

  // Going back --------------------------------------------------------------------------------------------

  /** Puts the files back as they were before a task. */
  async undo(
    userId: string,
    id: string,
    { by = 'user', signal }: { by?: 'user' | 'agent'; signal?: AbortSignal } = {},
  ): Promise<{ restored: string[] }> {
    const { db, computers, audit, events } = this.options;
    const task = await this.get(userId, id);
    if (isActive(task)) {
      throw new AppError('conflict', 'Il lavoro è ancora in corso: fermalo prima');
    }
    if (task.undone) throw new AppError('conflict', 'Le modifiche sono già state annullate');
    if (!task.result?.undoable) {
      throw new AppError('conflict', 'Questo lavoro non ha modifiche che si possano annullare');
    }
    const computer = await computers.get(userId, task.computer_id);
    const { restored } = await computers.request(
      computer,
      'undo',
      { taskId: id },
      { ...(signal ? { signal } : {}), timeoutMs: UNDO_MS },
    );
    await db.query('update computer_tasks set undone = true where id = $1', [id]);
    await audit.record({
      userId,
      actor: by,
      action: 'computer.undone',
      target: task.title,
      metadata: { computer: computer.name, files: restored.length },
    });
    events.publish(userId, { type: 'computer.task', task: toTask({ ...task, undone: true }) });
    return { restored };
  }
}
