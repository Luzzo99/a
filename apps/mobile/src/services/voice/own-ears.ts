import { ConnectionError, isAppError, sleep, withTimeout } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { Attention } from '@jarvis/voice-engine/attention';
import { wav, type Recording } from '@jarvis/voice-engine/wav';
import { formWithData } from '../files';
import { call } from '../query';
import { api } from '../session';
import type { Deafness, Ears, EarsListener } from './ears';
import { calm, rise } from './level';
import { followMicrophone } from './microphone';

/** In seconds. What was said is understood better all together, but it must not become too long. */
const LONG = 12;
/** Nor when who speaks never stops. */
const LONGEST = 24;
/** Where that is cut: in the quietest moment of the last ones. */
const LAST = 4;

/** While somebody speaks, what they have said until now is asked for no more often than this. */
const GLANCE_MS = 1_000;
/** A computer that needs more than this has to be left free for the end of the sentence. */
const QUICK_MS = 1_000;

/** The first time JARVIS has to wake up. */
const PATIENCE_MS = 20_000;
const RETRY_MS = 1_000;
/** A microphone that works is never silent for this long: even a room has its noise. */
const DEAF_MS = 3_000;

/** How long the last recording took to be understood. */
let tookMs = Infinity;

async function wordsIn({ sound, rate }: Recording, signal: AbortSignal): Promise<string> {
  const form = formWithData(wav([sound], rate), 'voce.wav', 'audio/wav');
  const ask = async () => {
    const { text } = await withTimeout(
      PATIENCE_MS,
      (until) => api.upload(API.transcribe, form, {}, { signal: until }),
      signal,
    );
    return text.trim();
  };
  try {
    return await ask();
  } catch (error) {
    // Who has stopped starts again when it is asked something, and who is asked too much has to rest.
    const canPass =
      isAppError(error) && (error.code === 'internal_error' || error.code === 'rate_limited');
    if (!canPass) throw error;
    await sleep(RETRY_MS, signal);
    return ask();
  }
}

/** Where who does not stop is quietest, lately: there one word ends and another begins. */
function breathIn({ sound, rate }: Recording): number {
  const step = Math.round(rate / 20);
  let quietest = sound.length;
  let least = Infinity;
  for (let at = sound.length - LAST * rate; at + 2 * step <= sound.length; at += step) {
    const energy = sound.subarray(at, at + 2 * step).reduce((sum, value) => sum + value * value, 0);
    if (energy >= least) continue;
    least = energy;
    quietest = at + step;
  }
  return quietest;
}

/**
 * Listens with the microphone of this device, and has what it hears turned into words by JARVIS himself,
 * on the computer where he is. Only what sounds like a voice leaves from here.
 */
export function openOwnEars({ onOpen, onVoice, onWords, onClose }: EarsListener): Ears {
  const life = new AbortController();
  let attention: Attention | null = null;
  let watch: ReturnType<typeof setInterval> | undefined;
  let heardAt = 0;
  let quietSince = 0;
  /** What was understood once and for all, and is not listened to again. */
  let before = '';
  let words = '';
  let asking: AbortController | null = null;
  let askedAt = 0;
  /** Somebody has just stopped speaking. */
  let isDue = false;
  let isFinishing = false;

  const close = () => {
    life.abort();
    asking?.abort();
    clearInterval(watch);
    calm();
  };
  const giveUp = (why: Deafness | null) => {
    if (life.signal.aborted) return;
    close();
    onClose(why);
  };

  const understand = async (ears: Attention) => {
    const { said, isVoice } = ears;
    if (!said) return;
    asking?.abort();
    const mine = new AbortController();
    asking = mine;
    askedAt = Date.now();
    const isLong = said.sound.length > (isVoice ? LONGEST : LONG) * said.rate;
    const sound = isVoice && isLong ? said.sound.subarray(0, breathIn(said)) : said.sound;
    try {
      const text = await wordsIn({ sound, rate: said.rate }, mine.signal);
      if (mine.signal.aborted) return;
      asking = null;
      tookMs = Date.now() - askedAt;
      words = [before, text].filter(Boolean).join(' ');
      const isQuiet = !ears.isVoice;
      // It was only a noise, or it has become too long to be heard again.
      if (isLong || (isQuiet && !text)) {
        before = words;
        ears.forget(isQuiet ? Infinity : sound.length);
      }
      const settled = isQuiet || isFinishing;
      isFinishing = false;
      if (isQuiet) onVoice?.(false);
      onWords(words, settled, isQuiet ? Date.now() - quietSince : 0);
    } catch (error) {
      if (mine.signal.aborted) return;
      const isAway =
        error instanceof ConnectionError || (isAppError(error) && error.code === 'timeout');
      giveUp(isAway ? 'unreachable' : 'stuck');
    }
  };

  const hear = (sound: Float32Array, rate: number) => {
    heardAt = Date.now();
    if (!attention) {
      attention = new Attention(rate, (isSpeaking) => {
        isDue = !isSpeaking;
        if (!isSpeaking) {
          quietSince = heardAt;
          return;
        }
        askedAt = heardAt;
        onVoice?.(true);
      });
      onOpen();
    }
    attention.hear(sound);
    if (life.signal.aborted) return;
    rise(attention.level);
    if (attention.isVoice) {
      const pause = Math.max(GLANCE_MS, 3 * tookMs);
      isDue = !asking && tookMs < QUICK_MS && heardAt - askedAt >= pause;
    }
    if (!isDue) return;
    isDue = false;
    void understand(attention);
  };

  void call(API.wakeOwnModel, { params: { model: 'ears' } }).catch(() => undefined);
  void followMicrophone({ onSound: hear, onEnd: () => giveUp(null) }, life.signal)
    .catch(() => 'stuck' as const)
    .then((why) => {
      if (why) return giveUp(why);
      if (life.signal.aborted) return;
      heardAt = Date.now();
      watch = setInterval(() => {
        // One that used to work has been taken away, for a call or because the computer slept.
        if (Date.now() - heardAt > DEAF_MS) giveUp(attention ? null : 'stuck');
      }, DEAF_MS / 3);
    });
  return {
    forget() {
      asking?.abort();
      asking = null;
      isFinishing = false;
      before = '';
      words = '';
      attention?.forget();
    },
    finish() {
      const speaks = !!attention?.isVoice && attention.said !== null;
      if (!speaks && !asking) return false;
      isFinishing = true;
      if (attention && speaks) void understand(attention);
      return true;
    },
    close,
  };
}
