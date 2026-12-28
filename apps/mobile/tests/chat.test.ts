import { ConnectionError } from '@jarvis/shared';
import {
  API,
  NO_CITATIONS,
  type Correction,
  type Endpoint,
  type Message,
  type RunEvent,
  type UserEvent,
} from '@jarvis/types';
import { AppState } from 'react-native';
import type * as Events from '@/services/events';
import { i18n } from '@/i18n';
import { followUserEvents } from '@/services/events';
import { keyOf, queryClient } from '@/services/query';
import { api, endSession } from '@/services/session';
import { discard, retry, send, useChat, watchConversation, type Outgoing } from '@/stores/chat';
import { signIn } from './support';

jest.mock('@/services/events', () => {
  const network = { held: false, reconnect: () => {} };
  return {
    ...jest.requireActual<typeof Events>('@/services/events'),
    streamsHeld: () => network.held,
    onReconnect: (listener: () => void) => (network.reconnect = listener),
    network,
  };
});
const { network } = jest.requireMock<{ network: { held: boolean; reconnect: () => void } }>(
  '@/services/events',
);

const CONVERSATION = '5d1a3f9e-6c0b-4b3e-9a55-0000000000bb';
const RUN = '5d1a3f9e-6c0b-4b3e-9a55-0000000000ee';
const ANOTHER_RUN = '5d1a3f9e-6c0b-4b3e-9a55-0000000000ff';
const BUSY = { code: 'ai_unavailable', message: 'Servizio occupato' } as const;
const message: Message = {
  id: '5d1a3f9e-6c0b-4b3e-9a55-0000000000dd',
  conversationId: CONVERSATION,
  role: 'assistant',
  content: 'Ecco qua.',
  agentId: 'personal',
  runId: RUN,
  source: 'text',
  attachments: [],
  activities: [],
  correction: null,
  citations: NO_CITATIONS,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const say = (content: string) => ({ content, attachments: [] });
const started: RunEvent = {
  type: 'run.started',
  runId: RUN,
  agentId: 'personal',
  userMessage: null,
};
const written = (text: string): RunEvent => ({
  type: 'run.snapshot',
  runId: RUN,
  status: 'running',
  text,
  activities: [],
});
const completed: RunEvent = { type: 'run.completed', runId: RUN, message };

/** The connections the app has opened, as the server sees them. */
interface Line {
  endpoint: Endpoint;
  params: { id: string };
  query: { live: boolean };
  body?: {
    content: string;
    attachments: { kind: string; id: string }[];
    correction: Correction | null;
    clientMessageId: string;
  };
  say: (event: RunEvent) => void;
  end: (error?: Error) => void;
  left: boolean;
}
let lines: Line[];
const last = () => lines.at(-1) as Line;
const lost = () => new ConnectionError(new Error('lost'));
const live = () => useChat.getState().live[CONVERSATION];
const wait = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  await i18n.changeLanguage('it');
  jest.useFakeTimers();
  lines = [];
  network.held = false;
  server.reset();
  server.on(API.getActiveRun, { run: null });
  await signIn('first', 600);
  jest.spyOn(api, 'stream').mockImplementation((endpoint, onEvent, ...[input, options]) => {
    const { params, query, body } = (input ?? {}) as unknown as Line;
    return new Promise((resolve, reject) => {
      const end = (error?: Error) => (error ? reject(error) : resolve());
      const say = onEvent as Line['say'];
      const line: Line = { endpoint, params, query, say, end, left: false };
      if (body) line.body = body;
      options?.signal?.addEventListener('abort', () => {
        line.left = true;
        resolve();
      });
      lines.push(line);
    });
  });
});
afterEach(async () => {
  await endSession();
  queryClient.clear();
  jest.useRealTimers();
});

