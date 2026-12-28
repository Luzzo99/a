/** Capability tier. The provider maps it to a concrete model, so callers never name one. */
export type ModelTier = 'smart' | 'fast';

export type JsonSchema = Record<string, unknown>;

export interface TextPart {
  type: 'text';
  text: string;
}
export interface ImagePart {
  type: 'image';
  /** `https:` or `data:` URL, by the time it gets to a model. */
  url: string;
}
export type ContentPart = TextPart | ImagePart;

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON written by the model: always validate it before use. */
  arguments: string;
}

export type ModelMessage =
  | { role: 'user'; content: string | ContentPart[] }
  | {
      role: 'assistant';
      content: string;
      toolCalls?: ToolCall[];
      /** Opaque data the provider needs back to continue its reasoning. */
      providerState?: ProviderState;
    }
  | { role: 'tool'; toolCallId: string; toolName: string; content: string };

export interface ProviderState {
  provider: string;
  items: unknown[];
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
  /** The provider guarantees that arguments match the schema. */
  strict: boolean;
}

export interface OutputSpec {
  name: string;
  schema: JsonSchema;
  strict: boolean;
}

export interface Usage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export const ZERO_USAGE: Usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
}

/**
 * What follows it in the instructions is true only for one request: the time, what is remembered. A
 * provider that keeps the instructions in a cache can put that part somewhere else.
 */
export const CHANGING_PART = '\n\nSituazione attuale:\n\n';

export interface GenerateRequest {
  tier: ModelTier;
  system: string;
  messages: ModelMessage[];
  tools?: ToolSpec[];
  toolChoice?: 'auto' | 'none';
  output?: OutputSpec;
  maxOutputTokens?: number;
  effort?: 'low' | 'medium' | 'high';
  /** Stable pseudonymous id: abuse monitoring and prompt caching. Never an email or a name. */
  userRef?: string;
  signal?: AbortSignal;
}

export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'refusal';

export interface GenerateResult {
  text: string;
  toolCalls: ToolCall[];
  finish: FinishReason;
  usage: Usage;
  model: string;
  providerState?: ProviderState;
}

export type ModelEvent =
  | { type: 'text_delta'; text: string }
  /** The text of this call must not be seen any more: the provider refuses to stand by it. */
  | { type: 'withdrawn' }
  | { type: 'completed'; result: GenerateResult };

export interface ChatModel {
  readonly provider: string;
  generate(request: GenerateRequest): Promise<GenerateResult>;
  stream(request: GenerateRequest): AsyncIterable<ModelEvent>;
}

export interface EmbeddingModel {
  /** Stored next to every vector: vectors of different models are not comparable. */
  readonly id: string;
  readonly dimensions: number;
  embed(texts: string[], signal?: AbortSignal): Promise<{ vectors: number[][]; usage: Usage }>;
}

export interface SpeechProvider {
  transcribe(input: {
    audio: Uint8Array;
    fileName: string;
    mimeType: string;
    language?: string;
    signal?: AbortSignal;
  }): Promise<string>;
  synthesize(input: {
    text: string;
    voice: string;
    speed?: number;
    signal?: AbortSignal;
  }): Promise<{ audio: Uint8Array; mimeType: string }>;
}

export interface RealtimeSessionInput {
  instructions: string;
  voice: string;
  speed: number;
  language: string;
  tools: ToolSpec[];
  /** Seconds left to open the call. */
  secretTtlSeconds: number;
  userRef?: string;
}

export interface RealtimeProvider {
  /** Fixes instructions and tools of a call. The secret opens only that call, for a short time. */
  createSession(
    input: RealtimeSessionInput,
  ): Promise<{ clientSecret: string; expiresAt: Date; model: string }>;
  /**
   * Opens the call: takes the connection offer of the client and returns the answer. From then on
   * audio flows directly between the two, but the server knows the call and can end it.
   */
  connect(
    clientSecret: string,
    offer: string,
    signal?: AbortSignal,
  ): Promise<{ answer: string; callId: string }>;
  hangUp(callId: string): Promise<void>;
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchProvider {
  search(input: {
    query: string;
    maxResults: number;
    locale: string;
    signal?: AbortSignal;
  }): Promise<{ answer: string | null; results: WebSearchResult[]; usage: Usage }>;
}
