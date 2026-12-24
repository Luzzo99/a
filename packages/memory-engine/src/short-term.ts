import { estimateTokens } from '@jarvis/shared';

export interface TurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Splits a conversation between what stays verbatim in the context and what must be summarised.
 * Nothing overflows until the budget is exceeded; then half of it is freed at once, so that a long
 * conversation is not summarised again at every message.
 */
export function splitWindow<T extends TurnMessage>(
  messages: readonly T[],
  options: { maxTokens: number; minMessages: number },
): { overflow: T[]; window: T[] } {
  const sizes = messages.map((message) => estimateTokens(message.content));
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= options.maxTokens || messages.length <= options.minMessages) {
    return { overflow: [], window: [...messages] };
  }

  const target = options.maxTokens / 2;
  let start = messages.length;
  let used = 0;
  while (start > 0) {
    const size = sizes[start - 1] as number;
    const kept = messages.length - start;
    if (kept >= options.minMessages && used + size > target) break;
    used += size;
    start -= 1;
  }
  return { overflow: messages.slice(0, start), window: messages.slice(start) };
}
