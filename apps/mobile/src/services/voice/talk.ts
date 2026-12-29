import { API } from '@jarvis/types';
import { create } from 'zustand';
import { t } from '@/i18n';
import { send, stop, useChat, watchConversation } from '@/stores/chat';
import { showError } from '@/stores/feedback';
import { currentManners, greetingKey } from '../manners';
import { call, refresh } from '../query';
import { onSessionEnd } from '../session';
import { knowsSettings } from '../settings';
import { canStartAlone } from '../sound';
import { canSpeak, prepareVoice, speak, stopSpeaking, useSpeech } from '../speech';
import { newSpeaker } from './floor';
import { interrupts } from './hearing';
import { readAlong } from './read-along';

/** A conversation left for less than this goes on, as when somebody comes back into a room. */
const GONE_MS = 10 * 60_000;
/** How long an answer that has to stop can take to do it. */
const STOP_MS = 8_000;

interface TalkState {
  /** Null until the first words. */
  conversationId: string | null;
  /** The last words of the user, from when they are said. */
  asked: string;
  /** They are leaving. */
  busy: boolean;
  /** The answers are read aloud, and not only written. */
  aloud: boolean;
}
const NEW = { conversationId: null, asked: '', busy: false };
export const useTalk = create<TalkState>(() => ({ ...NEW, aloud: true }));

let leftAt = 0;
/** How much of the last answer had been said when the user talked over it. */
let heard: number | null = null;
/** What the voice has said since the user was last heard, which the microphone may have heard too. */
let said = '';
useSpeech.subscribe(({ words }, before) => {
  if (words && words !== before.words) said += ` ${words}`;
});
export const saidLately = (): string => said;

/** Silence, remembering how much of the answer has been heard. JARVIS goes on writing. */
export function hush(): void {
  heard = stopSpeaking() ?? heard;
}

/** What is being heard while the user writes or dictates: talking over JARVIS makes him stop. */
export function listen(words: string): void {
  if (useSpeech.getState().words && interrupts(words, said)) hush();
}

const isAnswering = (id: string) =>
  ['sending', 'running'].includes(useChat.getState().live[id]?.phase ?? '');

/** Waits for something to become true of the answers being written, but not for ever. */
function until(isTrue: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(finish, STOP_MS);
    const unsubscribe = useChat.subscribe(() => isTrue() && finish());
    if (isTrue()) finish();
  });
}

async function stopAnswer(id: string): Promise<void> {
  if (!isAnswering(id)) return;
  await until(() => !isAnswering(id) || !!useChat.getState().live[id]?.runId);
  await stop(id);
  await until(() => !isAnswering(id));
}

/** Stops everything JARVIS is doing in this conversation. */
export async function interrupt(): Promise<void> {
  hush();
  const { conversationId } = useTalk.getState();
  if (conversationId) await stopAnswer(conversationId).catch(showError);
}

/**
 * Says something to JARVIS, also while he is thinking or speaking. Returns false when it could not
 * leave. To be called while the user presses something, or the browser may keep the answer silent.
 */
export async function say(words: string): Promise<boolean> {
  const content = words.trim();
  if (!content || useTalk.getState().busy) return false;
  prepareVoice();
  hush();
  const before = useTalk.getState().asked;
  useTalk.setState({ asked: content, busy: true });
  try {
    let { conversationId: id } = useTalk.getState();
    if (id) {
      await stopAnswer(id);
    } else {
      id = (await call(API.createConversation, { body: {} })).id;
      useTalk.setState({ conversationId: id });
      refresh(API.listConversations);
    }
    void send(id, { content, attachments: [], spoken: true, heard });
    heard = null;
    said = '';
    return true;
  } catch (error) {
    useTalk.setState({ asked: before });
    showError(error);
    return false;
  } finally {
    useTalk.setState({ busy: false });
  }
}

/** Follows the conversation, and reads its answers unless the user wants silence. */
function follow({ conversationId, aloud }: TalkState): () => void {
  if (!conversationId) return () => undefined;
  const leave = [
    watchConversation(conversationId),
    ...(aloud && canSpeak() ? [readAlong(conversationId)] : []),
  ];
  return () => leave.forEach((end) => end());
}

/** The name of what JARVIS says when there is nothing to answer yet. */
export const GREETING = 'greeting';

/** What JARVIS says to who comes to talk with him about nothing yet. */
function greet(): void {
  if (!useTalk.getState().aloud || !canSpeak() || !canStartAlone() || !knowsSettings()) return;
  const manners = currentManners();
  speak(GREETING, `${t(greetingKey(), manners)}. ${t('talk.state.idle', manners)}.`, {
    kind: 'remark',
  });
}

/** Opens the page where one talks with JARVIS. Returns how to leave it. */
export function openTalk(conversationId: string | null): () => void {
  const last = useTalk.getState();
  const isRecent = Date.now() - leftAt < GONE_MS;
  if (conversationId ? conversationId !== last.conversationId : !isRecent) {
    useTalk.setState({ ...NEW, conversationId });
  }
  heard = null;
  // He may be saying something of his own accord, and he is about to be listening.
  said = useSpeech.getState().words;
  if (!conversationId && !isRecent) greet();
  let leave = follow(useTalk.getState());
  const unsubscribe = useTalk.subscribe((now, before) => {
    if (now.conversationId === before.conversationId && now.aloud === before.aloud) return;
    leave();
    leave = follow(now);
  });
  return () => {
    unsubscribe();
    leave();
    stopSpeaking();
    leftAt = Date.now();
  };
}

/** Leaves this conversation where it is and begins another one. */
export function startOver(): void {
  stopSpeaking();
  heard = null;
  said = '';
  useTalk.setState(NEW);
}

export function setAloud(aloud: boolean): void {
  if (!aloud) hush();
  useTalk.setState({ aloud });
}

/** The words of the user are about to leave. */
const isLeaving = newSpeaker();
useTalk.subscribe(({ busy }) => isLeaving(busy));

onSessionEnd(() => {
  leftAt = 0;
  useTalk.setState({ ...NEW, aloud: true });
});
