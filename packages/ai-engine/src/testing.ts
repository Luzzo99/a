import type { ChatModel, GenerateRequest, GenerateResult, ModelEvent, ToolCall } from './model';

export interface ScriptedReply {
  text?: string;
  toolCalls?: ToolCall[];
  finish?: GenerateResult['finish'];
  error?: Error;
}

export type ScriptedHandler = (request: GenerateRequest, index: number) => ScriptedReply | string;

/** Chat model for tests: replies follow a script and every request is recorded. */
export class ScriptedChatModel implements ChatModel {
  readonly provider = 'scripted';
  readonly requests: GenerateRequest[] = [];
  private readonly handler: ScriptedHandler;

  constructor(script: (ScriptedReply | string)[] | ScriptedHandler) {
    this.handler =
      typeof script === 'function'
        ? script
        : (_request, index) => {
            const reply = script[index];
            if (reply === undefined) throw new Error(`Script exhausted at request ${index + 1}`);
            return reply;
          };
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    request.signal?.throwIfAborted();
    const index = this.requests.length;
    // The caller keeps appending to its message list: record it as it was.
    this.requests.push({ ...request, messages: [...request.messages] });
    const raw = this.handler(request, index);
    const reply = typeof raw === 'string' ? { text: raw } : raw;
    if (reply.error) throw reply.error;
    const toolCalls = reply.toolCalls ?? [];
    return {
      text: reply.text ?? '',
      toolCalls,
      finish: reply.finish ?? (toolCalls.length > 0 ? 'tool_calls' : 'stop'),
      usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 20 },
      model: 'scripted',
    };
  }

  async *stream(request: GenerateRequest): AsyncGenerator<ModelEvent> {
    const result = await this.generate(request);
    for (const chunk of result.text.match(/\S+\s*/g) ?? []) {
      yield { type: 'text_delta', text: chunk };
    }
    yield { type: 'completed', result };
  }
}
