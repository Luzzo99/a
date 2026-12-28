import { estimateTokens } from '@jarvis/shared';
import type { ModelMessage } from './model';

/** What a message says, without its photos. */
export function textOf({ content }: ModelMessage): string {
  if (typeof content === 'string') return content;
  return content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');
}

/** What a photo weighs, more or less, whatever its size: the providers make the large ones smaller. */
const PHOTO_TOKENS = 1_500;

const lengthOf = (value: unknown) => (value === undefined ? 0 : JSON.stringify(value).length);

function messageTokens(message: ModelMessage): number {
  // Some providers repeat the calls in what they need back, others do not.
  const extra =
    message.role === 'assistant'
      ? Math.max(lengthOf(message.providerState?.items), lengthOf(message.toolCalls))
      : 0;
  const photos =
    typeof message.content === 'string'
      ? 0
      : message.content.filter((part) => part.type === 'image').length;
  return estimateTokens(textOf(message)) + Math.ceil(extra / 3.5) + photos * PHOTO_TOKENS;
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
