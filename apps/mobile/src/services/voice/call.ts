import { ConnectionError, isAppError } from '@jarvis/shared';
import { API, type Approval } from '@jarvis/types';
import { AppState } from 'react-native';
import { makeMutable, withTiming } from 'react-native-reanimated';
import { create } from 'zustand';
import { t } from '@/i18n';
import { UserError, describeError } from '../errors';
import { onUserEvent, refreshAfterWork } from '../events';
import { systemIsAsking } from '../on-screen';
import { refresh } from '../query';
import { api, onSessionEnd } from '../session';
import { stopSpeaking } from '../speech';
import { openAudioLink, type AudioLink, type ProviderEvent } from './audio-link';
import { newSpeaker } from './floor';
import { allowEarphones, allowMicrophone, setSpeaker } from './platform';

const HEARTBEAT_MS = 20_000;
const LEVEL_MS = 90;
/** The server gives a minute and a half to the slowest tool. */
const TOOL_MS = 100_000;

export type CallStatus = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'ended';

interface CallState {
  status: CallStatus;
  conversationId: string | null;
  muted: boolean;
  speaker: boolean;
  /** The last thing said by each side. */
  userText: string;
  answer: string;
  remainingSeconds: number | null;
  /** Actions that wait for the user. */
  approvals: Approval[];
  /** Why it ended, when it was not the user who closed it. */
  reason: string | null;
}
const IDLE: CallState = {
  status: 'idle',
  conversationId: null,
  muted: false,
  speaker: true,
  userText: '',
  answer: '',
  remainingSeconds: null,
  approvals: [],
  reason: null,
};
export const useCall = create<CallState>(() => IDLE);

const isOnCall = newSpeaker({ isLong: true });
useCall.subscribe(({ status }) => isOnCall(status !== 'idle' && status !== 'ended'));

/** Loudness of who is speaking, for the nucleus. */
export const callLevel = makeMutable(0);

interface Call {
  sessionId: string | null;
  link: AudioLink | null;
  timers: ReturnType<typeof setInterval>[];
  ended: boolean;
  /** True while the provider is preparing an answer. */
  responding: boolean;
  /** Something new to talk about arrived in the meantime. */
  answerAgain: boolean;
}
let current: Call | null = null;

const set = (change: Partial<CallState>) => useCall.setState(change);

/** Opens a spoken conversation, a new one or the continuation of a chat. */
export async function startCall(conversationId: string | null): Promise<void> {
  if (current) return;
  const call: Call = {
    sessionId: null,
    link: null,
    timers: [],
    ended: false,
    responding: false,
    answerAgain: false,
  };
  current = call;
  stopSpeaking();
  useCall.setState({ ...IDLE, status: 'connecting', conversationId });
  try {
    if (!(await allowMicrophone())) throw new UserError(t('voice.noMicrophone'));
    await allowEarphones();
    if (call.ended) return;
    const session = await api.call(API.createVoiceSession, { body: { conversationId } });
    call.sessionId = session.id;
    if (call.ended) return void closeOnServer(session.id);
    set({
      conversationId: session.conversationId,
      remainingSeconds: session.maxDurationSeconds,
    });
    const link = await openAudioLink({
      onOpen: () => {
        if (!call.ended) set({ status: 'listening' });
      },
      onEvent: (event) => {
        if (!call.ended) onProviderEvent(call, event);
      },
      onLost: () => finish(call, t('voice.lost')),
    });
    call.link = link;
    if (call.ended) return link.close();
    const { answer } = await api.call(API.connectVoiceSession, {
      params: { id: session.id },
      body: { token: session.token, offer: link.offer },
    });
    if (call.ended) return;
    await link.accept(answer);
    call.timers.push(
      setInterval(() => void beat(call), HEARTBEAT_MS),
      setInterval(() => void measure(call), LEVEL_MS),
    );
  } catch (error) {
    finish(call, describeError(error));
  }
}

export function hangUp(): void {
  if (current) finish(current, null);
}

function finish(call: Call, reason: string | null): void {
  if (call.ended) return;
  call.ended = true;
  if (current === call) current = null;
  call.timers.forEach(clearInterval);
  call.link?.close();
  callLevel.set(0);
  set({ status: 'ended', reason, approvals: [] });
  if (call.sessionId) void closeOnServer(call.sessionId);
}

async function closeOnServer(sessionId: string): Promise<void> {
  // Without this the server ends the call anyway, when it stops hearing from the app.
  await api.call(API.endVoiceSession, { params: { id: sessionId } }).catch(() => undefined);
  refresh(API.listConversations, API.listMessages, API.getUsage, API.getDashboard);
}

async function beat(call: Call): Promise<void> {
  if (!call.sessionId) return;
  try {
    const params = { id: call.sessionId };
    const { remainingSeconds } = await api.call(API.sendVoiceHeartbeat, { params });
    set({ remainingSeconds });
    if (remainingSeconds <= 0) finish(call, t('voice.limit'));
  } catch (error) {
    // The audio does not pass through the server: a missed beat is not a lost call.
    if (!(error instanceof ConnectionError)) finish(call, describeError(error));
  }
}

