import {
  DemoChatModel,
  type ChatModel,
  type GenerateRequest,
  type ModelEvent,
  type ModelMessage,
} from '@jarvis/ai-engine';
import { ScriptedChatModel, type ScriptedReply } from '@jarvis/ai-engine/testing';

/** The text of a message, by default the last one of the request. */
export function textIn(
  request: GenerateRequest | undefined,
  message: ModelMessage | undefined = request?.messages.at(-1),
): string {
  const content = message?.content ?? '';
  return typeof content === 'string' ? content : JSON.stringify(content);
}

type Reply =
  ScriptedReply | string | ((request: GenerateRequest) => ScriptedReply | string) | HeldModel;

/**
 * Writes the beginning of an answer and stops there until it is released or cancelled. In the meantime
 * `write` adds to it.
 */
class HeldModel implements ChatModel {
  readonly provider = 'held';
  private readonly reached = Promise.withResolvers<void>();
  private readonly added: string[] = [];
  private released = false;
  private calls: NonNullable<ScriptedReply['toolCalls']> = [];
  private news = Promise.withResolvers<void>();
  /** Resolves when the beginning has been written. */
  readonly started = this.reached.promise;

  constructor(
    private readonly beginning: string,
    private readonly ending: string,
  ) {}

  write(text: string): void {
    this.added.push(text);
    this.news.resolve();
  }

  /** Lets it end, also by asking for a tool. */
  release({ toolCalls = [] }: ScriptedReply = {}): void {
    this.calls = toolCalls;
    this.released = true;
    this.news.resolve();
  }

  generate(): never {
    throw new Error('Only streams can be held');
  }

  async *stream(request: GenerateRequest): AsyncGenerator<ModelEvent> {
    let text = this.beginning;
    yield { type: 'text_delta', text };
    this.reached.resolve();
    const cancelled = new Promise<never>((_resolve, reject) => {
      const stop = () => reject(request.signal?.reason as Error);
      if (request.signal?.aborted) stop();
      request.signal?.addEventListener('abort', stop, { once: true });
    });
    for (;;) {
      await Promise.race([this.news.promise, cancelled]);
      this.news = Promise.withResolvers();
      const last = this.released;
      const more = this.added.splice(0).join('') + (last ? this.ending : '');
      text += more;
      yield { type: 'text_delta', text: more };
      if (last) break;
    }
    yield {
      type: 'completed',
      result: {
        text,
        toolCalls: this.calls,
        finish: this.calls.length > 0 ? 'tool_calls' : 'stop',
        usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
        model: 'held',
      },
    };
  }
}

/**
 * The model used by the tests. Agents get the queued replies in order; when the queue is empty they
 * behave like the demo model, which runs `/usa <tool> {json}`. Background requests get what was set
 * with `structured` (plans, checks, memories) or with `text` (summaries), or the answer of the demo
 * model.
 */
export class TestModel implements ChatModel {
  readonly provider = 'test';
  readonly requests: GenerateRequest[] = [];
  /** Requests made by agents, without the background ones. */
  readonly agentRequests: GenerateRequest[] = [];
  private readonly demo = new DemoChatModel();
  private queue: Reply[] = [];
  private outputs = new Map<string, (request: GenerateRequest) => unknown>();
  private writer: ((request: GenerateRequest) => string) | null = null;
  private held: HeldModel[] = [];

  reply(...replies: Reply[]): void {
    this.queue.push(...replies);
  }

  /** The next answer begins and then waits, so that a test can act in the middle of it. */
  hold(beginning = 'Sto pensando', ending = ' e ho finito.'): HeldModel {
    const held = new HeldModel(beginning, ending);
    this.held.push(held);
    this.queue.push(held);
    return held;
  }

  structured(name: string, answer: (request: GenerateRequest) => unknown): void {
    this.outputs.set(name, answer);
  }

  text(answer: (request: GenerateRequest) => string): void {
    this.writer = answer;
  }

  /** Forgets what was prepared and lets go of what is still waiting. */
  reset(): void {
    for (const held of this.held.splice(0)) held.release();
    this.queue = [];
    this.outputs.clear();
    this.writer = null;
    this.requests.length = 0;
    this.agentRequests.length = 0;
  }

  get waiting(): number {
    return this.queue.length;
  }

  private record(request: GenerateRequest): GenerateRequest {
    const copy = { ...request, messages: [...request.messages] };
    this.requests.push(copy);
    return copy;
  }

  private background(request: GenerateRequest): ChatModel {
    const answer = request.output ? this.outputs.get(request.output.name) : this.writer;
    if (!answer) return this.demo;
    const value = answer(request);
    if (value instanceof Error) return new ScriptedChatModel([{ error: value }]);
    return new ScriptedChatModel([typeof value === 'string' ? value : JSON.stringify(value)]);
  }

  private agent(request: GenerateRequest): ChatModel {
    const reply = this.queue.shift();
    if (reply === undefined) return this.demo;
    if (reply instanceof HeldModel) return reply;
    return new ScriptedChatModel([typeof reply === 'function' ? reply(request) : reply]);
  }

  generate(request: GenerateRequest) {
    this.record(request);
    return this.background(request).generate(request);
  }

  stream(request: GenerateRequest) {
    this.agentRequests.push(this.record(request));
    return this.agent(request).stream(request);
  }
}

/** A reply that calls one tool. */
export function callTool(name: string, args: object, id = `call_${name}`): ScriptedReply {
  return { toolCalls: [{ id, name, arguments: JSON.stringify(args) }] };
}
