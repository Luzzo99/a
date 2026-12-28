import type { BrowserContext, Page } from 'playwright';

declare global {
  interface Window {
    /** What the voice of the browser was asked to say, and how much of it was heard. */
    spoken: { text: string; heard: string; rate: number; voice: string | null }[];
    /** How many seconds the recordings last that have been played. */
    played: number[];
    /** Whether the page is listening. */
    listens: () => boolean;
    /** Somebody says something. Tells whether the page has heard it. */
    hear: (words: string, settled?: boolean) => boolean;
    /** Whether the page is using the microphone. */
    isRecorded: () => boolean;
    /** Makes a sound near the microphone, which is over when this is. */
    says: (sound: number[], rate: number) => Promise<void>;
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

/**
 * Decides which ears a browser of the tests has: none, some that hear what the test says with
 * `window.hear`, or some that nobody lets it use. Those of a phone behave as in Safari: they do not hear
 * anything more after something has been said aloud while they were open.
 */
export async function giveEars(
  browser: BrowserContext | Page,
  kind: 'none' | 'open' | 'refused',
): Promise<void> {
  await browser.addInitScript((kind) => {
    let current: Recognition | null = null;
    const isPhone = navigator.maxTouchPoints > 0;
    /** What has come out of the page so far. */
    const sounds = () => (window.spoken?.length ?? 0) + (window.played?.length ?? 0);
    class Recognition {
      lang = '';
      continuous = false;
      interimResults = false;
      onstart: (() => void) | null = null;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      isOpen = false;
      private quiet = 0;
      start() {
        current?.abort();
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the browser too has only one at a time
        current = this;
        setTimeout(() => {
          if (current !== this) return;
          if (kind === 'refused') {
            current = null;
            this.onerror?.({ error: 'not-allowed' });
            this.onend?.();
            return;
          }
          this.isOpen = true;
          this.quiet = sounds();
          this.onstart?.();
        }, 20);
      }
      abort() {
        if (current !== this) return;
        current = null;
        this.isOpen = false;
        setTimeout(() => {
          this.onerror?.({ error: 'aborted' });
          this.onend?.();
        });
      }
      hears(words: string, isFinal: boolean): boolean {
        if (!this.isOpen || (isPhone && sounds() !== this.quiet)) return false;
        this.onresult?.({ results: [Object.assign([{ transcript: words }], { isFinal })] });
        return true;
      }
    }
    window.listens = () => current?.isOpen ?? false;
    window.hear = (words, settled = false) => current?.hears(words, settled) ?? false;
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
      Object.defineProperty(window, name, {
        value: kind === 'none' ? undefined : Recognition,
        configurable: true,
      });
    }
  }, kind);
}

/**
 * Puts in the place of the microphone one that hears what the test says with `window.says`, and the hiss of
 * a room. What the page does with its sound is all for real.
 */
export async function giveMicrophone(browser: BrowserContext | Page): Promise<void> {
  await browser.addInitScript(() => {
    let context: AudioContext | null = null;
    let destination: MediaStreamAudioDestinationNode | null = null;
    const play = (sound: Float32Array<ArrayBuffer>, rate: number, loop = false) => {
      if (!context || !destination) throw new Error('Nobody is listening');
      const source = new AudioBufferSourceNode(context, { loop });
      source.buffer = context.createBuffer(1, sound.length, rate);
      source.buffer.copyToChannel(sound, 0);
      source.connect(destination);
      source.start();
      return source;
    };
    const getUserMedia = async () => {
      context ??= new AudioContext();
      await context.resume();
      destination = context.createMediaStreamDestination();
      play(
        Float32Array.from({ length: 16_000 }, () => 0.0085 * (2 * Math.random() - 1)),
        16_000,
        true,
      );
      return destination.stream;
    };
    window.isRecorded = () =>
      destination?.stream.getTracks().some(({ readyState }) => readyState === 'live') ?? false;
    window.says = (sound, rate) =>
      new Promise((resolve) => {
        play(Float32Array.from(sound), rate).onended = () => resolve();
      });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia } });
  });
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