describe('a message', () => {
  it('that may not have arrived leaves again by itself, once, and is never written twice', async () => {
    void send(CONVERSATION, say('Ciao'));
    last().end(lost());
    await wait(600);
    expect(lines).toHaveLength(2);
    expect(last().endpoint).toBe(API.sendMessage);
    last().end(lost());
    await wait(60_000);
    expect(lines).toHaveLength(2);
    expect(live()).toMatchObject({ phase: 'failed', pending: { content: 'Ciao' } });

    void retry(CONVERSATION);
    expect(new Set(lines.map(({ body }) => body?.clientMessageId)).size).toBe(1);
    last().say(started);
    last().say(completed);
    last().end();
    await wait();
    expect(live()).toBeUndefined();
  });

  it('gives back its files too, when it has not left and has to be corrected', async () => {
    const message: Outgoing = {
      content: 'Che cos’è?',
      attachments: [
        { kind: 'image', id: RUN, name: 'gatto.jpg', width: 40, height: 30 },
        { kind: 'document', id: ANOTHER_RUN, name: 'Contratto.pdf' },
      ],
    };
    void send(CONVERSATION, message);
    expect(last().body).toMatchObject({
      content: 'Che cos’è?',
      attachments: [
        { kind: 'image', id: RUN },
        { kind: 'document', id: ANOTHER_RUN },
      ],
    });
    last().end(lost());
    await wait(600);
    last().end(lost());
    await wait();
    expect(live()).toMatchObject({ phase: 'failed', pending: message });
    expect(discard(CONVERSATION)).toEqual(message);
    expect(live()).toBeUndefined();
  });

  it('says which answer it corrects, also when it leaves again', async () => {
    const correction = { messageId: message.id, reason: 'wrong' } as const;
    void send(CONVERSATION, { ...say('È Canberra'), correction });
    expect(live()?.pending).toMatchObject({ content: 'È Canberra', correction });
    last().end(lost());
    await wait(600);
    last().end(lost());
    await wait();
    void retry(CONVERSATION);
    expect(lines.map(({ body }) => body)).toEqual(
      lines.map(() => ({
        content: 'È Canberra',
        attachments: [],
        correction,
        clientMessageId: lines[0]?.body?.clientMessageId,
      })),
    );
    expect(lines).toHaveLength(3);
    void send(CONVERSATION, say('Grazie'));
    expect(last().body).toMatchObject({ correction: null });
  });

  it('is not lost when the app comes back while it waits to leave', async () => {
    const leave = watchConversation(CONVERSATION);
    void send(CONVERSATION, say('Ciao'));
    last().end(lost());
    await wait(100);
    network.reconnect();
    await wait(1_000);
    expect(live()).toMatchObject({ phase: 'sending', pending: { content: 'Ciao' } });
    expect(last().body?.content).toBe('Ciao');
    leave();
  });
});

