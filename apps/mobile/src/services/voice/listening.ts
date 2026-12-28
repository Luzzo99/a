import AsyncStorage from '@react-native-async-storage/async-storage';
import { MESSAGE_MAX_LENGTH } from '@jarvis/types';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { t, voiceLanguage } from '@/i18n';
import { useChat } from '@/stores/chat';
import { currentManners } from '../manners';
import { canStartAlone } from '../sound';
import { canSpeak, prepareVoice, speak, stopSpeaking, useSpeech } from '../speech';
import { canHear, openEars, type Deafness, type Ears } from './ears';
import {
  asksForSilence,
  endingWithName,
  interrupts,
  isCalling,
  restAfter,
  saysNothing,
  withoutEcho,
} from './hearing';
import { beat } from './level';
import { hasMouse } from './platform';
import { hush, interrupt, saidLately, say, useTalk } from './talk';

/** Where it is written that the microphone has already been given: there JARVIS listens by himself. */
const KEY = 'ears';
/** So long without a word, and nobody is there any more. */
const SILENCE_MS = 120_000;
/** Who comes back within this was only looking at something else. */
const AWAY_MS = 120_000;
/** JARVIS may have more to say than it seems at the end of what he says. */
const HIS_END_MS = 300;
/** What is said while something else is leaving waits this much, and then tries again. */
const RETRY_MS = 300;

interface Listening {
  /** The user talks without pressing anything: JARVIS listens whenever it is their turn. */
  on: boolean;
  /** Somebody is listening now. */
  open: boolean;
  /** What the user is saying. */
  words: string;
  /** Why they cannot be heard. */
  problem: Deafness | null;
}
const OFF: Listening = { on: false, open: false, words: '', problem: null };
export const useListening = create<Listening>(() => OFF);

let ears: Ears | null = null;
let turn: ReturnType<typeof setTimeout> | undefined;
let opening: ReturnType<typeof setTimeout> | undefined;
let silence: ReturnType<typeof setTimeout> | undefined;
let leftAt: number | null = null;
/** What could not leave goes back to who showed it. */
let giveBack: (words: string) => void = () => undefined;

const currentRun = () => {
  const { conversationId } = useTalk.getState();
  return conversationId ? useChat.getState().live[conversationId] : undefined;
};
/** He is preparing an answer, or saying it. */
const isBusy = (): boolean =>
  useTalk.getState().busy ||
  !!useSpeech.getState().messageId ||
  ['sending', 'running'].includes(currentRun()?.phase ?? '');

/**
 * Whether the ears have to be closed: when a touch is wanted, and while JARVIS speaks. A computer can hear
 * who talks over him. A phone cannot: while it listens it lowers its voice, and Safari does not hear
 * anything more after the sound has come out of the page.
 */
function mustClose(): boolean {
  const run = currentRun();
  if (run?.phase === 'awaiting_approval') return true;
  if (hasMouse) return false;
  const { messageId, refused } = useSpeech.getState();
  const isAboutToSpeak = !!run?.text && useTalk.getState().aloud && canSpeak();
  return (!!messageId && !refused) || isAboutToSpeak;
}

function closeEars(): void {
  clearTimeout(turn);
  clearTimeout(silence);
  clearTimeout(opening);
  opening = undefined;
  ears?.close();
  ears = null;
  const { open, words } = useListening.getState();
  if (open || words) useListening.setState({ open: false, words: '' });
}

function waitForWords(): void {
  clearTimeout(silence);
  silence = setTimeout(() => (isBusy() ? waitForWords() : stopListening()), SILENCE_MS);
}

/** Opens or closes the ears, as the conversation requires. */
function follow(): void {
  const { on, words } = useListening.getState();
  if (!on) return;
  if (words && leftAt === null && currentRun()?.phase !== 'awaiting_approval') {
    // JARVIS begins while the user is adding something: it is still their turn.
    if (useSpeech.getState().messageId) setTimeout(hush);
    return;
  }
  if (leftAt !== null || mustClose()) return closeEars();
  if (ears || opening !== undefined) return;
  opening = setTimeout(() => {
    opening = undefined;
    if (useListening.getState().on && leftAt === null && !mustClose()) open();
  }, HIS_END_MS);
}

function open(): void {
  clearTimeout(opening);
  opening = undefined;
  waitForWords();
  ears = openEars(voiceLanguage(), {
    onOpen: () => {
      if (!useListening.getState().open) useListening.setState({ open: true });
      void AsyncStorage.setItem(KEY, 'given');
    },
    onWords: hear,
    onClose: (why) => {
      ears = null;
      stopListening();
      if (!why) return;
      useListening.setState({ problem: why });
      void AsyncStorage.removeItem(KEY);
    },
  });
}

function hear(heard: string, settled: boolean): void {
  waitForWords();
  // One word alone, while he is busy, may be anything.
  if (isBusy() && !interrupts(heard, saidLately())) return;
  const words = withoutEcho(heard, saidLately());
  if (!words) return;
  if (words !== useListening.getState().words) {
    if (useSpeech.getState().messageId) hush();
    useListening.setState({ words });
    beat();
  }
  clearTimeout(turn);
  turn = setTimeout(endTurn, restAfter(words, settled));
}

/** The user has finished talking: what they said leaves. They can also press something to say so. */
export function endTurn(): void {
  clearTimeout(turn);
  if (useTalk.getState().busy) {
    turn = setTimeout(endTurn, RETRY_MS);
    return;
  }
  const { words } = useListening.getState();
  ears?.forget();
  useListening.setState({ words: '' });
  if (saysNothing(words)) return;
  if (asksForSilence(words)) {
    if (isBusy()) void interrupt();
    else stopListening();
    return;
  }
  if (isCalling(words)) {
    if (useTalk.getState().aloud && canSpeak()) speak('called', t('talk.called', currentManners()));
    return;
  }
  const content = (endingWithName(words) ?? words).slice(0, MESSAGE_MAX_LENGTH);
  void say(content).then((hasLeft) => {
    if (!hasLeft) giveBack(content);
  });
}

/** From now on the user is heard without pressing anything. To be called while they do it once. */
export function startListening(): void {
  if (!canHear) return;
  // He may still be saying hello.
  stopSpeaking();
  const isPlaying = prepareVoice();
  useListening.setState({ ...OFF, on: true });
  // At once, if possible: a browser may want to see the touch.
  if (isPlaying || mustClose()) return follow();
  if (!ears) open();
}

export function stopListening(): void {
  closeEars();
  if (useListening.getState().on) useListening.setState({ on: false });
}

/**
 * Keeps track of whose turn it is while the page where one talks is open. Where the microphone has already
 * been given, JARVIS listens from the beginning. `onLost` receives what was said and could not leave.
 */
export function followTurns(onLost: (words: string) => void): () => void {
  if (!canHear) return () => undefined;
  giveBack = onLost;
  let isHere = true;
  void AsyncStorage.getItem(KEY).then((given) => {
    if (isHere && given && canStartAlone() && !useListening.getState().on) {
      useListening.setState({ ...OFF, on: true });
      follow();
    }
  });
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'background') {
      leftAt = Date.now();
    } else if (state === 'active' && leftAt !== null) {
      if (Date.now() - leftAt > AWAY_MS) stopListening();
      leftAt = null;
    }
    follow();
  });
  const leave = [
    useChat.subscribe(follow),
    useSpeech.subscribe(follow),
    useTalk.subscribe(follow),
    () => subscription.remove(),
  ];
  return () => {
    isHere = false;
    leave.forEach((end) => end());
    leftAt = null;
    stopListening();
    useListening.setState(OFF);
  };
}
