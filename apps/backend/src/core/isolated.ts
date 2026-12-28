import { Worker } from 'node:worker_threads';
import { AppError, isAppError, Semaphore, withTimeout } from '@jarvis/shared';
import type {
  ExtractedText,
  IsolatedReply,
  IsolatedTask,
  ScriptDocument,
  ScriptResult,
} from './isolated-worker';

export type {
  ExtractedText,
  IsolatedReply,
  IsolatedTask,
  ScriptDocument,
  ScriptResult,
} from './isolated-worker';
export type TextFormat = Extract<IsolatedTask, { type: 'extract' }>['format'];

const WORKER_URL = new URL(
  import.meta.url.endsWith('.ts') ? './isolated-worker.ts' : './isolated-worker.js',
  import.meta.url,
);
const EXTRACT_TIMEOUT_MS = 60_000;
const SCRIPT_TIMEOUT_MS = 5_000;
/** Time to start the thread and load the engine, on top of the time given to the code. */
const START_MS = 5_000;
/**
 * Memory of one thread. Measured: a file of 10 MB, the largest accepted, is read with 160 MB. With
 * few threads at a time, files made on purpose to take memory cannot take that of the server.
 */
const HEAP_MB: Record<IsolatedTask['type'], number> = { extract: 192, javascript: 64 };

/** A thread that does one task. */
export interface IsolatedThread {
  /** Null when the thread dies, for example because it used too much memory. */
  reply: Promise<IsolatedReply | null>;
  end(): Promise<unknown>;
}

function startThread(task: IsolatedTask): IsolatedThread {
  const worker = new Worker(WORKER_URL, {
    workerData: task,
    env: {},
    execArgv: [],
    stdout: true,
    stderr: true,
    resourceLimits: {
      maxOldGenerationSizeMb: HEAP_MB[task.type],
      maxYoungGenerationSizeMb: 32,
    },
  });
  return {
    reply: new Promise((resolve) => {
      worker.once('message', (reply: IsolatedReply) => resolve(reply));
      worker.once('error', () => resolve(null));
      worker.once('exit', () => resolve(null));
    }),
    end: () => worker.terminate(),
  };
}

/** Runs risky work away from the server's thread, a few tasks at a time. */
export class IsolatedRunner {
  private readonly slots: Record<IsolatedTask['type'], Semaphore> = {
    extract: new Semaphore(2),
    javascript: new Semaphore(4),
  };

  constructor(private readonly start: (task: IsolatedTask) => IsolatedThread = startThread) {}

  async extractText(
    format: TextFormat,
    data: Uint8Array,
    options: { baseUrl?: string; signal?: AbortSignal } = {},
  ): Promise<ExtractedText> {
    const reply = await this.run(
      { type: 'extract', format, data, baseUrl: options.baseUrl },
      EXTRACT_TIMEOUT_MS,
      options.signal,
    );
    if (reply?.ok) return reply.value as ExtractedText;
    throw new AppError(
      'validation_error',
      'Il file è danneggiato, protetto da password o troppo complesso da leggere',
      { cause: reply && new Error(reply.message) },
    );
  }

  async runJavaScript(
    code: string,
    signal?: AbortSignal,
    documents: ScriptDocument[] = [],
  ): Promise<ScriptResult> {
    const timeoutMs = SCRIPT_TIMEOUT_MS;
    const failed = (error: string) => ({ ok: false, value: null, error, logs: [] });
    try {
      const reply = await this.run(
        { type: 'javascript', code, timeoutMs, documents },
        timeoutMs + START_MS,
        signal,
      );
      return reply?.ok
        ? (reply.value as ScriptResult)
        : failed('Il programma ha esaurito la memoria');
    } catch (error) {
      // The engine looks at the clock between two instructions, and one alone can last for minutes.
      if (signal?.aborted || !isAppError(error) || error.code !== 'timeout') throw error;
      return failed(`Tempo scaduto dopo ${timeoutMs / 1000} secondi`);
    }
  }

  private run(
    task: IsolatedTask,
    timeoutMs: number,
    signal: AbortSignal | undefined,
  ): Promise<IsolatedReply | null> {
    return this.slots[task.type].run(async () => {
      const thread = this.start(task);
      try {
        return await withTimeout(timeoutMs, () => thread.reply, signal);
      } finally {
        await thread.end();
      }
    });
  }
}
