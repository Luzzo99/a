import { AppError, silentLogger } from '@jarvis/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '../../src/core/bus';
import { JobQueue, type JobQueueOptions } from '../../src/core/jobs';
import { createMetrics } from '../../src/core/metrics';
import type { Database } from '../../src/database/client';
import { migrate } from '../../src/database/migrator';
import { eventually } from '../support/errors';
import { createTestDatabase } from '../support/harness';

let db: Database;
let drop: () => Promise<void>;
let queues: JobQueue[] = [];

beforeAll(async () => {
  ({ db, drop } = await createTestDatabase());
  await migrate(db, silentLogger);
});
afterAll(async () => {
  await db.close();
  await drop();
});
beforeEach(async () => {
  await db.query('delete from jobs');
});
afterEach(async () => {
  for (const queue of queues) await queue.stop(100);
  queues = [];
});

function newQueue(options: Partial<JobQueueOptions> = {}): JobQueue {
  const queue = new JobQueue({
    db,
    bus: new MemoryEventBus(silentLogger),
    logger: silentLogger,
    metrics: createMetrics(),
    pollMs: 20,
    retryBaseMs: 1,
    ...options,
  });
  queues.push(queue);
  return queue;
}

const rows = async () =>
  (
    await db.query<{ state: string; attempts: number; last_error: string | null }>(
      'select state, attempts, last_error from jobs order by id',
    )
  ).rows;

