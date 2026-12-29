import { randomUUID } from 'node:crypto';
import { AppError, backoffDelay, isAppError, truncate, type Logger } from '@jarvis/shared';
import { toJson, type Database, type Queryable, type Transaction } from '../database/client';
import type { EventBus } from './bus';
import type { Metrics } from './metrics';

/** Every kind of background work and its payload. */
export interface JobPayloads {
  'run.execute': { runId: string };
  'goal.plan': { goalId: string };
  'goal.advance': { goalId: string };
  'goal.verify': { stepId: string; runId: string };
  'goal.finish': { goalId: string };
  'automation.fire': { automationRunId: string };
  'conversation.maintain': { conversationId: string };
  'document.process': { documentId: string };
  'push.send': { notificationId: string };
  'voice.hang_up': { callId: string };
  'computer.follow_up': { taskId: string; attempt: number };
}
export type JobType = keyof JobPayloads;

/**
 * Someone is waiting for `interactive` jobs, so other work must never delay them. `documents` are
 * apart because reading one takes memory and processor, while the rest mostly waits for the AI.
 */
export type QueueName = 'interactive' | 'background' | 'documents';

/** How many jobs of each queue one process carries on together. */
const CONCURRENCY: Record<QueueName, number> = { interactive: 200, background: 24, documents: 2 };

const QUEUE_OF: Record<JobType, QueueName> = {
  'run.execute': 'interactive',
  'goal.plan': 'background',
  'goal.advance': 'interactive',
  'goal.verify': 'background',
  'goal.finish': 'background',
  'automation.fire': 'interactive',
  'conversation.maintain': 'background',
  'document.process': 'documents',
  'push.send': 'interactive',
  'voice.hang_up': 'interactive',
  'computer.follow_up': 'interactive',
};

/** Where the processes tell each other that there is new work. */
const CHANNEL = 'jobs';

export interface EnqueueOptions {
  runAt?: Date;
  /** Skips the job when another one with the same key is still waiting to start. */
  dedupeKey?: string;
  maxAttempts?: number;
}

export interface JobContext {
  signal: AbortSignal;
  attempt: number;
  lastAttempt: boolean;
}

export interface JobHandler<T extends JobType> {
  run(payload: JobPayloads[T], context: JobContext): Promise<void>;
  /** Called once when the job is abandoned, to leave the data in a final state. */
  onDead?(payload: JobPayloads[T], error: AppError): Promise<void>;
}

interface JobRow {
  id: number;
  type: JobType;
  payload: never;
  attempts: number;
  max_attempts: number;
}

export interface JobQueueOptions {
  db: Database;
  bus: EventBus;
  logger: Logger;
  metrics: Metrics;
  concurrency?: Record<QueueName, number>;
  pollMs?: number;
  leaseMs?: number;
  retryBaseMs?: number;
  /**
   * False where whoever is looking pays for every attempt, and is there to ask for another one. A job
   * that was only interrupted is taken up again all the same.
   */
  repeatFailures?: boolean;
}

/**
 * Durable queue on PostgreSQL. A job is written in the same transaction as the data it refers to, so
 * neither can exist without the other. Delivery is at least once: a job whose worker dies is taken
 * over when its lease expires, so handlers must be safe to repeat.
 */
export class JobQueue {
  private readonly handlers = new Map<JobType, JobHandler<never>>();
  private readonly workerId = randomUUID();
  private readonly running = new Map<number, { queue: QueueName; done: Promise<void> }>();
  private readonly stopping = new AbortController();
  private readonly concurrency: Record<QueueName, number>;
  private readonly pollMs: number;
  private readonly leaseMs: number;
  private readonly retryBaseMs: number;
  private readonly repeatFailures: boolean;
  private timers: NodeJS.Timeout[] = [];
  private unsubscribe: Promise<() => void> | undefined;
  private started = false;
  private polling = false;
  private pollAgain = false;
  private lastPoll: Promise<void> = Promise.resolve();

  constructor(private readonly options: JobQueueOptions) {
    this.concurrency = options.concurrency ?? CONCURRENCY;
    this.pollMs = options.pollMs ?? 1_000;
    this.leaseMs = options.leaseMs ?? 60_000;
    this.retryBaseMs = options.retryBaseMs ?? 2_000;
    this.repeatFailures = options.repeatFailures ?? true;
  }

