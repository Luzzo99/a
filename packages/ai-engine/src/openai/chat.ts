import { AppError } from '@jarvis/shared';
import type OpenAI from 'openai';
import type {
  Response,
  ResponseCreateParamsNonStreaming,
  ResponseInputContent,
  ResponseInputItem,
} from 'openai/resources/responses/responses';
import type {
  ChatModel,
  ContentPart,
  GenerateRequest,
  GenerateResult,
  ModelEvent,
  ModelMessage,
  ModelTier,
} from '../model';
import { isAboutImages, mapOpenAiError, unreadableImage } from './errors';

const PROVIDER = 'openai';

export interface OpenAiChatOptions {
  client: OpenAI;
  models: Record<ModelTier, string>;
  /** Off for models that reject the `reasoning` parameter. */
  reasoning: boolean;
}

function toContent(content: string | ContentPart[]): string | ResponseInputContent[] {
  if (typeof content === 'string') return content;
  return content.map((part) =>
    part.type === 'text'
      ? { type: 'input_text', text: part.text }
      : { type: 'input_image', image_url: part.url, detail: 'auto' },
  );
}

function toInputItems(message: ModelMessage): ResponseInputItem[] {
  switch (message.role) {
    case 'user':
      return [{ role: 'user', content: toContent(message.content) }];
    case 'tool':
      return [
        { type: 'function_call_output', call_id: message.toolCallId, output: message.content },
      ];
    case 'assistant': {
      if (message.providerState?.provider === PROVIDER) {
        return message.providerState.items as ResponseInputItem[];
      }
      const items: ResponseInputItem[] = [];
      if (message.content) items.push({ role: 'assistant', content: message.content });
      for (const call of message.toolCalls ?? []) {
        items.push({
          type: 'function_call',
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        });
      }
      return items;
    }
  }
}

function toResult(response: Response): GenerateResult {
  let text = '';
  let refused = false;
  const toolCalls: GenerateResult['toolCalls'] = [];
  const replay: unknown[] = [];

  for (const item of response.output) {
    if (item.type === 'message') {
      for (const part of item.content) {
        if (part.type === 'output_text') text += part.text;
        if (part.type === 'refusal') {
          refused = true;
          text += part.refusal;
        }
      }
      replay.push(item);
    } else if (item.type === 'function_call') {
      toolCalls.push({ id: item.call_id, name: item.name, arguments: item.arguments });
      replay.push(item);
    } else if (item.type === 'reasoning') {
      replay.push(item);
    }
  }

  const reason = response.incomplete_details?.reason;
  let finish: GenerateResult['finish'] = toolCalls.length > 0 ? 'tool_calls' : 'stop';
  if (reason === 'max_output_tokens') finish = 'length';
  if (refused || reason === 'content_filter') finish = 'refusal';

  return {
    text,
    // Arguments cut by the token limit may still parse as JSON: never run them.
    toolCalls: finish === 'tool_calls' ? toolCalls : [],
    finish,
    usage: {
      inputTokens: response.usage?.input_tokens ?? 0,
      cachedInputTokens: response.usage?.input_tokens_details?.cached_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
    },
    model: response.model,
    ...(finish === 'tool_calls' || finish === 'stop'
      ? { providerState: { provider: PROVIDER, items: replay } }
      : {}),
  };
}

/** Chat model on the Responses API. Conversations are not stored by the provider (`store: false`). */
export class OpenAiChatModel implements ChatModel {
  readonly provider = PROVIDER;

  constructor(private readonly options: OpenAiChatOptions) {}

  private params(request: GenerateRequest): ResponseCreateParamsNonStreaming {
    const { reasoning, models } = this.options;
    return {
      model: models[request.tier],
      instructions: request.system,
      input: request.messages.flatMap(toInputItems),
      store: false,
      ...(reasoning
        ? {
            reasoning: { effort: request.effort ?? 'low' },
            include: ['reasoning.encrypted_content'],
          }
        : {}),
      ...(request.tools?.length
        ? {
            tools: request.tools.map((tool) => ({
              type: 'function' as const,
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
              strict: tool.strict,
            })),
            tool_choice: request.toolChoice ?? 'auto',
          }
        : {}),
      ...(request.output
        ? {
            text: {
              format: {
                type: 'json_schema' as const,
                name: request.output.name,
                schema: request.output.schema,
                strict: request.output.strict,
              },
            },
          }
        : {}),
      ...(request.maxOutputTokens ? { max_output_tokens: request.maxOutputTokens } : {}),
      ...(request.userRef
        ? { safety_identifier: request.userRef, prompt_cache_key: request.userRef }
        : {}),
    };
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    try {
      const response = await this.options.client.responses.create(this.params(request), {
        signal: request.signal,
      });
      if (response.status === 'failed') throw failure(response);
      return toResult(response);
    } catch (error) {
      throw mapOpenAiError(error);
    }
  }

  async *stream(request: GenerateRequest): AsyncGenerator<ModelEvent> {
    try {
      const events = await this.options.client.responses.create(
        { ...this.params(request), stream: true },
        { signal: request.signal },
      );
      for await (const event of events) {
        switch (event.type) {
          case 'response.output_text.delta':
          case 'response.refusal.delta':
            yield { type: 'text_delta', text: event.delta };
            break;
          case 'response.completed':
          case 'response.incomplete':
            yield { type: 'completed', result: toResult(event.response) };
            return;
          case 'response.failed':
            throw failure(event.response);
          case 'error':
            throw new AppError('ai_unavailable', 'Il servizio AI ha interrotto la risposta', {
              details: { code: event.code },
            });
          default:
            break;
        }
      }
      throw new AppError('ai_unavailable', 'La risposta del servizio AI si è interrotta');
    } catch (error) {
      throw mapOpenAiError(error);
    }
  }
}

function failure(response: Response): AppError {
  const code = response.error?.code;
  if (isAboutImages(code)) return unreadableImage();
  return code === 'rate_limit_exceeded'
    ? new AppError('ai_rate_limited', 'Il servizio AI è sovraccarico, riprova tra poco')
    : new AppError('ai_unavailable', 'Il servizio AI non è riuscito a rispondere', {
        details: { code },
      });
}
