import type { BrowserContext, Page } from 'playwright';

declare global {
  interface Window {
    /** What the voice of the browser was asked to say, and how much of it was heard. */
    spoken: { text: string; heard: string; rate: number; voice: string | null }[];
    /** How many seconds the recordings last that have been played. */
    played: number[];
  }
}

/**
 * Gives a voice to a browser that has none, as those of the tests. It behaves like the one of Safari:
 * it says one thing at a time, tells every word, and ignores without a word whatever it is asked before
 * the user has pressed something. `pace` is how many milliseconds a word takes. A negative one makes a
 * voice that is never allowed.
 */
export async function giveVoice(browser: BrowserContext | Page, pace: number): Promise<void> {
  await browser.addInitScript((pace) => {
    const queue: SpeechSynthesisUtterance[] = [];
    let timer = 0;
    let allowed = false;
    // Whatever Playwright does in a page is a gesture for the browser: only a real press must count.
    let pressedAt = -Infinity;
    for (const press of ['click', 'keydown', 'pointerup']) {
      window.addEventListener(
        press,
        ({ isTrusted, timeStamp }) => {
          if (isTrusted) pressedAt = timeStamp;
        },
        { capture: true },
      );
    }
    window.spoken = [];
    const event = (name: string, utterance: SpeechSynthesisUtterance, charIndex = 0) =>
      Object.assign(new Event(name), { utterance, charIndex }) as SpeechSynthesisEvent;
    const begin = () => {
      const [utterance] = queue;
      if (!utterance) return;
      const { text, rate, voice } = utterance;
      const record = { text, heard: '', rate, voice: voice?.name ?? null };
      if (text) window.spoken.push(record);
      const words = [...text.matchAll(/\S+/g)];
      let next = 0;
      utterance.onstart?.(event('start', utterance));
      const word = () => {
        const match = words[next];
        next += 1;
        if (match) {
          record.heard = text.slice(0, match.index + match[0].length);
          utterance.onboundary?.(event('boundary', utterance, match.index));
          timer = window.setTimeout(word, pace);
          return;
        }
        queue.shift();
        utterance.onend?.(event('end', utterance));
        begin();
      };
      timer = window.setTimeout(word, 0);
    };
    const voices = ['Alice', 'Luca (migliorata)'].map((name) => ({
      name,
      voiceURI: name,
      lang: 'it-IT',
      default: name === 'Alice',
      localService: true,
    }));
    const synthesis = {
      get speaking() {
        return queue.length > 0;
      },
      get pending() {
        return queue.length > 1;
      },
      paused: false,
      onvoiceschanged: null,
      getVoices: () => voices,
      speak(utterance: SpeechSynthesisUtterance) {
        allowed ||= pace >= 0 && performance.now() - pressedAt < 1_000;
        if (!allowed) return;
        queue.push(utterance);
        if (queue.length === 1) begin();
      },
      cancel() {
        clearTimeout(timer);
        for (const utterance of queue.splice(0)) {
          utterance.onerror?.(event('error', utterance) as SpeechSynthesisErrorEvent);
        }
      },
      pause: () => undefined,
      resume: () => undefined,
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synthesis });
    // That of the browser accepts only the voices of the browser.
    class Utterance extends EventTarget {
      lang = '';
      rate = 1;
      pitch = 1;
      volume = 1;
      voice = null;
      onstart = null;
      onend = null;
      onerror = null;
      onboundary = null;
      onpause = null;
      onresume = null;
      onmark = null;
      constructor(public text = '') {
        super();
      }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance });
  }, pace);
}

/** Writes down which recordings of a natural voice are played. */
export async function followRecordings(browser: BrowserContext | Page): Promise<void> {
  await browser.addInitScript(() => {
    const lengths = new Map<string, number>();
    window.played = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob) => {
      const url = create(object);
      // The first 44 bytes say what the others are: 44,100 numbers of two bytes for every second.
      lengths.set(url, (object.size - 44) / 88_200);
      return url;
    };
    const player: { play: (this: HTMLMediaElement) => Promise<void> } = HTMLMediaElement.prototype;
    const { play } = player;
    player.play = function () {
      const seconds = lengths.get(this.src) ?? 0;
      return play.call(this).then(() => {
        // The silence that asks the browser for permission is much shorter than a word.
        if (seconds > 0.2) window.played.push(seconds);
      });
    };
  });
}
