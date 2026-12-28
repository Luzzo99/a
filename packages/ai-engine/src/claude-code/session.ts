import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AppError, Logger } from '@jarvis/shared';
import { z } from 'zod';
import type { AskOptions, ClaudeAnswer } from '../claude/model';
import { cancelled, failureOf } from './failures';

/** Nothing at all from Claude Code for this long means that it is stuck. */
const SILENCE_MS = 120_000;

const WindowSchema = z.object({ utilization: z.number(), resetsAt: z.number() });
const LimitsSchema = z.object({
  status: z.string(),
  resetsAt: z.number().nullish(),
  unifiedWindows: z
    .object({ five_hour: WindowSchema.nullish(), seven_day: WindowSchema.nullish() })
    .nullish(),
});
export type Limits = z.infer<typeof LimitsSchema>;

/** Only the lines that are of use here: Claude Code writes many more. */
const LineSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('system'),
    subtype: z.string(),
    model: z.string().nullish(),
    error: z.string().nullish(),
  }),
  z.object({
    type: z.literal('stream_event'),
    event: z.object({
      type: z.string(),
      content_block: z.object({ type: z.string() }).optional(),
      delta: z
        .object({
          type: z.string().optional(),
          text: z.string().optional(),
          stop_reason: z.string().nullish(),
        })
        .optional(),
    }),
  }),
  z.object({ type: z.literal('assistant'), error: z.string().nullish() }),
  z.object({
    type: z.literal('user'),
    /** The pages found by a search, among what it wrote about them. */
    tool_use_result: z
      .object({
        results: z.array(
          z.union([
            z.object({ content: z.array(z.object({ title: z.string(), url: z.string() })) }),
            z.unknown().transform(() => ({ content: [] })),
          ]),
        ),
      })
      .optional()
      .catch(undefined),
  }),
  z.object({ type: z.literal('rate_limit_event'), rate_limit_info: LimitsSchema }),
  z.object({
    type: z.literal('result'),
    is_error: z.boolean().default(false),
    api_error_status: z.number().nullish(),
    stop_reason: z.string().nullish(),
    result: z.string().default(''),
    usage: z
      .object({
        input_tokens: z.number().default(0),
        cache_creation_input_tokens: z.number().nullish(),
        cache_read_input_tokens: z.number().nullish(),
        output_tokens: z.number().default(0),
      })
      .optional(),
  }),
]);
type Line = z.infer<typeof LineSchema>;
type Result = Extract<Line, { type: 'result' }>;

export type Block =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

/** What is being asked, with the answer as far as it has come. */
interface Question {
  answered: (answer: ClaudeAnswer) => void;
  failed: (error: AppError) => void;
  onText: AskOptions['onText'];
  text: string;
  sources: Map<string, string>;
  /** Why the last message ended. After a cut the next one goes on with it. */
  stop: string | null;
  reason: string | null;
}

export interface SessionOptions {
  program: string;
  args: readonly string[];
  folder: string;
  env: NodeJS.ProcessEnv;
  logger: Logger;
  onLimits: (limits: Limits) => void;
  onEnd: () => void;
  silenceMs?: number;
}

/** One Claude Code that takes questions one at a time, and remembers those that came before. */
export class Session {
  readonly id = randomUUID();
  /** What was true at the last question. */
  context = '';
  closed = false;
  private readonly child: ChildProcessWithoutNullStreams;
  private question: Question | null = null;
  private silence: NodeJS.Timeout | undefined;
  private limits: Limits | null = null;
  private model: string | undefined;
  private rest = '';

  constructor(private readonly options: SessionOptions) {
    const { program, args, folder, env } = options;
    this.child = spawn(program, args, { cwd: folder, env, windowsHide: true });
    const decoder = new TextDecoder();
    this.child.stdout.on('data', (chunk: Buffer) =>
      this.push(decoder.decode(chunk, { stream: true })),
    );
    // Someone has to read it, or the program would wait for ever. It may quote what was asked.
    this.child.stderr.resume();
    this.child.stdin.on('error', () => undefined);
    this.child.once('error', (error: NodeJS.ErrnoException) =>
      this.end(error.code === 'ENOENT' ? 'missing' : (error.code ?? 'not_started')),
    );
    this.child.once('close', () => this.end('ended'));
  }

