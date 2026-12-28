import { AppError } from '@jarvis/shared';
import { API, NO_CITATIONS, type Approval, type Message } from '@jarvis/types';
import { AppState } from 'react-native';
import { i18n } from '@/i18n';
import type * as Events from '@/services/events';
import { onUserEvent } from '@/services/events';
import { askSystem } from '@/services/on-screen';
import { endSession } from '@/services/session';
import type { ProviderEvent } from '@/services/voice/audio-link';
import { hangUp, interrupt, setMuted, startCall, useCall } from '@/services/voice/call';
import { signIn } from './support';

const SESSION = '5d1a3f9e-6c0b-4b3e-9a55-0000000000aa';
const CONVERSATION = '5d1a3f9e-6c0b-4b3e-9a55-0000000000bb';

const message: Message = {
  id: '5d1a3f9e-6c0b-4b3e-9a55-0000000000dd',
  conversationId: CONVERSATION,
  role: 'user',
  content: '',
  agentId: null,
  runId: null,
  source: 'voice',
  attachments: [],
  activities: [],
  correction: null,
  citations: NO_CITATIONS,
  createdAt: '2026-01-01T00:00:00.000Z',
};

interface Line {
  sent: { type: string; item?: { output?: string; content?: { text: string }[] } }[];
  answer: string | null;
  muted: boolean;
  closed: boolean;
  open: () => void;
  say: (event: ProviderEvent) => void;
  lose: () => void;
}
/** The connection with the provider, as the test sees it from the other end. */
let mockLine: Line;
let mockMicrophone = true;
/** The system is still waiting for an answer about the earphones. */
let mockQuestion: () => Promise<void>;
jest.mock('@/services/voice/platform', () => ({
  allowMicrophone: async () => mockMicrophone,
  allowEarphones: () => mockQuestion(),
  setSpeaker: () => undefined,
}));
jest.mock('@/services/voice/audio-link', () => ({
  openAudioLink: async (handlers: {
    onOpen: () => void;
    onEvent: (event: ProviderEvent) => void;
    onLost: () => void;
  }) => {
    const line: Line = {
      sent: [],
      answer: null,
      muted: false,
      closed: false,
      open: handlers.onOpen,
      say: handlers.onEvent,
      lose: handlers.onLost,
    };
    mockLine = line;
    return {
      offer: 'offer',
      accept: async (answer: string) => void (line.answer = answer),
      send: (event: Line['sent'][number]) => void line.sent.push(event),
      setMuted: (muted: boolean) => void (line.muted = muted),
      levels: async () => ({ input: 0, output: 0 }),
      close: () => void (line.closed = true),
    };
  },
}));

let userEvent: ((event: never) => void) | undefined;
jest.mock('@/services/events', () => {
  const actual = jest.requireActual<typeof Events>('@/services/events');
  return { ...actual, onUserEvent: jest.fn(actual.onUserEvent) };
});
// The call listens to them from the moment it is loaded.
const listeners = jest.mocked(onUserEvent).mock.calls.map(([listener]) => listener);
userEvent = (event) => listeners.forEach((listener) => listener(event));
const appStateListeners = jest
  .mocked(AppState.addEventListener)
  .mock.calls.map(([, listener]) => listener as (state: string) => void);

const call = () => useCall.getState();
const wait = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  jest.useFakeTimers();
  mockMicrophone = true;
  mockQuestion = async () => undefined;
  server.reset();
  server
    .on(API.createVoiceSession, () => ({
      id: SESSION,
      conversationId: CONVERSATION,
      token: 'temporary-token',
      tokenExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      maxDurationSeconds: 600,
    }))
    .on(API.connectVoiceSession, { answer: 'answer' })
    .on(API.sendVoiceHeartbeat, { remainingSeconds: 580 })
    .on(API.addVoiceTranscript, ({ body }) => {
      const { role, text } = body as { role: 'user' | 'assistant'; text: string };
      return { ...message, role, content: text.trim() };
    })
    .on(API.endVoiceSession);
  await i18n.changeLanguage('it');
  await signIn('first', 600);
});
afterEach(async () => {
  hangUp();
  await wait();
  await endSession();
  jest.useRealTimers();
});

async function talk() {
  const starting = startCall(null);
  await wait();
  await starting;
  mockLine.open();
}

