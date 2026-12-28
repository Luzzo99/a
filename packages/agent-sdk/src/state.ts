import { ZERO_USAGE, type ModelMessage, type ToolCall, type Usage } from '@jarvis/ai-engine';
import { citationsOf, estimateTokens, extractUrls, normalizeUrl } from '@jarvis/shared';
import type { Citations } from '@jarvis/types';

/** Everything needed to continue a run in another process. It must stay JSON-serialisable. */
export interface RunState {
  version: 1;
  messages: ModelMessage[];
  /** Tool calls requested by the model and not resolved yet. */
  pending: ToolCall[];
  /** Model calls made so far. */
  steps: number;
  /** Text shown to the user so far, across all the turns of the run. */
  text: string;
  /** Third-party sources read during the run. Not empty means the context is tainted. */
  untrustedSources: string[];
  /** The pages found so far, and what was in doubt in the texts of JARVIS that come before the run. */
  citations?: Citations;
  usage: Usage;
}

export function createRunState(
  messages: ModelMessage[],
  options: { untrustedSources?: string[]; citations?: Citations } = {},
): RunState {
  return {
    version: 1,
    messages,
    pending: [],
    steps: 0,
    text: '',
    untrustedSources: options.untrustedSources ?? [],
    ...(options.citations ? { citations: options.citations } : {}),
    usage: ZERO_USAGE,
  };
}

const MAX_SOURCES = 30;

/** `place` is where the tool that read it is confined. No name of a document can pretend to be one. */
export function sourceLabel(source: string, place: string | null): string {
  return place ? `@${place} ${source}` : source.replace(/^@+/, '');
}

export function markUntrusted(state: RunState, source: string): void {
  if (state.untrustedSources.length < MAX_SOURCES && !state.untrustedSources.includes(source)) {
    state.untrustedSources.push(source);
  }
}

/** Whether third-party text may be steering a tool. That of its own place does not count. */
export function isTainted(state: RunState, place: string | null): boolean {
  return state.untrustedSources.some((source) => !place || !source.startsWith(`@${place} `));
}

function plainText(message: ModelMessage): string {
  if (typeof message.content === 'string') return message.content;
  return message.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');
}

/**
 * True when a URL was written by the model rather than copied from the user or from a tool result.
 * After reading third-party text, such a URL could carry private data out in its path or query.
 */
export function hasUnverifiedUrl(state: RunState, urls: readonly string[]): boolean {
  if (urls.length === 0) return false;
  const seen = new Set<string>();
  for (const message of state.messages) {
    if (message.role === 'assistant') continue;
    for (const url of extractUrls(plainText(message))) {
      const normalized = normalizeUrl(url);
      if (normalized) seen.add(normalized);
    }
  }
  return urls.some((url) => {
    const normalized = normalizeUrl(url);
    return normalized === null || !seen.has(normalized);
  });
}

/** What the answer of a run rests on. The instructions count too: they contain what is remembered. */
export function citationsOfRun(state: RunState, system = ''): Citations {
  // Before the request there are the other answers, whose doubts are in the state. After it there is
  // what the model has just written, which proves nothing.
  const request = state.messages.findLastIndex(({ role }) => role === 'user');
  const seen = state.messages.filter(({ role }, index) => index <= request || role !== 'assistant');
  return citationsOf(state.text, [system, ...seen.map(plainText)], state.citations);
}

/** What a photo weighs, more or less, whatever its size: the providers make the large ones smaller. */
const PHOTO_TOKENS = 1_500;

function messageTokens(message: ModelMessage): number {
  const extra =
    message.role === 'assistant'
      ? JSON.stringify(message.providerState?.items ?? message.toolCalls ?? '').length
      : 0;
  const photos =
    typeof message.content === 'string'
      ? 0
      : message.content.filter((part) => part.type === 'image').length;
  return estimateTokens(plainText(message)) + Math.ceil(extra / 3.5) + photos * PHOTO_TOKENS;
}

const OMITTED =
  '[Risultato rimosso per liberare spazio. Richiama lo strumento se ti serve ancora.]';
const KEPT_TOOL_RESULTS = 4;

/** Drops the oldest tool results when the context grows beyond the budget. */
export function fitContext(messages: readonly ModelMessage[], maxTokens: number): ModelMessage[] {
  let total = messages.reduce((sum, message) => sum + messageTokens(message), 0);
  if (total <= maxTokens) return [...messages];

  const toolIndexes = messages.flatMap((message, index) =>
    message.role === 'tool' ? [index] : [],
  );
  const removable = new Set(toolIndexes.slice(0, -KEPT_TOOL_RESULTS));
  return messages.map((message, index) => {
    if (total <= maxTokens || !removable.has(index) || message.role !== 'tool') return message;
    total -= messageTokens(message) - estimateTokens(OMITTED);
    return { ...message, content: OMITTED };
  });
}
