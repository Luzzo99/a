import {
  textOf,
  ZERO_USAGE,
  type ModelMessage,
  type ToolCall,
  type Usage,
} from '@jarvis/ai-engine';
import { citationsOf, extractUrls, normalizeUrl } from '@jarvis/shared';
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

/**
 * True when a URL was written by the model rather than copied from the user or from a tool result.
 * After reading third-party text, such a URL could carry private data out in its path or query.
 */
export function hasUnverifiedUrl(state: RunState, urls: readonly string[]): boolean {
  if (urls.length === 0) return false;
  const seen = new Set<string>();
  for (const message of state.messages) {
    if (message.role === 'assistant') continue;
    for (const url of extractUrls(textOf(message))) {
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
  return citationsOf(state.text, [system, ...seen.map(textOf)], state.citations);
}
