import { backoffDelay, isAppError, sleep, truncate } from '@jarvis/shared';
import type { TaskReport } from '@jarvis/types';
import { outgoing } from './text-files';

/** What is waiting to be told, when the server cannot be reached for long. */
const MOST_WAITING = 60_000;
const PACE_MS = 1_000;

export type Deliver = (id: string, report: TaskReport) => Promise<{ next: number; stop: boolean }>;
export type Ending = NonNullable<TaskReport['end']>;

/** Tells the server how a task goes, in order. What cannot be delivered waits, nothing is told twice. */
export class Reporter {
  private number = 0;
  private output = '';
  private step: string | null = null;
  private ending: Ending | null = null;
  private wake: () => void = () => undefined;
  /** Resolves when the server knows how it ended, or nobody is left to tell. */
  readonly done: Promise<void>;

  constructor(
    private readonly id: string,
    private readonly deliver: Deliver,
    /** The server wants the task to stop. */
    private readonly onStop: () => void,
    /** Aborted when this computer is no longer linked. */
    private readonly gone: AbortSignal,
    private readonly pace = PACE_MS,
  ) {
    this.done = this.run();
  }

  write(text: string): void {
    this.output += text;
    if (this.output.length > MOST_WAITING * 2) {
      this.output = `[…]\n${this.output.slice(-MOST_WAITING)}`;
    }
    this.wake();
  }

  tell(step: string): void {
    this.step = step;
    this.wake();
  }

  finish(ending: Ending): void {
    this.ending = ending;
    this.wake();
  }

  private async run(): Promise<void> {
    // The first one says that the task has been taken.
    while (!this.gone.aborted) {
      const report = {
        output: outgoing(this.output).slice(-MOST_WAITING * 2),
        step: this.step && truncate(outgoing(this.step), 300),
        end: this.ending,
      };
      this.output = '';
      this.step = null;
      await this.send(report);
      if (report.end) return;
      await sleep(this.pace, this.gone).catch(() => undefined);
      if (!this.output && !this.step && !this.ending && !this.gone.aborted) {
        await new Promise<void>((resolve) => {
          this.wake = resolve;
          this.gone.addEventListener('abort', () => resolve(), { once: true });
        });
      }
    }
  }

  private async send(report: Omit<TaskReport, 'number'>): Promise<void> {
    let current = report;
    for (let attempt = 1; !this.gone.aborted; attempt += 1) {
      try {
        const { next, stop } = await this.deliver(this.id, { ...current, number: this.number });
        if (stop) this.onStop();
        const received = next > this.number || stop;
        this.number = next;
        if (received) return;
      } catch (error) {
        // It will not accept it later either: at least it learns how the task ended.
        if (isAppError(error) && error.status === 400) {
          if (!current.end || current.end.result === null) return;
          current = {
            output: '',
            step: null,
            end: { ...current.end, result: null, error: current.end.error ?? error.message },
          };
        }
      }
      await sleep(backoffDelay(attempt, 500, 15_000), this.gone).catch(() => undefined);
    }
  }
}
