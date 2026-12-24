import { DemoChatModel, type ChatModel, type GenerateRequest } from '@jarvis/ai-engine';
import { ScriptedChatModel, type ScriptedReply } from '@jarvis/ai-engine/testing';

type Reply = ScriptedReply | string | ((request: GenerateRequest) => ScriptedReply | string);

/**
 * The model used by the tests. Agents get the queued replies in order; when the queue is empty they
 * behave like the demo model, which runs `/usa <tool> {json}`. Structured requests (plans, checks,
 * memories) get what was set with `structured`, or the answer of the demo model.
 */
export class TestModel implements ChatModel {
  readonly provider = 'test';
  readonly requests: GenerateRequest[] = [];
  private readonly demo = new DemoChatModel();
  private queue: Reply[] = [];
  private outputs = new Map<string, (request: GenerateRequest) => unknown>();

  reply(...replies: Reply[]): void {
    this.queue.push(...replies);
  }

  structured(name: string, answer: (request: GenerateRequest) => unknown): void {
    this.outputs.set(name, answer);
  }

  reset(): void {
    this.queue = [];
    this.outputs.clear();
    this.requests.length = 0;
  }

  /** Requests made by agents, without the background ones. */
  get agentRequests(): GenerateRequest[] {
    return this.requests.filter((request) => !request.output);
  }

  get waiting(): number {
    return this.queue.length;
  }

  private next(request: GenerateRequest): ChatModel {
    this.requests.push({ ...request, messages: [...request.messages] });
    if (request.output) {
      const answer = this.outputs.get(request.output.name);
      if (!answer) return this.demo;
      const value = answer(request);
      if (value instanceof Error) return new ScriptedChatModel([{ error: value }]);
      return new ScriptedChatModel([typeof value === 'string' ? value : JSON.stringify(value)]);
    }
    const reply = this.queue.shift();
    if (reply === undefined) return this.demo;
    return new ScriptedChatModel([typeof reply === 'function' ? reply(request) : reply]);
  }

  generate(request: GenerateRequest) {
    return this.next(request).generate(request);
  }

  stream(request: GenerateRequest) {
    return this.next(request).stream(request);
  }
}

/** A reply that calls one tool. */
export function callTool(name: string, args: object, id = `call_${name}`): ScriptedReply {
  return { toolCalls: [{ id, name, arguments: JSON.stringify(args) }] };
}