describe('an answer whose connection is lost', () => {
  it('is read again, and never asked for a second time', async () => {
    void send(CONVERSATION, say('Ciao'));
    last().say(started);
    last().end(lost());
    for (const pause of [500, 2_000, 5_000, 10_000, 20_000]) {
      await wait(pause);
      expect(last().endpoint).toBe(API.watchRun);
      last().end(lost());
    }
    await wait();
    expect(lines).toHaveLength(6);
    expect(live()).toMatchObject({ phase: 'failed', error: { code: 'offline' } });

    void retry(CONVERSATION);
    expect(last().endpoint).toBe(API.watchRun);
    last().say(written('Ecco'));
    expect(live()).toMatchObject({ phase: 'running', text: 'Ecco', error: null });
    last().say(completed);
    last().end();
    await wait();
    expect(live()).toBeUndefined();
    expect(useChat.getState().answered?.message).toEqual(message);
  });

  it('can be asked for again after a failure, and the new request does not get lost', async () => {
    const failed = () => last().say({ type: 'run.failed', runId: RUN, error: BUSY });
    void send(CONVERSATION, say('Ciao'));
    last().say(started);
    failed();
    last().end();
    await wait();
    expect(live()).toMatchObject({ phase: 'failed', error: BUSY });

    void retry(CONVERSATION);
    last().end(lost());
    await wait(600);
    // Watching the answer that failed would only say again that it failed.
    expect(lines.map(({ endpoint }) => endpoint).slice(1)).toEqual([API.retryRun, API.retryRun]);
    last().say({ ...started, runId: ANOTHER_RUN });
    last().end(lost());
    await wait(600);
    expect(last()).toMatchObject({ endpoint: API.watchRun, params: { id: ANOTHER_RUN } });
  });

  it('explains a failure in the language of the app', async () => {
    await i18n.changeLanguage('en');
    void send(CONVERSATION, say('Hello'));
    last().say(started);
    last().say({ type: 'run.failed', runId: RUN, error: BUSY });
    expect(live()?.error).toEqual({
      code: 'ai_unavailable',
      message: 'Artificial intelligence is unavailable. Try again shortly.',
    });
  });

  it('is not looked for while the app is not visible', async () => {
    const before = AppState.currentState;
    void send(CONVERSATION, say('Ciao'));
    last().say(started);
    AppState.currentState = 'background';
    last().end(lost());
    await wait(3_600_000);
    expect(lines).toHaveLength(1);
    const [, comeBack] = jest.mocked(AppState.addEventListener).mock.calls.at(-1) ?? [];
    AppState.currentState = 'active';
    comeBack?.('active');
    await wait();
    expect(last().endpoint).toBe(API.watchRun);
    AppState.currentState = before;
  });

  it('is being written also for who opens the conversation on a bad network', async () => {
    server.on(API.getActiveRun, { run: { id: RUN, status: 'running' } });
    const leave = watchConversation(CONVERSATION);
    await wait();
    expect(live()).toMatchObject({ phase: 'running', runId: RUN });
    last().end(lost());
    await wait(600);
    expect(lines).toHaveLength(2);
    last().say(written('Ecco'));
    expect(live()?.text).toBe('Ecco');
    leave();
  });

  it('is over when the server says that nothing is being written', async () => {
    const leave = watchConversation(CONVERSATION);
    void send(CONVERSATION, say('Ciao'));
    last().say(started);
    last().end(lost());
    await wait(60);
    network.reconnect();
    await wait(60);
    expect(live()).toBeUndefined();
    leave();
  });
});

describe('an answer begun elsewhere', () => {
  it('is followed where its conversation is open, and there for who comes back to it', async () => {
    const stopFollowing = followUserEvents();
    const channel = last();
    const tell = (status: 'running' | 'completed') => {
      const event: UserEvent = {
        type: 'run.updated',
        runId: RUN,
        conversationId: CONVERSATION,
        status,
      };
      channel.say(event as never);
    };
    const messages = keyOf(API.listMessages, { params: { id: CONVERSATION }, query: {} });
    const read = () => queryClient.setQueryData(messages, { pages: [], pageParams: [] });
    read();
    tell('completed');
    expect(queryClient.getQueryState(messages)?.isInvalidated).toBe(true);
    // Nobody is looking at it: a connection would be wasted.
    expect(last()).toBe(channel);
    expect(live()).toBeUndefined();

    read();
    const leave = watchConversation(CONVERSATION);
    await wait();
    tell('running');
    expect(last()).toMatchObject({ endpoint: API.watchRun, params: { id: RUN } });
    expect(queryClient.getQueryState(messages)?.isInvalidated).toBe(true);
    leave();
    stopFollowing();
  });
});

describe('where streams are held back', () => {
  it('the answer is read again and again until its end', async () => {
    void send(CONVERSATION, say('Ciao'));
    expect(last().query).toEqual({ live: true });
    // The channel of the user finds out, while the message has had no sign of life.
    network.held = true;
    network.reconnect();
    expect(lines[0]?.left).toBe(true);
    expect(last()).toMatchObject({
      endpoint: API.sendMessage,
      query: { live: false },
      body: { clientMessageId: lines[0]?.body?.clientMessageId },
    });
    last().say(started);
    for (const text of ['Ec', 'Ecco', 'Ecco qua']) {
      last().say(written(text));
      last().end();
      expect(live()?.text).toBe(text);
      await wait(1_900);
      const before = lines.length;
      await wait(200);
      expect(lines).toHaveLength(before + 1);
      expect(last()).toMatchObject({ endpoint: API.watchRun, query: { live: false } });
    }
    // A slow answer is not cut by a channel that opens again every few seconds.
    network.reconnect();
    expect(last().left).toBe(false);
    last().say(completed);
    last().end();
    await wait(60_000);
    expect(live()).toBeUndefined();
    expect(last().left).toBe(false);
  });
});