  register<T extends JobType>(type: T, handler: JobHandler<T>): void {
    this.handlers.set(type, handler);
  }

  async enqueue<T extends JobType>(
    db: Queryable | Transaction,
    type: T,
    payload: JobPayloads[T],
    options: EnqueueOptions = {},
  ): Promise<void> {
    await db.query(
      `insert into jobs (queue, type, payload, run_at, max_attempts, dedupe_key)
       values ($1, $2, $3, coalesce($4, now()), $5, $6)
       on conflict (dedupe_key) where state = 'queued' do nothing`,
      [
        QUEUE_OF[type],
        type,
        toJson(payload),
        options.runAt ?? null,
        options.maxAttempts ?? 5,
        options.dedupeKey ?? null,
      ],
    );
    if (options.runAt) return;
    if ('afterCommit' in db) db.afterCommit(() => this.announce());
    else this.announce();
  }

  /** The worker may be another process. If it misses the message, it finds the job at its next poll. */
  private announce(): void {
    this.options.bus.publish(CHANNEL, '').catch((error: unknown) => {
      this.options.logger.warn({ err: error }, 'new work could not be announced');
      this.wake();
    });
  }

  /** Starts looking for work now instead of at the next poll. */
  wake(): void {
    if (!this.started) return;
    if (this.polling) this.pollAgain = true;
    else this.lastPoll = this.poll();
  }

  /** What was being done when the only process that can work on it has died goes on at once. */
  async takeBack(): Promise<void> {
    await this.options.db.query(
      `update jobs set state = 'queued', locked_by = null, locked_until = null, dedupe_key = null
       where state = 'running'`,
    );
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.timers = [
      setInterval(() => this.wake(), this.pollMs),
      setInterval(() => void this.renewLeases(), this.leaseMs / 3),
    ];
    this.unsubscribe = this.options.bus.subscribe(CHANNEL, () => this.wake());
    this.unsubscribe.catch((error: unknown) => {
      this.options.logger.warn({ err: error }, 'new work will be found only by polling');
    });
    this.wake();
  }

  private async poll(): Promise<void> {
    this.polling = true;
    try {
      do {
        this.pollAgain = false;
        for (const queue of Object.keys(CONCURRENCY) as QueueName[]) {
          const busy = [...this.running.values()].filter((job) => job.queue === queue).length;
          const free = this.concurrency[queue] - busy;
          if (free <= 0) continue;
          for (const job of await this.claim(queue, free)) {
            const done = this.execute(job).finally(() => {
              this.running.delete(job.id);
              this.wake();
            });
            this.running.set(job.id, { queue, done });
          }
        }
      } while (this.pollAgain && this.started);
    } catch (error) {
      this.options.logger.error({ err: error }, 'job polling failed');
    } finally {
      this.polling = false;
    }
  }

  private async claim(queue: QueueName, limit: number): Promise<JobRow[]> {
    if (!this.started) return [];
    const { rows } = await this.options.db.query<JobRow>(
      `update jobs set state = 'running', attempts = attempts + 1, locked_by = $1,
         locked_until = now() + $2 * interval '1 millisecond'
       where id in (
         select id from jobs
         where queue = $3 and type = any($4::text[])
           and ((state = 'queued' and run_at <= now()) or (state = 'running' and locked_until < now()))
         order by run_at, id
         limit $5
         for update skip locked
       )
       returning id, type, payload, attempts, max_attempts`,
      [this.workerId, this.leaseMs, queue, [...this.handlers.keys()], limit],
    );
    return rows;
  }

