import { ConnectionError, isAppError } from '@jarvis/shared';
import {
  API,
  RUN_STOP_EVENTS,
  type ErrorCode,
  type Message,
  type Page,
  type RunEvent,
  type ToolActivity,
} from '@jarvis/types';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { describeError } from '@/services/errors';
import { onUserEvent } from '@/services/events';
import { newId } from '@/services/id';
import { editPages, refresh } from '@/services/query';
import { api, onSessionEnd } from '@/services/session';

/** Pieces of text are shown together this often, so that long answers don't slow the phone down. */
const FLUSH_MS = 60;

export interface LiveRun {
  phase: 'sending' | 'running' | 'awaiting_approval' | 'failed';
  runId: string | null;
  text: string;
  activities: ToolActivity[];
  /** What the user wrote, until the server confirms it. */
  pending: { id: string; content: string } | null;
  error: { code: ErrorCode | 'offline'; message: string } | null;
}
const IDLE: Omit<LiveRun, 'phase'> = {
  runId: null,
  text: '',
  activities: [],
  pending: null,
  error: null,
};

interface ChatState {
  /** Answers being written, by conversation. */
  live: Record<string, LiveRun>;
  /** The last answer that arrived, until the page of its conversation says it. */
  answered: { message: Message; at: number } | null;
}
export const useChat = create<ChatState>(() => ({ live: {}, answered: null }));

const streams = new Map<string, AbortController>();
/** Conversations on the screen. */
const watched = new Set<string>();
/** The last run followed to its end, by conversation. */
const ended = new Map<string, string>();

const messagesOf = (conversationId: string) => ({ params: { id: conversationId }, query: {} });

function update(conversationId: string, change: Partial<LiveRun> | null): void {
  useChat.setState(({ live }) => {
    const { [conversationId]: current, ...others } = live;
    if (!change) return { live: others };
    return {
      live: { ...others, [conversationId]: { phase: 'running', ...IDLE, ...current, ...change } },
    };
  });
}
const liveOf = (conversationId: string) => useChat.getState().live[conversationId];

/** Adds a message to the list on the screen, unless it is there already. */
export function insertMessage(message: Message): void {
  editPages<typeof API.listMessages, Message>(
    API.listMessages,
    messagesOf(message.conversationId),
    (pages: Page<Message>[]) => {
      const known = pages.some((page) => page.items.some((item) => item.id === message.id));
      const [first, ...rest] = pages;
      if (known || !first) return pages;
      return [{ ...first, items: [message, ...first.items] }, ...rest];
    },
  );
}

/** Applies the events of a run. Several pieces of text become one change of the screen. */
function reader(conversationId: string) {
  let text = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let finished = false;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    update(conversationId, { text });
  };
  const onEvent = (event: RunEvent) => {
    finished = RUN_STOP_EVENTS.has(event.type);
    if (finished && event.type !== 'run.approval_required') ended.set(conversationId, event.runId);
    switch (event.type) {
      case 'run.started':
        if (event.userMessage) insertMessage(event.userMessage);
        update(conversationId, { runId: event.runId, phase: 'running', pending: null });
        break;
      case 'run.snapshot':
        text = event.text;
        update(conversationId, {
          runId: event.runId,
          text,
          activities: event.activities,
          phase: event.status === 'awaiting_approval' ? 'awaiting_approval' : 'running',
          pending: null,
          error: null,
        });
        break;
      case 'run.delta':
        // The position makes a repeated piece harmless.
        text = text.slice(0, event.offset) + event.text;
        timer ??= setTimeout(flush, FLUSH_MS);
        break;
      case 'run.tool': {
        flush();
        const activities = liveOf(conversationId)?.activities ?? [];
        const known = activities.some(({ callId }) => callId === event.activity.callId);
        update(conversationId, {
          activities: known
            ? activities.map((item) =>
                item.callId === event.activity.callId ? event.activity : item,
              )
            : [...activities, event.activity],
        });
        break;
      }
      case 'run.approval_required':
        flush();
        update(conversationId, { phase: 'awaiting_approval' });
        break;
      case 'run.completed':
        if (timer) clearTimeout(timer);
        if (event.message) {
          insertMessage(event.message);
          useChat.setState({ answered: { message: event.message, at: Date.now() } });
        }
        update(conversationId, null);
        break;
      case 'run.failed':
        flush();
        update(conversationId, { phase: 'failed', error: event.error });
        break;
      case 'run.cancelled':
        if (timer) clearTimeout(timer);
        update(conversationId, null);
        // The part already written becomes a message.
        refresh(API.listMessages);
        break;
    }
  };
  return { onEvent, isFinished: () => finished };
}