describe('a call', () => {
  it('connects with a temporary token and never sees a key of the provider', async () => {
    await talk();
    expect(server.received(API.connectVoiceSession)).toMatchObject([
      { params: { id: SESSION }, body: { token: 'temporary-token', offer: 'offer' } },
    ]);
    expect(mockLine.answer).toBe('answer');
    expect(call()).toMatchObject({
      status: 'listening',
      conversationId: CONVERSATION,
      remainingSeconds: 600,
    });
  });

  it('shows who is speaking and keeps what was said', async () => {
    await talk();
    mockLine.say({ type: 'input_audio_buffer.speech_stopped' });
    expect(call().status).toBe('thinking');
    mockLine.say({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'one',
      transcript: ' Che ore sono? ',
    });
    mockLine.say({ type: 'response.created' });
    mockLine.say({ type: 'output_audio_buffer.started' });
    for (const delta of ['Sono ', 'le nove.']) {
      mockLine.say({ type: 'response.output_audio_transcript.delta', item_id: 'two', delta });
    }
    expect(call()).toMatchObject({
      status: 'speaking',
      userText: 'Che ore sono?',
      answer: 'Sono le nove.',
    });
    mockLine.say({
      type: 'response.output_audio_transcript.done',
      item_id: 'two',
      transcript: 'Sono le nove.',
    });
    mockLine.say({ type: 'response.done', response: {} });
    mockLine.say({ type: 'output_audio_buffer.stopped' });
    expect(call().status).toBe('listening');
    await wait();
    expect(server.received(API.addVoiceTranscript).map(({ body }) => body)).toEqual([
      { itemId: 'one', role: 'user', text: ' Che ore sono? ' },
      { itemId: 'two', role: 'assistant', text: 'Sono le nove.' },
    ]);
  });

  it('can be interrupted while it speaks', async () => {
    await talk();
    mockLine.say({ type: 'response.created' });
    interrupt();
    expect(mockLine.sent.map(({ type }) => type)).toEqual([
      'response.cancel',
      'output_audio_buffer.clear',
    ]);
    mockLine.sent.length = 0;
    mockLine.say({ type: 'response.done', response: { status: 'cancelled' } });
    // Nothing to cancel any more: the provider would answer with an error.
    interrupt();
    expect(mockLine.sent.map(({ type }) => type)).toEqual(['output_audio_buffer.clear']);
  });

  it('closes the microphone while muted', async () => {
    await talk();
    setMuted(true);
    expect(mockLine.muted).toBe(true);
    expect(call().muted).toBe(true);
  });
});

describe('the end of a call', () => {
  it('is told to the server when the user hangs up', async () => {
    await talk();
    hangUp();
    await wait();
    expect(mockLine.closed).toBe(true);
    expect(call()).toMatchObject({ status: 'ended', reason: null });
    expect(server.received(API.endVoiceSession)).toHaveLength(1);
    await wait(60_000);
    expect(server.received(API.sendVoiceHeartbeat)).toEqual([]);
  });

  it('comes with the minutes of the day', async () => {
    await talk();
    await wait(20_000);
    expect(call().remainingSeconds).toBe(580);
    server.on(API.sendVoiceHeartbeat, { remainingSeconds: 0 });
    await wait(20_000);
    expect(call()).toMatchObject({ status: 'ended', reason: i18n.t('voice.limit') });
    expect(mockLine.closed).toBe(true);
  });

  it('does not come from a missed beat, but from a session closed elsewhere', async () => {
    await talk();
    server.offline = true;
    await wait(20_000);
    expect(call().status).toBe('listening');
    server.offline = false;
    server.on(API.sendVoiceHeartbeat, () => {
      throw new AppError('conflict', 'La conversazione è terminata');
    });
    await wait(20_000);
    expect(call()).toMatchObject({ status: 'ended', reason: 'La conversazione è terminata' });
  });

  it('comes when the app leaves the screen or the connection is lost', async () => {
    await talk();
    appStateListeners.forEach((listener) => listener('background'));
    expect(call()).toMatchObject({ status: 'ended', reason: i18n.t('voice.background') });
    await wait();
    await talk();
    mockLine.lose();
    expect(call()).toMatchObject({ status: 'ended', reason: i18n.t('voice.lost') });
  });

  it('does not come when Android hides the app to ask for a permission or for the code', async () => {
    let answer = () => {};
    const ask = () => askSystem(() => new Promise<void>((resolve) => (answer = resolve)));
    const leave = () => appStateListeners.forEach((listener) => listener('background'));
    mockQuestion = ask;
    const starting = startCall(null);
    await wait();
    leave();
    expect(call().status).toBe('connecting');
    // Nothing is opened until the user has answered.
    expect(server.received(API.createVoiceSession)).toEqual([]);
    answer();
    await wait();
    await starting;
    mockLine.open();
    void ask();
    leave();
    expect(call().status).toBe('listening');
    answer();
    await wait();
    leave();
    expect(call().status).toBe('ended');
  });

  it('can come before the beginning', async () => {
    const starting = startCall(null);
    hangUp();
    await wait();
    await starting;
    expect(call().status).toBe('ended');
    expect(server.received(API.createVoiceSession)).toEqual([]);
  });

  it('says why a call cannot start', async () => {
    mockMicrophone = false;
    await startCall(null);
    expect(call()).toMatchObject({ status: 'ended', reason: i18n.t('voice.noMicrophone') });
    server.on(API.createVoiceSession, () => {
      throw new AppError('quota_exceeded', 'Hai finito i minuti di oggi');
    });
    mockMicrophone = true;
    const starting = startCall(null);
    await wait();
    await starting;
    expect(call()).toMatchObject({ status: 'ended', reason: 'Hai finito i minuti di oggi' });
  });
});