  private async execute(job: JobRow): Promise<void> {
    const { db, logger, metrics } = this.options;
    const handler = this.handlers.get(job.type) as JobHandler<never>;
    const stopTimer = metrics.jobDuration.startTimer({ type: job.type });
    // A job taken over too many times has probably crashed the process every time.
    const lastAttempt = !this.repeatFailures || job.attempts >= job.max_attempts;
    try {
      if (job.attempts > job.max_attempts) {
        throw new AppError('internal_error', 'Il lavoro si è interrotto troppe volte', {
          retryable: false,
        });
      }
      await handler.run(job.payload, {
        signal: this.stopping.signal,
        attempt: job.attempts,
        lastAttempt,
      });
      await db.query('delete from jobs where id = $1 and locked_by = $2', [job.id, this.workerId]);
      stopTimer({ outcome: 'completed' });
    } catch (error) {
      if (this.stopping.signal.aborted) {
        // Interrupted by a shutdown: another worker continues right away.
        stopTimer({ outcome: 'released' });
        await this.release(job, 0, true).catch(() => undefined);
        return;
      }
      const known = isAppError(error);
      const retryable = known ? error.retryable : true;
      const retry = retryable && !lastAttempt;
      stopTimer({ outcome: retry ? 'retried' : 'dead' });
      logger[known ? 'warn' : 'error'](
        { err: error, job: job.id, type: job.type, attempt: job.attempts, retry },
        'job failed',
      );
      try {
        if (retry) {
          await this.release(
            job,
            backoffDelay(job.attempts, this.retryBaseMs, 300_000),
            false,
            error,
          );
          return;
        }
        await handler.onDead?.(
          job.payload,
          known
            ? error
            : new AppError('internal_error', 'Si è verificato un errore interno', { cause: error }),
        );
        await db.query(
          `update jobs set state = 'dead', locked_by = null, locked_until = null, last_error = $3
           where id = $1 and locked_by = $2`,
          [job.id, this.workerId, describe(error)],
        );
      } catch (secondError) {
        // The lease expires and the job is taken again.
        logger.error({ err: secondError, job: job.id }, 'job outcome could not be saved');
      }
    }
  }

  private async release(
    job: JobRow,
    delayMs: number,
    keepAttempt: boolean,
    error?: unknown,
  ): Promise<void> {
    await this.options.db.query(
      `update jobs set state = 'queued', locked_by = null, locked_until = null, dedupe_key = null,
         run_at = now() + $3 * interval '1 millisecond', attempts = attempts - $4, last_error = $5
       where id = $1 and locked_by = $2`,
      [job.id, this.workerId, delayMs, keepAttempt ? 1 : 0, error ? describe(error) : null],
    );
  }

  private async renewLeases(): Promise<void> {
    const ids = [...this.running.keys()];
    if (ids.length === 0) return;
    try {
      await this.options.db.query(
        `update jobs set locked_until = now() + $1 * interval '1 millisecond'
         where id = any($2::bigint[]) and locked_by = $3`,
        [this.leaseMs, ids, this.workerId],
      );
    } catch (error) {
      this.options.logger.warn({ err: error }, 'job leases not renewed');
    }
  }

  async countWaiting(): Promise<Record<QueueName, number>> {
    const { rows } = await this.options.db.query<{ queue: QueueName; count: number }>(
      `select queue, count(*) as count from jobs
       where state = 'queued' and run_at <= now() group by queue`,
    );
    const counts: Record<QueueName, number> = { interactive: 0, background: 0, documents: 0 };
    for (const row of rows) counts[row.queue] = row.count;
    return counts;
  }

  /** Resolves when no job is running, ready to run or about to be repeated. For tests. */
  async idle(timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const { rows } = await this.options.db.query<{ count: number }>(
        `select count(*) as count from jobs where state = 'queued'
           and (run_at <= now() or attempts > 0 and run_at <= now() + interval '1 second')`,
      );
      if (this.running.size === 0 && !this.polling && rows[0]?.count === 0) return;
      if (Date.now() > deadline) throw new Error('Jobs still running');
      this.wake();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  /** Stops taking jobs, waits for the running ones and hands the slow ones to other workers. */
  async stop(graceMs = 20_000): Promise<void> {
    this.started = false;
    for (const timer of this.timers) clearInterval(timer);
    this.unsubscribe?.then((unsubscribe) => unsubscribe()).catch(() => undefined);
    // It may be about to receive jobs that already belong to this worker.
    await this.lastPoll;
    const all = () => Promise.allSettled([...this.running.values()].map((job) => job.done));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      all(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, graceMs);
      }),
    ]);
    clearTimeout(timer);
    this.stopping.abort(new AppError('cancelled', 'Il server si sta riavviando'));
    await all();
  }
}

function describe(error: unknown): string {
  return truncate(error instanceof Error ? error.message : String(error), 1_000);
}