describe('job queue', () => {
  it('starts at once the work that another process has asked for', async () => {
    const bus = new MemoryEventBus(silentLogger);
    const [api, worker] = [newQueue({ bus }), newQueue({ bus, pollMs: 60_000 })];
    const seen: string[] = [];
    worker.register('push.send', {
      run: async ({ notificationId }) => void seen.push(notificationId),
    });
    worker.start();
    await worker.idle();
    await api.enqueue(db, 'push.send', { notificationId: 'a' });
    await eventually(() => expect(seen).toEqual(['a']));
    // And inside a transaction, only when it is confirmed.
    await db.transaction(async (tx) => {
      await api.enqueue(tx, 'push.send', { notificationId: 'b' });
      expect(seen).toEqual(['a']);
    });
    await eventually(() => expect(seen).toEqual(['a', 'b']));
  });

  it('runs a job once and forgets it', async () => {
    const queue = newQueue();
    const seen: string[] = [];
    queue.register('push.send', {
      run: async ({ notificationId }) => void seen.push(notificationId),
    });
    queue.start();
    await queue.enqueue(db, 'push.send', { notificationId: 'a' });
    await queue.idle();
    expect(seen).toEqual(['a']);
    expect(await rows()).toEqual([]);
  });

  it('starts a job only if the transaction that wrote it succeeds', async () => {
    const queue = newQueue({ pollMs: 60_000 });
    const seen: string[] = [];
    queue.register('push.send', {
      run: async ({ notificationId }) => void seen.push(notificationId),
    });
    queue.start();
    await db
      .transaction(async (tx) => {
        await queue.enqueue(tx, 'push.send', { notificationId: 'undone' });
        throw new Error('undo');
      })
      .catch(() => undefined);
    await db.transaction(async (tx) => {
      await queue.enqueue(tx, 'push.send', { notificationId: 'done' });
    });
    // No polling for a minute: the end of the transaction alone wakes the queue.
    await eventually(() => expect(seen).toEqual(['done']));
  });

  it('tries again after an unexpected error', async () => {
    const queue = newQueue();
    const attempts: [number, boolean][] = [];
    queue.register('push.send', {
      run: async (_payload, { attempt, lastAttempt }) => {
        attempts.push([attempt, lastAttempt]);
        if (attempt < 3) throw new Error('network');
      },
    });
    queue.start();
    await queue.enqueue(db, 'push.send', { notificationId: 'a' }, { maxAttempts: 3 });
    await eventually(() => expect(attempts).toHaveLength(3));
    await queue.idle();
    expect(attempts).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);
    expect(await rows()).toEqual([]);
  });

  it('gives up after the last attempt and says so once', async () => {
    const queue = newQueue();
    const dead: string[] = [];
    queue.register('push.send', {
      run: async () => {
        throw new Error('secret detail');
      },
      onDead: async (_payload, error) => void dead.push(`${error.code}: ${error.message}`),
    });
    queue.start();
    await queue.enqueue(db, 'push.send', { notificationId: 'a' }, { maxAttempts: 2 });
    await eventually(() => expect(dead).toHaveLength(1));
    await queue.idle();
    expect(dead).toEqual(['internal_error: Si è verificato un errore interno']);
    expect(await rows()).toEqual([{ state: 'dead', attempts: 2, last_error: 'secret detail' }]);
  });

  it('does not repeat what cannot succeed', async () => {
    const queue = newQueue();
    let runs = 0;
    const dead: string[] = [];
    queue.register('push.send', {
      run: async () => {
        runs += 1;
        throw new AppError('not_found', 'Non esiste più');
      },
      onDead: async (_payload, error) => void dead.push(error.message),
    });
    queue.start();
    await queue.enqueue(db, 'push.send', { notificationId: 'a' });
    await eventually(() => expect(dead).toEqual(['Non esiste più']));
    expect(runs).toBe(1);
  });

  it('leaves a failure to the person where every attempt is at their expense', async () => {
    const queue = newQueue({ repeatFailures: false });
    const attempts: [number, boolean][] = [];
    const dead: string[] = [];
    queue.register('push.send', {
      run: async (_payload, { attempt, lastAttempt }) => {
        attempts.push([attempt, lastAttempt]);
        throw new AppError('ai_unavailable', 'Non ha risposto');
      },
      onDead: async (_payload, error) => void dead.push(error.message),
    });
    queue.start();
    await queue.enqueue(db, 'push.send', { notificationId: 'a' }, { maxAttempts: 3 });
    await eventually(() => expect(dead).toEqual(['Non ha risposto']));
    await queue.idle();
    expect(attempts).toEqual([[1, true]]);
  });

  it('keeps one waiting job for each key', async () => {
    const queue = newQueue();
    const seen: string[] = [];
    queue.register('conversation.maintain', {
      run: async ({ conversationId }) => void seen.push(conversationId),
    });
    const add = () =>
      queue.enqueue(db, 'conversation.maintain', { conversationId: 'c' }, { dedupeKey: 'c' });
    await Promise.all([add(), add(), add()]);
    queue.start();
    await queue.idle();
    expect(seen).toEqual(['c']);
    await add();
    await queue.idle();
    expect(seen).toEqual(['c', 'c']);
  });

  it('waits for the time of a scheduled job', async () => {
    const queue = newQueue();
    const seen: number[] = [];
    queue.register('push.send', { run: async () => void seen.push(Date.now()) });
    queue.start();
    const runAt = new Date(Date.now() + 250);
    await queue.enqueue(db, 'push.send', { notificationId: 'a' }, { runAt });
    await queue.idle();
    expect(seen).toEqual([]);
    await eventually(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toBeGreaterThanOrEqual(runAt.getTime());
  });

  it('limits what runs together and never lets background work delay the user', async () => {
    const queue = newQueue({ concurrency: { interactive: 2, background: 2, documents: 2 } });
    const gate = Promise.withResolvers<void>();
    let working = 0;
    let peak = 0;
    queue.register('document.process', {
      run: async () => {
        working += 1;
        peak = Math.max(peak, working);
        await gate.promise;
        working -= 1;
      },
    });
    const answered: string[] = [];
    queue.register('run.execute', { run: async ({ runId }) => void answered.push(runId) });
    queue.start();
    for (let index = 0; index < 5; index += 1) {
      await queue.enqueue(db, 'document.process', { documentId: String(index) });
    }
    await eventually(() => expect(working).toBe(2));
    await queue.enqueue(db, 'run.execute', { runId: 'urgent' });
    await eventually(() => expect(answered).toEqual(['urgent']));
    gate.resolve();
    await queue.idle();
    expect(peak).toBe(2);
  });

  it('shares the work between servers without repeating any of it', async () => {
    const seen: string[] = [];
    const workers = [newQueue(), newQueue(), newQueue()];
    for (const queue of workers) {
      queue.register('push.send', {
        run: async ({ notificationId }) => {
          await new Promise((resolve) => setTimeout(resolve, 2));
          seen.push(notificationId);
        },
      });
    }
    const ids = Array.from({ length: 60 }, (_, index) => `n${index}`);
    for (const notificationId of ids) {
      await workers[0]?.enqueue(db, 'push.send', { notificationId });
    }
    for (const queue of workers) queue.start();
    await eventually(() => expect(seen).toHaveLength(60));
    expect([...seen].sort()).toEqual([...ids].sort());
  });

  it('takes over the job of a server that died', async () => {
    const queue = newQueue();
    const seen: number[] = [];
    queue.register('push.send', { run: async (_payload, { attempt }) => void seen.push(attempt) });
    await queue.enqueue(db, 'push.send', { notificationId: 'a' });
    await db.query(
      `update jobs set state = 'running', attempts = 1, locked_by = gen_random_uuid(),
         locked_until = now() + interval '150 milliseconds'`,
    );
    queue.start();
    await queue.idle();
    expect(seen).toEqual([]);
    await eventually(() => expect(seen).toEqual([2]));
  });

  it('keeps a long job for itself while it is alive', async () => {
    // Long enough to be renewed in time also by a computer that is doing something else.
    const [first, second] = [newQueue({ leaseMs: 600 }), newQueue({ leaseMs: 600 })];
    let runs = 0;
    for (const queue of [first, second]) {
      queue.register('push.send', {
        run: async () => {
          runs += 1;
          await new Promise((resolve) => setTimeout(resolve, 1_500));
        },
      });
    }
    await first.enqueue(db, 'push.send', { notificationId: 'a' });
    first.start();
    second.start();
    await eventually(async () => expect(await rows()).toEqual([]));
    expect(runs).toBe(1);
  });

  it('abandons a job that keeps crashing the server', async () => {
    const queue = newQueue();
    let runs = 0;
    const dead: string[] = [];
    queue.register('push.send', {
      run: async () => {
        runs += 1;
      },
      onDead: async ({ notificationId }) => void dead.push(notificationId),
    });
    await queue.enqueue(db, 'push.send', { notificationId: 'a' }, { maxAttempts: 3 });
    await db.query(
      `update jobs set state = 'running', attempts = 3, locked_by = gen_random_uuid(),
         locked_until = now() - interval '1 second'`,
    );
    queue.start();
    await eventually(() => expect(dead).toEqual(['a']));
    expect(runs).toBe(0);
  });

  it('forgets no job that it was taking while the server stops', async () => {
    // The answer of the database arrives late, when the queue has already been told to stop.
    const slow: Database = {
      ...db,
      transaction: db.transaction.bind(db),
      query: async (sql, params) => {
        const result = await db.query(sql, params);
        if (sql.startsWith("update jobs set state = 'running'")) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return result as never;
      },
    };
    const queue = newQueue({ db: slow });
    const seen: string[] = [];
    queue.register('push.send', {
      run: async ({ notificationId }) => void seen.push(notificationId),
    });
    await queue.enqueue(db, 'push.send', { notificationId: 'a' });
    queue.start();
    await eventually(async () => expect((await rows())[0]?.state).toBe('running'));
    await queue.stop();
    expect(seen).toEqual(['a']);
    expect(await rows()).toEqual([]);
  });

  it('hands the unfinished work over when the server stops', async () => {
    const queue = newQueue();
    let interrupted = false;
    queue.register('push.send', {
      run: (_payload, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            interrupted = true;
            reject(signal.reason as Error);
          });
        }),
    });
    queue.start();
    await queue.enqueue(db, 'push.send', { notificationId: 'a' });
    await eventually(async () => expect((await rows())[0]?.state).toBe('running'));
    await queue.stop(50);
    expect(interrupted).toBe(true);
    // The attempt is not counted: it was not the fault of the job.
    expect(await rows()).toMatchObject([{ state: 'queued', attempts: 0 }]);

    const next = newQueue();
    const seen: string[] = [];
    next.register('push.send', {
      run: async ({ notificationId }) => void seen.push(notificationId),
    });
    next.start();
    await next.idle();
    expect(seen).toEqual(['a']);
  });

  it('counts what is waiting', async () => {
    const queue = newQueue();
    await queue.enqueue(db, 'run.execute', { runId: 'a' });
    await queue.enqueue(db, 'document.process', { documentId: 'b' });
    await queue.enqueue(db, 'document.process', { documentId: 'c' });
    // The clock of a computer can go back a little, and a job just written be in the future.
    await eventually(async () =>
      expect(await queue.countWaiting()).toEqual({ interactive: 1, background: 0, documents: 2 }),
    );
  });
});