  ask(content: readonly Block[], { signal, onText }: AskOptions): Promise<ClaudeAnswer> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(failureOf({ reason: 'ended' }));
      const stop = () => {
        this.question?.failed(cancelled());
        this.close();
      };
      const over = () => {
        this.question = null;
        clearTimeout(this.silence);
        signal?.removeEventListener('abort', stop);
      };
      signal?.addEventListener('abort', stop, { once: true });
      this.question = {
        answered: (answer) => {
          over();
          resolve(answer);
        },
        failed: (error) => {
          over();
          reject(error);
        },
        onText,
        text: '',
        sources: new Map(),
        stop: null,
        reason: null,
      };
      this.waitForWords();
      const message = { type: 'user', message: { role: 'user', content } };
      this.child.stdin.write(`${JSON.stringify(message)}\n`);
    });
  }

  close(): void {
    this.child.kill('SIGKILL');
    this.end('closed');
  }

  private waitForWords(): void {
    clearTimeout(this.silence);
    this.silence = setTimeout(() => {
      this.fail({ reason: 'silent' });
      this.close();
    }, this.options.silenceMs ?? SILENCE_MS);
  }

  private end(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.fail({ reason });
    this.options.onEnd();
  }

  private fail({
    reason,
    status,
    said,
  }: {
    reason: string;
    status?: number | null;
    said?: string;
  }) {
    if (!this.question) return;
    if (reason !== 'closed') {
      this.options.logger.warn({ reason, status }, 'Claude Code did not answer');
    }
    const { limits } = this;
    const full = limits?.status === 'rejected' && limits.resetsAt;
    this.question.failed(
      failureOf({ reason, status, said, resetsAt: full ? new Date(full * 1_000) : null }),
    );
  }

  private push(text: string): void {
    this.rest += text;
    const lines = this.rest.split('\n');
    this.rest = lines.pop() ?? '';
    for (const line of lines) this.read(line);
  }

  private read(line: string): void {
    if (this.question) this.waitForWords();
    let content: unknown;
    try {
      content = JSON.parse(line);
    } catch {
      return;
    }
    // Lines of a kind that this version does not know are skipped.
    const { data } = LineSchema.safeParse(content);
    if (!data) return;
    const { question } = this;
    switch (data.type) {
      case 'system':
        this.model = data.model ?? this.model;
        // It would go on trying for minutes: nobody can sign in meanwhile.
        if (data.subtype === 'api_retry' && data.error === 'authentication_failed') {
          this.fail({ reason: data.error });
          this.close();
        }
        break;
      case 'rate_limit_event':
        this.limits = data.rate_limit_info;
        this.options.onLimits(data.rate_limit_info);
        break;
      case 'stream_event':
        if (question) this.follow(question, data.event);
        break;
      case 'assistant':
        if (question && data.error) question.reason = data.error;
        break;
      case 'user':
        for (const { content } of data.tool_use_result?.results ?? []) {
          for (const { url, title } of content) question?.sources.set(url, title);
        }
        break;
      case 'result':
        if (question) this.finish(question, data);
        break;
    }
  }

  private follow(
    question: Question,
    { type, content_block: block, delta }: Extract<Line, { type: 'stream_event' }>['event'],
  ): void {
    // What was said before a search was not the answer. A message begun again replaces the first.
    if (
      (type === 'message_start' && question.stop !== 'max_tokens') ||
      (type === 'content_block_start' && block?.type === 'tool_use')
    ) {
      question.text = '';
    }
    if (type === 'message_delta') question.stop = delta?.stop_reason ?? null;
    if (delta?.type !== 'text_delta' || !delta.text) return;
    question.text += delta.text;
    question.onText?.(question.text);
  }

  private finish(question: Question, result: Result): void {
    const { usage } = result;
    const truncated = question.reason === 'max_output_tokens';
    if (result.is_error && !truncated) {
      this.fail({
        reason: result.stop_reason === 'refusal' ? 'refusal' : (question.reason ?? 'unknown'),
        status: result.api_error_status,
        said: result.result,
      });
      return;
    }
    const cached = usage?.cache_read_input_tokens ?? 0;
    question.answered({
      text: question.text,
      truncated,
      sources: [...question.sources].map(([url, title]) => ({ url, title })),
      ...(this.model ? { model: this.model } : {}),
      ...(usage
        ? {
            usage: {
              inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + cached,
              cachedInputTokens: cached,
              outputTokens: usage.output_tokens,
            },
          }
        : {}),
    });
  }
}
