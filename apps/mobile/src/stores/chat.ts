import { AppError, ConnectionError, isAppError } from '@jarvis/shared';
import {
  API,
  RUN_STOP_EVENTS,
  type Attachment,
  type Correction,
  type ErrorCode,
  type Message,
  type Page,
  type RunEvent,
  type ToolActivity,
} from '@jarvis/types';
import { create } from 'zustand';
import { describeError } from '@/services/errors';
import { onReconnect, onUserEvent, streamsHeld } from '@/services/events';
import { newId } from '@/services/id';
import { onScreen } from '@/services/on-screen';
import { editPages, refresh } from '@/services/query';
import { api, onSessionEnd } from '@/services/session';

/** Pieces of text are shown together this often, so that long answers don't slow the phone down. */
const FLUSH_MS = 60;
/** Pauses before each new attempt, when nothing arrives. */
const RECOVERY_MS = [500, 2_000, 5_000, 10_000, 20_000] as const;
/** How often an answer is read again where it cannot be followed while it is written. */
const POLL_MS = 2_000;

/** What a person writes, with what goes with it. */
export interface Outgoing {
  content: string;
  attachments: Attachment[];
  /** Which answer it corrects, and why. */
  correction?: Correction;
  /** Said aloud: the answer will be listened to. */
  spoken?: boolean;
  /** How much of the last answer had been read aloud when the user talked over it. */
  heard?: number | null;
}

