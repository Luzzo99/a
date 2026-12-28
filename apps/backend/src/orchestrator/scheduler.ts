import type { Logger } from '@jarvis/shared';

export interface ScheduledTask {
  name: string;
  everyMs: number;
  run(): Promise<unknown>;
}

/**
 * Periodic work of the server itself. Every task locks the rows it changes, so all the servers can
 * run the scheduler and none of them is special.
 */
export class Scheduler {
  private timers: NodeJS.Timeout[] = [];
  private readonly active = new Map<string, Promise<void>>();

  constructor(
    private readonly tasks: ScheduledTask[],
    private readonly logger: Logger,
  ) {}

  /** Before the start. */
  add(...tasks: ScheduledTask[]): void {
    this.tasks.push(...tasks);
  }

  start(): void {
    if (this.timers.length > 0) return;
    for (const task of this.tasks) {
      void this.run(task);
      this.timers.push(setInterval(() => void this.run(task), task.everyMs));
    }
  }

  private run(task: ScheduledTask): Promise<void> {
    const current = this.active.get(task.name);
    if (current) return current;
    const running = task
      .run()
      .then(
        () => undefined,
        (error: unknown) =>
          this.logger.error({ err: error, task: task.name }, 'scheduled task failed'),
      )
      .finally(() => this.active.delete(task.name));
    this.active.set(task.name, running);
    return running;
  }

  /** Runs every task once, now. For tests. */
  async tick(): Promise<void> {
    for (const task of this.tasks) await this.run(task);
  }

  async stop(): Promise<void> {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    await Promise.all(this.active.values());
  }
}