/** Follows a stream to its end, and goes back to the run when the connection drops. */
async function follow(
  conversationId: string,
  open: (onEvent: (event: RunEvent) => void, signal: AbortSignal) => Promise<void>,
  attempt = 0,
): Promise<void> {
  streams.get(conversationId)?.abort();
  const connection = new AbortController();
  streams.set(conversationId, connection);
  const { onEvent, isFinished } = reader(conversationId);
  let failure: unknown = null;
  let received = false;
  try {
    await open((event) => {
      received = true;
      if (!connection.signal.aborted) onEvent(event);
    }, connection.signal);
  } catch (error) {
    failure = error;
  }
  if (streams.get(conversationId) === connection) streams.delete(conversationId);
  if (connection.signal.aborted || isFinished()) return;
  const live = liveOf(conversationId);
  if (live?.runId && (!failure || failure instanceof ConnectionError)) {
    // The answer goes on without us: the app asks for it again as soon as it can.
    await recover(conversationId, received ? 0 : attempt);
  } else if (failure) {
    update(conversationId, {
      phase: 'failed',
      error: {
        code: isAppError(failure) ? failure.code : 'offline',
        message: describeError(failure),
      },
    });
  } else {
    update(conversationId, null);
  }
}

const RECOVERY_MS = [500, 2_000, 5_000, 10_000, 20_000];

async function recover(conversationId: string, attempt: number): Promise<void> {
  const delay = RECOVERY_MS[attempt];
  if (delay === undefined) {
    const message = describeError(new ConnectionError(null));
    update(conversationId, { phase: 'failed', error: { code: 'offline', message } });
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, delay));
  if (streams.has(conversationId) || !liveOf(conversationId)) return;
  // The system cuts connections of apps that are not visible: `resume` runs when it comes back.
  if (AppState.currentState === 'background') return;
  if (!(await resume(conversationId, attempt + 1))) await recover(conversationId, attempt + 1);
}

const watch = (conversationId: string, runId: string, attempt = 0) =>
  follow(
    conversationId,
    (onEvent, signal) => api.stream(API.watchRun, onEvent, { params: { id: runId } }, { signal }),
    attempt,
  );

/** Keeps a conversation on the screen up to date, also when another device writes in it. */
export function watchConversation(id: string): () => void {
  watched.add(id);
  void resume(id);
  return () => watched.delete(id);
}

/** Connects to the answer being written, if there is one. False when the server is unreachable. */
export async function resume(conversationId: string, attempt = 0): Promise<boolean> {
  if (streams.has(conversationId)) return true;
  let run;
  try {
    ({ run } = await api.call(API.getActiveRun, { params: { id: conversationId } }));
  } catch {
    return false;
  }
  if (streams.has(conversationId)) return true;
  if (run) {
    void watch(conversationId, run.id, attempt);
  } else if (liveOf(conversationId) && liveOf(conversationId)?.phase !== 'failed') {
    // It ended while we were away.
    update(conversationId, null);
    refresh(API.listMessages);
  }
  return true;
}

export async function send(conversationId: string, content: string, id = newId()) {
  update(conversationId, { ...IDLE, phase: 'sending', pending: { id, content } });
  await follow(conversationId, (onEvent, signal) =>
    api.stream(
      API.sendMessage,
      onEvent,
      { params: { id: conversationId }, body: { content, clientMessageId: id } },
      { signal },
    ),
  );
}

/** Sends again what did not leave, or asks for another answer. */
export async function retry(conversationId: string): Promise<void> {
  const live = liveOf(conversationId);
  if (!live) return;
  // With the same identifier the server never keeps two copies of the message.
  if (live.pending) return send(conversationId, live.pending.content, live.pending.id);
  if (!live.runId) return;
  const params = { id: live.runId };
  ended.delete(conversationId);
  update(conversationId, { ...IDLE, phase: 'running', runId: live.runId });
  await follow(conversationId, (onEvent, signal) =>
    api.stream(API.retryRun, onEvent, { params }, { signal }),
  );
}

export async function stop(conversationId: string): Promise<void> {
  const runId = liveOf(conversationId)?.runId;
  if (runId) await api.call(API.cancelRun, { params: { id: runId } });
}

/** Forgets a message that did not leave. Returns its text, so that it can be corrected. */
export function discard(conversationId: string): string {
  const content = liveOf(conversationId)?.pending?.content ?? '';
  update(conversationId, null);
  return content;
}

onUserEvent((event) => {
  if (event.type === 'message.created') insertMessage(event.message);
  if (event.type !== 'run.updated' || !event.conversationId) return;
  // A decision has set the run going again, or another device has written.
  const { conversationId, runId, status } = event;
  const live = liveOf(conversationId);
  const known =
    streams.has(conversationId) ||
    (ended.get(conversationId) === runId && status !== 'running') ||
    (live?.phase === 'awaiting_approval' && status === 'awaiting_approval');
  if (known || !(live || watched.has(conversationId))) return;
  if (!live) refresh(API.listMessages);
  void watch(conversationId, runId);
});

onSessionEnd(() => {
  for (const connection of streams.values()) connection.abort();
  streams.clear();
  ended.clear();
  useChat.setState({ live: {}, answered: null });
});
