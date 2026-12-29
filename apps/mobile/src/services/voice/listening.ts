import AsyncStorage from '@react-native-async-storage/async-storage';
import { MESSAGE_MAX_LENGTH } from '@jarvis/types';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { t, voiceLanguage } from '@/i18n';
import { useChat } from '@/stores/chat';
import { currentManners } from '../manners';
import { systemIsAsking } from '../on-screen';
import { canStartAlone } from '../sound';
import { canSpeak, prepareVoice, speak, stopSpeaking, useSpeech } from '../speech';
import { canHear, openEars, type Deafness, type Ears } from './ears';
import { newSpeaker } from './floor';
import {
  asksForSilence,
  endingWithName,
  interrupts,
  isCalling,
  restAfter,
  saysNothing,
  withoutEcho,
} from './hearing';
import { dropNotices } from './notices';
import { hasMouse } from './platform';
import { hush, interrupt, saidLately, say, useTalk } from './talk';

/** Where it is written that the microphone has already been given: there JARVIS listens by himself. */
const KEY = 'ears';
/** These say nothing about the microphone. */
const WITHOUT_CONNECTION: readonly (Deafness | null)[] = ['offline', 'unreachable'];
/** So long without a word, and nobody is there any more. */
const SILENCE_MS = 120_000;
/** Who comes back within this was only looking at something else. */
const AWAY_MS = 120_000;
/** JARVIS may have more to say than it seems at the end of what he says. */
const HIS_END_MS = 300;
/** What is said while something else is leaving waits this much, and then tries again. */
const RETRY_MS = 300;
/** Whether a voice adds something to what was said, or is only a noise, is known within this. */
const DOUBT_MS = 4_000;
/**
 * A loudspeaker is heard while it speaks, and very little after. The words of a browser, which does not tell
 * when a voice begins, come later. Longer than this, and quick answers would be taken for an echo.
 */
const ECHO_MS = { voice: 200, words: 700 };
/**
 * Who has just been given the turn may be about to talk, and a browser tells it only with their first words.
 * After so long, JARVIS can say what he has to of his own accord.
 */
const TURN_MS = 5_000;

interface Listening {
  /** The user talks without pressing anything: JARVIS listens whenever it is their turn. */
  on: boolean;
  /** Somebody is listening now. */
  open: boolean;
  /** Something that may be a voice is being heard: its words, which are still to come, will tell. */
  speaking: boolean;
  /** What the user is saying. */
  words: string;
  /** They have pressed something to say that this is all, and the last words are still to come. */
  finishing: boolean;
  /** Why they cannot be heard. */
  problem: Deafness | null;
}
const QUIET = { open: false, speaking: false, words: '', finishing: false };
const OFF: Listening = { ...QUIET, on: false, problem: null };
export const useListening = create<Listening>(() => OFF);

const isHeard = newSpeaker();
useListening.subscribe(({ speaking, words, finishing }) =>
  isHeard(speaking || finishing || words !== ''),
);
const isTheirTurn = newSpeaker();

let ears: Ears | null = null;
let turn: ReturnType<typeof setTimeout> | undefined;
let opening: ReturnType<typeof setTimeout> | undefined;
let silence: ReturnType<typeof setTimeout> | undefined;
let leftAt: number | null = null;
let voiceAt = 0;
/** These ears tell when a voice begins. */
let tellsVoice = false;
let openedAt = 0;
/** When JARVIS was last heard. */
let hisAt = 0;
useSpeech.subscribe(({ words, messageId }, before) => {
  if (before.words && !words) hisAt = Date.now();
  // Where the ears stay open while he speaks, nothing else says that he has finished.
  if (before.messageId && !messageId && ears) isTheirTurn(true, TURN_MS);
});
/** What is being heard may have his words in it: he was speaking when it began. */
let mayBeHis = false;
const doubt = (kind: keyof typeof ECHO_MS): void => {
  const isSpeaking = useSpeech.getState().words !== '';
  mayBeHis ||= isSpeaking || (hisAt > openedAt && Date.now() - hisAt < ECHO_MS[kind]);
};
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
  isTheirTurn(false);
  const { open, words } = useListening.getState();
  if (open || words) useListening.setState(QUIET);
}

function waitForWords(): void {
  clearTimeout(silence);
  silence = setTimeout(() => (isBusy() ? waitForWords() : stopListening()), SILENCE_MS);
}

/** Opens or closes the ears, as the conversation requires. */
function follow(): void {
  const { on, words, speaking } = useListening.getState();
  if (!on) return;
  if (leftAt === null && currentRun()?.phase !== 'awaiting_approval') {
    if (words) {
      // JARVIS begins while the user is adding something: it is still their turn.
      if (useSpeech.getState().messageId) setTimeout(hush);
      return;
    }
    // It may be so, and it may be only a noise.
    if (speaking && Date.now() - voiceAt < DOUBT_MS) return;
  }
  if (leftAt !== null || mustClose()) return keepingWords(closeEars);
  if (ears || opening !== undefined) return;
  opening = setTimeout(() => {
    opening = undefined;
    if (useListening.getState().on && leftAt === null && !mustClose()) open();
  }, HIS_END_MS);
}