export interface LiveRun {
  phase: 'sending' | 'running' | 'awaiting_approval' | 'failed';
  runId: string | null;
  text: string;
  activities: ToolActivity[];
  /** What the user wrote, until the server confirms it. */
  pending: (Outgoing & { id: string }) | null;
  /** When it is `offline` the answer may have been written all the same. */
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

type Open = (
  onEvent: (event: RunEvent) => void,
  options: { live: boolean; signal: AbortSignal },
) => Promise<void>;
interface Stream {
  open: Open;
  connection: AbortController;
  /** Waits for what happens next, instead of only reading how things are. */
  live: boolean;
  /** Null until the server answers a request that begins one. */
  runId: string | null;
  heard: boolean;
}
const streams = new Map<string, Stream>();
/** The conversations on the screen. For an instant two pages can be about the same one. */
const watching = new Set<{ id: string }>();
const isWatched = (id: string): boolean => [...watching].some((page) => page.id === id);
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

/** A new message of JARVIS, which may have to be read aloud. */
function receive(message: Message): void {
  insertMessage(message);
  useChat.setState({ answered: { message, at: Date.now() } });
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
        refresh(API.listApprovals);
        break;
      case 'run.completed':
        if (timer) clearTimeout(timer);
        if (event.message) {
          receive(event.message);
        }
        update(conversationId, null);
        break;
      case 'run.failed':
        flush();
        fail(conversationId, new AppError(event.error.code, event.error.message));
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

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Follows a stream to its end, and goes back to the run when the connection drops. */
async function follow(
  conversationId: string,
  open: Open,
  runId: string | null = null,
  attempt = 0,
): Promise<void> {
  streams.get(conversationId)?.connection.abort();
  const connection = new AbortController();
  const stream: Stream = { open, connection, live: !streamsHeld(), runId, heard: false };
  streams.set(conversationId, stream);
  const { signal } = connection;
  const { onEvent, isFinished } = reader(conversationId);
  let failure: unknown = null;
  try {
    await open(
      (event) => {
        stream.heard = true;
        stream.runId = event.runId;
        if (!signal.aborted) onEvent(event);
      },
      { live: stream.live, signal },
    );
  } catch (error) {
    failure = error;
  }
  if (streams.get(conversationId) === stream) streams.delete(conversationId);
  if (signal.aborted || isFinished()) return;

  if (failure && !(failure instanceof ConnectionError)) {
    fail(conversationId, failure);
  } else if (stream.runId) {
    // The answer goes on without us: the app asks for it again as soon as it can.
    await recover(conversationId, stream.runId, stream.heard ? 0 : attempt);
  } else if (attempt === 0) {
    // The request may have arrived or not. The server recognises it and never does it twice.
    const live = liveOf(conversationId);
    await pause(RECOVERY_MS[0]);
    if (!streams.has(conversationId) && live && liveOf(conversationId) === live) {
      await follow(conversationId, open, null, 1);
    }
  } else {
    fail(conversationId, failure ?? new ConnectionError(null));
  }
}

function fail(conversationId: string, error: unknown): void {
  const code = isAppError(error) ? error.code : 'offline';
  update(conversationId, { phase: 'failed', error: { code, message: describeError(error) } });
}

async function recover(conversationId: string, runId: string, attempt: number): Promise<void> {
  const delay = RECOVERY_MS[attempt];
  if (delay === undefined) return fail(conversationId, new ConnectionError(null));
  await pause(streamsHeld() ? Math.max(delay, POLL_MS) : delay);
  // The system cuts the connections of apps that are not visible.
  await onScreen();
  if (streams.has(conversationId) || liveOf(conversationId)?.runId !== runId) return;
  await watch(conversationId, runId, attempt + 1);
}

async function watch(conversationId: string, runId: string, attempt = 0): Promise<void> {
  const current = liveOf(conversationId);
  if (current?.runId !== runId) {
    const pending = current?.pending ?? null;
    update(conversationId, { ...IDLE, phase: 'running', runId, pending });
  }
  const params = { id: runId };
  await follow(
    conversationId,
    (onEvent, { live, signal }) =>
      api.stream(API.watchRun, onEvent, { params, query: { live } }, { signal }),
    runId,
    attempt,
  );
}

/** Keeps a conversation on the screen up to date, also when another device writes in it. */
export function watchConversation(id: string): () => void {
  const page = { id };
  watching.add(page);
  void resume(id);
  return () => watching.delete(page);
}

/** Connects to the answer being written, if there is one. */
export async function resume(conversationId: string): Promise<void> {
  if (streams.has(conversationId)) return;
  const active = await api
    .call(API.getActiveRun, { params: { id: conversationId } })
    .catch(() => null);
  if (!active || streams.has(conversationId)) return;
  const live = liveOf(conversationId);
  if (active.run) {
    void watch(conversationId, active.run.id);
  } else if (live && !live.pending && (live.phase !== 'failed' || live.error?.code === 'offline')) {
    // It ended while we were away.
    update(conversationId, null);
    refresh(API.listMessages);
  }
}

export async function send(conversationId: string, message: Outgoing, id = newId()): Promise<void> {
  const givesUp = liveOf(conversationId)?.phase === 'awaiting_approval';
  const { content, attachments, correction = null, spoken = false, heard = null } = message;
  update(conversationId, { ...IDLE, phase: 'sending', pending: { ...message, id } });
  const params = { id: conversationId };
  const body = {
    content,
    attachments: attachments.map(({ kind, id }) => ({ kind, id })),
    correction,
    ...(spoken ? { spoken, heard } : {}),
    clientMessageId: id,
  };
  await follow(conversationId, (onEvent, { live, signal }) =>
    api.stream(
      API.sendMessage,
      (event) => {
        onEvent(event);
        // The request that was waiting goes away, and what had been said before it becomes a message.
        if (givesUp && event.type === 'run.started') refresh(API.listApprovals, API.listMessages);
      },
      { params, query: { live }, body },
      { signal },
    ),
  );
}

/** Sends again what did not leave, or asks for another answer. */
export async function retry(conversationId: string): Promise<void> {
  const failed = liveOf(conversationId);
  if (!failed) return;
  if (failed.pending) return send(conversationId, failed.pending, failed.pending.id);
  if (!failed.runId) return;
  const params = { id: failed.runId };
  ended.delete(conversationId);
  update(conversationId, { ...IDLE, phase: 'running', runId: failed.runId });
  if (failed.error?.code === 'offline') return watch(conversationId, failed.runId);
  await follow(conversationId, (onEvent, { live, signal }) =>
    api.stream(API.retryRun, onEvent, { params, query: { live } }, { signal }),
  );
}

export async function stop(conversationId: string): Promise<void> {
  const runId = liveOf(conversationId)?.runId;
  if (runId) await api.call(API.cancelRun, { params: { id: runId } });
}

/** Forgets a message that did not leave, and gives it back to be corrected. */
export function discard(conversationId: string): Outgoing {
  const { content = '', attachments = [] } = liveOf(conversationId)?.pending ?? {};
  update(conversationId, null);
  return { content, attachments };
}

onReconnect(() => {
  // The channel has just found that streams are held back: those already open are of no use.
  for (const [conversationId, { open, live, runId, heard }] of [...streams]) {
    if (streamsHeld() && live && !heard) void follow(conversationId, open, runId);
  }
  watching.forEach(({ id }) => void resume(id));
});

onUserEvent((event) => {
  if (event.type === 'message.created') receive(event.message);
  if (event.type !== 'run.updated' || !event.conversationId) return;
  // A decision has set the run going again, or another device has written.
  const { conversationId, runId, status } = event;
  const live = liveOf(conversationId);
  const known =
    streams.has(conversationId) ||
    (ended.get(conversationId) === runId && status !== 'running') ||
    (live?.phase === 'awaiting_approval' && status === 'awaiting_approval');
  if (known || !(live || isWatched(conversationId))) return;
  if (!live) refresh(API.listMessages);
  void watch(conversationId, runId);
});

onSessionEnd(() => {
  for (const { connection } of streams.values()) connection.abort();
  streams.clear();
  ended.clear();
  useChat.setState({ live: {}, answered: null });
});
