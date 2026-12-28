import { createRunState, type RunState } from '@jarvis/agent-sdk';
import { estimateTokens } from '@jarvis/shared';
import type { ConversationRepository, MessageRow } from '../database/conversations';

const HISTORY_MESSAGES = 120;
const HISTORY_TOKENS = 24_000;

/** What a run knows of a conversation when it begins. */
export async function openingState(
  conversations: ConversationRepository,
  conversation: { id: string; summarized_seq: number } | null,
): Promise<RunState> {
  if (!conversation) return stateFrom([]);
  const { id, summarized_seq: seq } = conversation;
  return stateFrom(await conversations.messagesAfter(id, seq, HISTORY_MESSAGES));
}

/** Recent messages within the budget. The ones left out are in the summary, or soon will be. */
function stateFrom(history: readonly MessageRow[]): RunState {
  let start = history.length;
  let tokens = 0;
  while (start > 0) {
    tokens += estimateTokens((history[start - 1] as MessageRow).content);
    if (tokens > HISTORY_TOKENS && start < history.length) break;
    start -= 1;
  }
  const visible = history.slice(start);
  return createRunState(
    visible.map((message) => ({ role: message.role, content: message.content })),
    { untrustedSources: [...new Set(visible.flatMap((message) => message.untrusted_sources))] },
  );
}
