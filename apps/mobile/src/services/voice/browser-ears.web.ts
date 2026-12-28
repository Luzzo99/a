import type { Deafness, Ears, EarsListener } from './ears';
import { beat } from './level';

/** What is used here of the recognition of a browser. Not all of them have one. */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: Pick<SpeechRecognitionEvent, 'results'>) => void) | null;
  onerror: ((event: Pick<SpeechRecognitionErrorEvent, 'error'>) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
}
type RecognitionClass = new () => Recognition;

const recognitionClass = (): RecognitionClass | undefined => {
  const browser = globalThis as {
    SpeechRecognition?: RecognitionClass;
    webkitSpeechRecognition?: RecognitionClass;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
};
export const browserCanHear: boolean =
  recognitionClass() !== undefined && globalThis.isSecureContext;

const WHY: Partial<Record<SpeechRecognitionErrorCode, Deafness>> = {
  'not-allowed': 'refused',
  'service-not-allowed': 'off',
  'audio-capture': 'noMicrophone',
  network: 'offline',
};

/** Android rings every time it begins to listen: there it does not begin again by itself. */
const rings = (): boolean => /android/i.test(navigator.userAgent);

/** One that lasts less than this, without hearing anything, has not worked. */
const SHORT_MS = 1_500;
/** As many in a row, and there is no point in trying again. */
const MOST_SHORT = 4;
/** After an error the end follows at once. */
const END_MS = 1_000;

/** Everything a recognition has heard. On Android every result repeats those before it. */
function wordsOf(results: SpeechRecognitionResultList): { words: string; settled: boolean } {
  let words = '';
  let settled = false;
  for (const result of Array.from(results)) {
    settled = result.isFinal;
    const more = result[0]?.transcript.trim();
    if (!more) continue;
    const repeats = `${more} `.toLowerCase().startsWith(`${words} `.toLowerCase());
    words = !words || repeats ? more : `${words} ${more}`;
  }
  return { words, settled };
}

/** Whether these words follow the others, instead of correcting them: so do some iPhones after a pause. */
function beginsAgain(words: string, last: string): boolean {
  const [first] = words.toLowerCase().split(' ');
  return words.length < last.length / 2 && first !== last.toLowerCase().split(' ')[0];
}

/**
 * Listens to the user with the recognition of the browser, which every now and then ends by itself: then
 * another one takes its place.
 */
export function openBrowserEars(
  language: string,
  { onOpen, onWords, onClose }: EarsListener,
): Ears {
  const Recognition = recognitionClass();
  if (!Recognition) throw new Error('This browser has no ears');
  let current: Recognition | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** What was heard before, and what this recognition has heard. */
  let before = '';
  let words = '';
  let short = 0;

  const leave = () => {
    clearTimeout(timer);
    const last = current;
    current = null;
    last?.abort();
  };
  const close = () => {
    window.removeEventListener('jarvis:quiet', onQuiet);
    leave();
  };
  const giveUp = (why: Deafness | null) => {
    close();
    onClose(why);
  };
  /** Another window has taken the place of this one, and will want the microphone. */
  const onQuiet = () => giveUp(null);
  window.addEventListener('jarvis:quiet', onQuiet);
  const keep = () => {
    before = `${before} ${words}`.trim();
    words = '';
  };
  const listen = () => {
    const recognition = new Recognition();
    const beganAt = Date.now();
    let isUseful = false;
    // What it says after having been replaced is about something else.
    const isMine = () => current === recognition;
    const follow = () => {
      if (!isMine()) return;
      clearTimeout(timer);
      if (isUseful) {
        // Nobody will correct them any more.
        keep();
        onWords(before, true);
        // Who listens may have closed the ears.
        if (!isMine()) return;
      } else if (rings()) {
        return giveUp(null);
      }
      short = isUseful || Date.now() - beganAt > SHORT_MS ? 0 : short + 1;
      if (short >= MOST_SHORT) return giveUp('broken');
      timer = setTimeout(listen, short * 300);
    };
    current = recognition;
    recognition.lang = language;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onstart = () => {
      if (isMine()) onOpen();
    };
    recognition.onresult = ({ results }) => {
      if (!isMine()) return;
      const heard = wordsOf(results);
      if (!heard.words) return;
      isUseful = true;
      if (beginsAgain(heard.words, words)) keep();
      if (heard.words !== words) beat();
      words = heard.words;
      onWords(`${before} ${words}`.trim(), heard.settled);
    };
    recognition.onerror = ({ error }) => {
      if (!isMine()) return;
      const why = WHY[error];
      if (why) return giveUp(why);
      // Safari does not always say that it has ended.
      timer = setTimeout(follow, END_MS);
    };
    recognition.onend = follow;
    try {
      recognition.start();
    } catch {
      // Not at once: who has opened the ears does not have them yet.
      timer = setTimeout(() => giveUp('broken'));
    }
  };
  listen();
  return {
    forget() {
      const repeats = !!words;
      before = '';
      words = '';
      if (!repeats) return;
      leave();
      listen();
    },
    // What was said has been told while it was being said.
    finish: () => false,
    close,
  };
}