async function measure(call: Call): Promise<void> {
  const { input, output } = (await call.link?.levels().catch(() => null)) ?? {
    input: 0,
    output: 0,
  };
  if (call.ended) return;
  const { status, muted } = useCall.getState();
  const level = status === 'speaking' ? output : muted ? 0 : input;
  callLevel.set(withTiming(Math.min(1, level * 2.2), { duration: LEVEL_MS }));
}

function onProviderEvent(call: Call, event: ProviderEvent): void {
  switch (event.type) {
    case 'input_audio_buffer.speech_started':
      set({ status: 'listening', userText: '', answer: '' });
      break;
    case 'input_audio_buffer.speech_stopped':
      set({ status: 'thinking' });
      break;
    case 'response.created':
      call.responding = true;
      break;
    case 'output_audio_buffer.started':
      set({ status: 'speaking' });
      break;
    case 'output_audio_buffer.stopped':
    case 'output_audio_buffer.cleared':
      if (!call.responding) set({ status: 'listening' });
      break;
    case 'conversation.item.input_audio_transcription.completed':
      if (!event.transcript.trim()) break;
      set({ userText: event.transcript.trim() });
      void saveTranscript(call, event.item_id, 'user', event.transcript);
      break;
    case 'response.output_audio_transcript.delta':
      set({ answer: useCall.getState().answer + event.delta });
      break;
    case 'response.output_audio_transcript.done':
      set({ answer: event.transcript });
      void saveTranscript(call, event.item_id, 'assistant', event.transcript);
      break;
    case 'response.done':
      call.responding = false;
      void runTools(call, event.response.output ?? []);
      break;
    case 'error':
      break;
  }
}

async function saveTranscript(
  call: Call,
  itemId: string,
  role: 'user' | 'assistant',
  text: string,
): Promise<void> {
  if (!call.sessionId || !text.trim()) return;
  const input = { params: { id: call.sessionId }, body: { itemId, role, text } };
  // Sent twice at most: the identifier makes a repetition harmless.
  await api
    .call(API.addVoiceTranscript, input)
    .catch(() => api.call(API.addVoiceTranscript, input))
    .catch(() => undefined);
}

/** Runs on the server the tools the voice model asked for, then lets it speak about the results. */
async function runTools(
  call: Call,
  items: { type?: string; call_id?: string; name?: string; arguments?: string }[],
): Promise<void> {
  const requests = items.filter((item) => item.type === 'function_call' && item.call_id);
  const { sessionId } = call;
  if (requests.length === 0 || !sessionId) return answerAgain(call);
  set({ status: 'thinking' });
  await Promise.all(
    requests.map(async ({ call_id: callId = '', name = '', arguments: args = '{}' }) => {
      let output: string;
      try {
        const body = { callId, name, arguments: args };
        const request = { params: { id: sessionId }, body };
        const result = await api.call(API.callVoiceTool, request, { timeoutMs: TOOL_MS });
        output = result.output;
        if (result.status === 'awaiting_approval') {
          set({ approvals: [...useCall.getState().approvals, result.approval] });
        }
      } catch (error) {
        output = `Errore: ${isAppError(error) ? error.message : describeError(error)}`;
      }
      call.link?.send({
        type: 'conversation.item.create',
        item: { type: 'function_call_output', call_id: callId, output },
      });
    }),
  );
  refreshAfterWork();
  if (call.ended) return;
  call.answerAgain = true;
  answerAgain(call);
}

/** The provider refuses a second answer while one is being prepared, so this one waits its turn. */
function answerAgain(call: Call): void {
  if (!call.answerAgain || call.responding) return;
  call.answerAgain = false;
  call.responding = true;
  call.link?.send({ type: 'response.create' });
}

/** Silences JARVIS at once. */
export function interrupt(): void {
  if (!current?.link) return;
  if (current.responding) current.link.send({ type: 'response.cancel' });
  current.link.send({ type: 'output_audio_buffer.clear' });
  set({ status: 'listening' });
}

export function setMuted(muted: boolean): void {
  current?.link?.setMuted(muted);
  set({ muted });
}

export function toggleSpeaker(): void {
  const speaker = !useCall.getState().speaker;
  setSpeaker(speaker);
  set({ speaker });
}

onUserEvent((event) => {
  if (event.type !== 'approval.resolved' || !current) return;
  const { approvals } = useCall.getState();
  if (!approvals.some(({ id }) => id === event.approval.id)) return;
  if (event.voiceOutput !== null) {
    // The call already had an answer ("I need your approval"): the result is told as news.
    current.link?.send({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_text', text: `${t('voice.approvalResult')}\n${event.voiceOutput}` },
        ],
      },
    });
    current.answerAgain = true;
    answerAgain(current);
  }
  if (event.voiceOutput !== null || event.approval.status !== 'approved') {
    set({ approvals: approvals.filter(({ id }) => id !== event.approval.id) });
  }
});

// iOS and Android close the microphone of apps that are not on the screen.
AppState.addEventListener('change', (state) => {
  if (state === 'background' && current && !systemIsAsking()) {
    finish(current, t('voice.background'));
  }
});
onSessionEnd(hangUp);