function open(): void {
  clearTimeout(opening);
  opening = undefined;
  openedAt = Date.now();
  tellsVoice = false;
  mayBeHis = false;
  waitForWords();
  isTheirTurn(true, TURN_MS);
  ears = openEars(voiceLanguage(), {
    onOpen: () => {
      // The ears of a browser open again by themselves, which gives nobody the turn.
      if (!useListening.getState().open) {
        isTheirTurn(true, TURN_MS);
        useListening.setState({ open: true });
      }
      void AsyncStorage.setItem(KEY, 'given');
    },
    onVoice: (speaking) => {
      voiceAt = Date.now();
      tellsVoice = true;
      if (speaking) {
        doubt('voice');
        // They have more to say.
        clearTimeout(turn);
      }
      useListening.setState({ speaking });
    },
    onWords: hear,
    onClose: (why) => {
      ears = null;
      // Something else has taken the microphone while nobody needed it: it opens again at their turn.
      if (!why && isBusy()) return keepingWords(closeEars);
      mute();
      if (!why) return;
      useListening.setState({ problem: why });
      if (!WITHOUT_CONNECTION.includes(why)) void AsyncStorage.removeItem(KEY);
    },
  });
}

function hear(heard: string, settled: boolean, quietMs = 0): void {
  const { finishing, speaking, words: before } = useListening.getState();
  // Somebody who answers him, or repeats what he has said, uses his words too.
  if (heard && !tellsVoice) doubt('words');
  const his = mayBeHis ? saidLately() : '';
  if (!heard) mayBeHis = false;
  const words = withoutEcho(heard, his);
  const isAll = finishing && settled;
  // Who has pressed something without having said anything wants silence.
  if (!words && isAll) return stopListening();
  // One word alone, while he is busy, may be anything.
  if (!words || (!finishing && isBusy() && !interrupts(heard, his))) {
    // It was only him: what follows has nothing to do with it. A browser would have to begin again.
    if (!words && heard && settled && tellsVoice) {
      ears?.forget();
      mayBeHis = false;
    }
    if (speaking) useListening.setState({ speaking: false });
    return follow();
  }
  waitForWords();
  if (words !== before) {
    if (useSpeech.getState().messageId) hush();
    useListening.setState({ words });
  }
  clearTimeout(turn);
  if (isAll) return endTurn();
  if (speaking || finishing) return;
  turn = setTimeout(endTurn, Math.max(0, restAfter(words, settled) - quietMs));
}

/** The user presses something to say that they have finished talking. */
export function finishTalking(): void {
  clearTimeout(turn);
  if (ears?.finish()) useListening.setState({ finishing: true });
  else endTurn();
}

/** What the user has said leaves. */
function endTurn(): void {
  clearTimeout(turn);
  if (useTalk.getState().busy) {
    turn = setTimeout(endTurn, RETRY_MS);
    return;
  }
  const { words } = useListening.getState();
  const isOverHim = mayBeHis;
  ears?.forget();
  mayBeHis = false;
  useListening.setState({ speaking: false, words: '', finishing: false });
  if (saysNothing(words)) return;
  if (asksForSilence(words)) {
    // Said over him, it has silenced him already, and it is the turn of who has said it.
    if (!isBusy() && !isOverHim) return stopListening();
    dropNotices();
    return void interrupt();
  }
  if (isCalling(words)) {
    if (useTalk.getState().aloud && canSpeak()) {
      speak('called', t('talk.called', currentManners()), { kind: 'remark' });
    }
    return;
  }
  const content = (endingWithName(words) ?? words).slice(0, MESSAGE_MAX_LENGTH);
  void say(content).then((hasLeft) => {
    if (!hasLeft) giveBack(content);
  });
}

/** From now on the user is heard without pressing anything. To be called while they do it once. */
export function startListening(): void {
  if (!canHear()) return;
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

/** What was said and has not left goes where it can be read and corrected. */
function keepingWords(end: () => void): void {
  const { words } = useListening.getState();
  end();
  if (words) giveBack(words);
}
export const mute = (): void => keepingWords(stopListening);

/**
 * Keeps track of whose turn it is while the page where one talks is open. Where the microphone has already
 * been given, JARVIS listens from the beginning. `onLost` receives what was said and could not leave.
 */
export function followTurns(onLost: (words: string) => void): () => void {
  if (!canHear()) return () => undefined;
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
      // For the microphone itself, perhaps.
      if (systemIsAsking()) return;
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
