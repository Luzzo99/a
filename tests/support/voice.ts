import type { BrowserContext, Page } from 'playwright';

declare global {
  interface Window {
    /** What the voice of the browser was asked to say, and how much of it was heard. */
    spoken: { text: string; heard: string; rate: number; voice: string | null }[];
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
        allowed ||= pace >= 0 && navigator.userActivation.isActive;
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
  }, pace);
}