describe('the tools of a call', () => {
  const approval = {
    id: '5d1a3f9e-6c0b-4b3e-9a55-0000000000cc',
    status: 'pending',
  } as Approval;
  const ask = (name: string, id = 'call-1') =>
    mockLine.say({
      type: 'response.done',
      response: {
        output: [{ type: 'function_call', call_id: id, name, arguments: '{"a":1}' }],
      },
    });
  const sent = () => mockLine.sent.map(({ type }) => type);

  it('run on the server, then JARVIS speaks about the result', async () => {
    server.on(API.callVoiceTool, { status: 'completed', output: 'Nessun impegno' });
    await talk();
    mockLine.say({ type: 'response.created' });
    ask('calendar_list_events');
    await wait();
    expect(server.received(API.callVoiceTool)[0]?.body).toEqual({
      callId: 'call-1',
      name: 'calendar_list_events',
      arguments: '{"a":1}',
    });
    expect(sent()).toEqual(['conversation.item.create', 'response.create']);
    expect(mockLine.sent[0]?.item?.output).toBe('Nessun impegno');
  });

  it('that fail are explained to JARVIS, which stays on the line', async () => {
    server.on(API.callVoiceTool, () => {
      throw new AppError('integration_error', 'Il calendario non risponde');
    });
    await talk();
    ask('calendar_list_events');
    await wait();
    expect(mockLine.sent[0]?.item?.output).toBe('Errore: Il calendario non risponde');
    expect(call().status).not.toBe('ended');
  });

  it('never ask for two answers together', async () => {
    server.on(API.callVoiceTool, { status: 'completed', output: 'Fatto' });
    await talk();
    ask('todo_create');
    // The user has spoken in the meantime and the provider is already answering.
    mockLine.say({ type: 'response.created' });
    await wait();
    expect(sent()).toEqual(['conversation.item.create']);
    mockLine.say({ type: 'response.done', response: {} });
    await wait();
    expect(sent()).toEqual(['conversation.item.create', 'response.create']);
  });

  it('that need the user wait for the decision, and the result is told as news', async () => {
    server.on(API.callVoiceTool, () => {
      throw new AppError('internal_error', 'unused');
    });
    await talk();
    useCall.setState({ approvals: [approval] });
    userEvent?.({
      type: 'approval.resolved',
      approval: { ...approval, status: 'approved' },
      voiceOutput: null,
    } as never);
    // Approved, but not done yet.
    expect(call().approvals).toHaveLength(1);
    userEvent?.({
      type: 'approval.resolved',
      approval: { ...approval, status: 'approved' },
      voiceOutput: 'Email inviata',
    } as never);
    expect(call().approvals).toEqual([]);
    expect(mockLine.sent[0]?.item?.content?.[0]?.text).toContain('Email inviata');
    expect(sent()).toEqual(['conversation.item.create', 'response.create']);
  });
});
